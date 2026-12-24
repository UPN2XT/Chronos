import { Types } from "mongoose";
import {
  findActiveCoordinatorUserIds,
  findCoordinatorNoticeParties,
} from "../accounts/coordinator-recipients.js";
import { isAdvisorAssignedToAdvisingStudent } from "../accounts/service.js";
import { notifications } from "../notifications/service.js";
import { ExtraCreditHoursRequestError } from "./extra-credit-hours.js";
import { DeferredCharge, ExtraHoursRequest, WalletTransaction } from "./model.js";
import {
  buildFinancialReversalDeclinedNotifications,
  buildFinancialReversalRequestedNotifications,
} from "./coordinator-notifications.js";
import {
  isExactExtraHoursDeferredChargeLineage,
  isExactExtraHoursPaymentLineage,
} from "./service.js";

type Caller = { id: string; role: string };

export type ExtraHoursReversalRequestResult = {
  id: string;
  reversalType: "refund" | "deferred-charge-cancellation";
  amount: number;
  reversalRequestedAt: string;
};

/**
 * The requesting Advisor asks for an approved paid or unpaid-deferred
 * extra-hours request to be cancelled. The request stays in its approved status, so the
 * Coordinator's reversal (`reverseExtraHoursRequest`) is the only action that moves
 * money or hours. The conditional claim and the Coordinator notices commit together;
 * the notice is not sent for the reversal itself.
 */
export async function requestExtraHoursReversal(
  caller: Caller,
  requestId: string,
  now = new Date(),
): Promise<ExtraHoursReversalRequestResult> {
  if (caller.role !== "advisor") {
    throw new ExtraCreditHoursRequestError(403, "Advisor access required.");
  }
  if (!Types.ObjectId.isValid(requestId)) {
    throw new ExtraCreditHoursRequestError(400, "Invalid extra-hours request identifier.");
  }
  // Only the requesting Advisor, and only while still assigned to the student, may ask.
  const owned = await ExtraHoursRequest.findOne({ _id: requestId, advisorUserId: caller.id })
    .select("studentUserId")
    .lean();
  if (!owned || !(await isAdvisorAssignedToAdvisingStudent(caller.id, owned.studentUserId))) {
    throw new ExtraCreditHoursRequestError(404, "Extra-hours request not found.");
  }

  return ExtraHoursRequest.db.transaction(async (session) => {
    const request = await ExtraHoursRequest.findOne({
      _id: requestId,
      advisorUserId: caller.id,
      studentUserId: owned.studentUserId,
    })
      .session(session)
      .lean();
    if (!request) throw new ExtraCreditHoursRequestError(404, "Extra-hours request not found.");
    if (request.status === "cancelled") {
      throw new ExtraCreditHoursRequestError(
        409,
        "This extra-hours request has already been cancelled.",
      );
    }
    if (request.reversalRequestedAt) {
      throw new ExtraCreditHoursRequestError(
        409,
        "A cancellation for this request is already waiting for Coordinator reversal.",
      );
    }
    if (request.status !== "paid" && request.status !== "deferred") {
      throw new ExtraCreditHoursRequestError(
        409,
        "Only an approved paid or unpaid deferred extra-hours request can be cancelled.",
      );
    }

    const reversalType: "refund" | "deferred-charge-cancellation" =
      request.status === "paid" ? "refund" : "deferred-charge-cancellation";
    const requestRef = request._id.toString();
    if (request.status === "paid") {
      const method = request.paymentMethod ?? (request.paymentTransactionId ? "wallet" : "gateway");
      const verified =
        method === "wallet"
          ? isExactExtraHoursPaymentLineage(
              request.paymentTransactionId
                ? await WalletTransaction.findOne({
                    _id: request.paymentTransactionId,
                    userId: request.studentUserId,
                    type: "payment-debit",
                    "related.type": "request",
                    "related.id": requestRef,
                  })
                    .session(session)
                    .lean()
                : null,
              requestRef,
              request.totalCost,
            )
          : Boolean(request.gatewayPaymentReference && request.activatedAt);
      if (!verified) {
        throw new ExtraCreditHoursRequestError(
          409,
          "The original payment could not be verified, so this request cannot be cancelled.",
        );
      }
    } else {
      const charge = request.deferredChargeId
        ? await DeferredCharge.findOne({
            _id: request.deferredChargeId,
            studentUserId: request.studentUserId,
            requestId: request._id,
          })
            .session(session)
            .lean()
        : null;
      if (
        !isExactExtraHoursDeferredChargeLineage(charge, requestRef, request.totalCost) ||
        charge?.status !== "outstanding"
      ) {
        throw new ExtraCreditHoursRequestError(
          409,
          "Only an unpaid deferred charge can be cancelled.",
        );
      }
    }

    // Conditional claim: the same status, no earlier request. A concurrent or repeated
    // submission matches nothing and aborts the transaction, so no second notice is written.
    const claimed = await ExtraHoursRequest.updateOne(
      {
        _id: request._id,
        advisorUserId: caller.id,
        studentUserId: request.studentUserId,
        status: request.status,
        reversalRequestedAt: null,
      },
      { $set: { reversalRequestedAt: now, reversalRequestedByUserId: caller.id } },
      { session },
    );
    if (claimed.modifiedCount !== 1) {
      throw new ExtraCreditHoursRequestError(
        409,
        "This request changed while the cancellation was being requested. Refresh and try again.",
      );
    }

    const recipients = await findActiveCoordinatorUserIds(session);
    if (recipients.length > 0) {
      const parties = await findCoordinatorNoticeParties(
        { studentUserId: request.studentUserId, advisorUserId: caller.id },
        session,
      );
      const events = buildFinancialReversalRequestedNotifications(
        {
          requestId: requestRef,
          reversalType,
          courseCodes: request.courses.map((course) => course.courseCode),
          amount: request.totalCost,
          requestedAt: now,
          parties,
        },
        recipients,
      );
      // Sequential: operations in one transaction session must not run concurrently.
      for (const event of events) await notifications.publish(event, { session });
    }

    return {
      id: requestRef,
      reversalType,
      amount: request.totalCost,
      reversalRequestedAt: now.toISOString(),
    };
  });
}

/**
 * A Coordinator or Administrator declines a pending Advisor cancellation request. The pending
 * request is cleared (the Advisor may ask again) and the decline is recorded. Nothing is
 * reversed. The requesting Advisor gets one notice, in the same transaction as the write.
 */
export async function declineExtraHoursReversalRequest(
  caller: Caller,
  requestId: string,
  now = new Date(),
): Promise<{ id: string; reversalDeclinedAt: string }> {
  if (caller.role !== "coordinator" && caller.role !== "administrator") {
    throw new ExtraCreditHoursRequestError(
      403,
      "Only coordinators and administrators may decline a cancellation request.",
    );
  }
  if (!Types.ObjectId.isValid(requestId)) {
    throw new ExtraCreditHoursRequestError(400, "Invalid financial record identifier.");
  }
  const noPending = () =>
    new ExtraCreditHoursRequestError(409, "There is no pending cancellation request to decline.");

  return ExtraHoursRequest.db.transaction(async (session) => {
    const pending = await ExtraHoursRequest.findOne({
      _id: requestId,
      reversalRequestedAt: { $ne: null },
      status: { $ne: "cancelled" },
    })
      .session(session)
      .lean();
    if (!pending?.reversalRequestedByUserId || !pending.reversalRequestedAt) throw noPending();

    // Conditional write: only the same pending request (same claim instant) can be declined.
    const declined = await ExtraHoursRequest.updateOne(
      {
        _id: requestId,
        reversalRequestedAt: pending.reversalRequestedAt,
        status: { $ne: "cancelled" },
      },
      {
        $set: {
          reversalRequestedAt: null,
          reversalRequestedByUserId: null,
          reversalDeclinedAt: now,
          reversalDeclinedByUserId: caller.id,
        },
      },
      { session },
    );
    if (declined.modifiedCount !== 1) throw noPending();

    // Only the Advisor who asked for the cancellation is told it was declined.
    const parties = await findCoordinatorNoticeParties(
      { studentUserId: pending.studentUserId, advisorUserId: pending.reversalRequestedByUserId },
      session,
    );
    const events = buildFinancialReversalDeclinedNotifications(
      {
        requestId,
        courseCodes: pending.courses.map((course) => course.courseCode),
        amount: pending.totalCost,
        declinedAt: now,
        parties,
      },
      [pending.reversalRequestedByUserId],
    );
    // Sequential: operations in one transaction session must not run concurrently.
    for (const event of events) await notifications.publish(event, { session });

    return { id: requestId, reversalDeclinedAt: now.toISOString() };
  });
}
