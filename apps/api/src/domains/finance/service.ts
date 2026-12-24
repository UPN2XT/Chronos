import type { WalletSummary } from "./contract.js";
import { extraHoursRequestHistory, legacyGatewayOutcome } from "./extra-hours-history.js";
import mongoose, { Types } from "mongoose";
import {
  findAdvisingStudentsByStudentId,
  getAccountIdentity,
  getStudentProfile,
} from "../accounts/service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";
import type {
  approvedExtraHoursRequestSchema,
  deferredExtraHoursSchema,
  extraHoursFinancialRecordDetailSchema,
  extraHoursFinancialRecordSchema,
  extraHoursReceiptSchema,
  myExtraHoursHistorySchema,
  payExtraHoursResultSchema,
  stripeCheckoutStatusSchema,
} from "./contract.js";
import type { z } from "zod";
import {
  createStripeCheckoutSession,
  expireStripeCheckoutSession,
  parseStripeCheckoutEvent,
  retrieveStripeCheckoutSession,
  type StripeCheckoutDetails,
  type StripeCheckoutEvent,
  type StripeCheckoutRequest,
} from "./stripe-checkout.js";
import {
  notifyExtraHoursDeferred,
  notifyExtraHoursPaid,
  notifyGatewayPaymentFailed,
  notifyDeferredChargeCancelled,
  notifyExtraHoursRefunded,
} from "./student-notifications.js";

type ExtraHoursFinancialRecord = z.infer<typeof extraHoursFinancialRecordSchema>;
type ExtraHoursFinancialRecordDetail = z.infer<typeof extraHoursFinancialRecordDetailSchema>;
export type SettledExtraHoursRequest = {
  _id: Types.ObjectId;
  studentUserId: string;
  status: "deferred" | "paid" | "cancelled";
  totalCost: number;
  deferredChargeId?: Types.ObjectId | null;
  paymentTransactionId?: Types.ObjectId | null;
  paymentMethod?: "wallet" | "gateway" | null;
  gatewayPaymentReference?: string | null;
  activatedAt?: Date | null;
  reversalType?: "refund" | "deferred-charge-cancellation" | null;
  reversalRequestedAt?: Date | null;
  createdAt?: Date;
};

export class ExtraHoursSettlementError extends Error {
  constructor(
    public readonly status: 404 | 409 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}

function requireNoPendingStripeCheckout(request: { gatewayCheckoutSessionId?: string | null }) {
  if (request.gatewayCheckoutSessionId)
    throw new ExtraHoursSettlementError(
      409,
      "Finish or cancel the open Stripe checkout before choosing another payment option.",
    );
}

/** Cancel a paid or unpaid deferred extra-hours request and reverse its settlement atomically. */
export async function reverseExtraHoursRequest(
  actorUserId: string,
  requestId: string,
  now = new Date(),
): Promise<z.infer<typeof import("./contract.js").reverseExtraHoursResultSchema>> {
  if (!Types.ObjectId.isValid(requestId)) {
    throw new ExtraHoursSettlementError(404, "Extra-hours financial record not found.");
  }

  // Create the student's ledger account before opening the transaction. The balance update,
  // refund row, charge reversal and request cancellation still commit as one unit below.
  const candidate = await ExtraHoursRequest.findOne({
    _id: requestId,
    status: { $in: ["paid", "deferred"] },
  })
    .select("studentUserId status")
    .lean();
  if (!candidate)
    throw new ExtraHoursSettlementError(409, "This request is not eligible for reversal.");
  if (candidate.status === "paid") await ensureWalletAccount(candidate.studentUserId);

  return mongoose.connection.transaction(async (session) => {
    const request = await ExtraHoursRequest.findOne({
      _id: requestId,
      status: { $in: ["paid", "deferred"] },
    }).session(session);
    if (!request)
      throw new ExtraHoursSettlementError(409, "This request is not eligible for reversal.");

    const originalStatus = request.status;
    let reversalType: "refund" | "deferred-charge-cancellation";
    let reversalTransactionId: Types.ObjectId | null = null;
    let resultingBalance: number | null = null;

    if (originalStatus === "paid") {
      const method = request.paymentMethod ?? (request.paymentTransactionId ? "wallet" : "gateway");
      if (method === "wallet") {
        const payment = request.paymentTransactionId
          ? await WalletTransaction.findOne({
              _id: request.paymentTransactionId,
              userId: request.studentUserId,
              type: "payment-debit",
              "related.type": "request",
              "related.id": request._id.toString(),
            })
              .session(session)
              .lean()
          : null;
        if (!isExactExtraHoursPaymentLineage(payment, request._id.toString(), request.totalCost)) {
          throw new ExtraHoursSettlementError(
            409,
            "The original wallet payment could not be verified.",
          );
        }
      } else if (!request.gatewayPaymentReference || !request.activatedAt) {
        throw new ExtraHoursSettlementError(
          409,
          "The original gateway payment could not be verified.",
        );
      }

      const wallet = await WalletAccount.findOneAndUpdate(
        { userId: request.studentUserId },
        { $inc: { balance: request.totalCost } },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) throw new Error("Student wallet account was not created.");
      const [refund] = await WalletTransaction.create(
        [
          {
            userId: request.studentUserId,
            seedTag: request.seedTag ?? null,
            type: "refund-credit",
            amount: request.totalCost,
            occurredAt: now,
            related: {
              type: "request",
              id: request._id.toString(),
              label: "Refund for cancelled extra hours",
            },
            resultingBalance: wallet.balance,
          },
        ],
        { session },
      );
      if (!refund) throw new Error("The refund transaction was not created.");
      reversalType = "refund";
      reversalTransactionId = refund._id;
      resultingBalance = wallet.balance;
      await notifyExtraHoursRefunded(
        {
          request: studentNoticeRecord(request),
          refundTransactionId: refund._id.toString(),
          amount: request.totalCost,
          refundedAt: now,
        },
        session,
      );
    } else {
      if (!request.deferredChargeId) {
        throw new ExtraHoursSettlementError(409, "The deferred charge could not be verified.");
      }
      const charge = await DeferredCharge.findOne({
        _id: request.deferredChargeId,
        studentUserId: request.studentUserId,
        requestId: request._id,
        status: "outstanding",
      }).session(session);
      if (
        !isExactExtraHoursDeferredChargeLineage(
          charge,
          request._id.toString(),
          request.totalCost,
        ) ||
        charge?.status !== "outstanding"
      ) {
        throw new ExtraHoursSettlementError(
          409,
          "Only an unpaid deferred charge can be cancelled.",
        );
      }
      const cancelled = await DeferredCharge.updateOne(
        { _id: charge._id, requestId: request._id, status: "outstanding" },
        { $set: { status: "cancelled" } },
        { session },
      );
      if (cancelled.modifiedCount !== 1) {
        throw new ExtraHoursSettlementError(409, "This deferred charge is no longer outstanding.");
      }
      reversalType = "deferred-charge-cancellation";
      await notifyDeferredChargeCancelled(
        {
          request: studentNoticeRecord(request),
          chargeId: charge._id.toString(),
          cancelledAt: now,
        },
        session,
      );
    }

    const updated = await ExtraHoursRequest.updateOne(
      { _id: request._id, status: originalStatus },
      {
        $set: {
          status: "cancelled",
          cancelledAt: now,
          cancelledByUserId: actorUserId,
          reversalType,
          refundTransactionId: reversalTransactionId,
          activatedCreditHours: 0,
          activeCourseCodes: [],
        },
      },
      { session },
    );
    if (updated.modifiedCount !== 1) {
      throw new ExtraHoursSettlementError(409, "This request is no longer eligible for reversal.");
    }
    return {
      requestId: request._id.toString(),
      status: "cancelled" as const,
      type: reversalType,
      amount: request.totalCost,
      reversalTransactionId: reversalTransactionId?.toString() ?? null,
      resultingBalance,
      cancelledAt: now.toISOString(),
    };
  });
}

function studentNoticeRecord(request: {
  _id: Types.ObjectId;
  studentUserId: string;
  courses: readonly { courseCode: string; creditHours: number }[];
  totalCost: number;
}) {
  return {
    id: request._id.toString(),
    studentUserId: request.studentUserId,
    courses: request.courses,
    totalCost: request.totalCost,
  };
}

function isDuplicateKeyError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

async function ensureWalletAccount(userId: string) {
  if (await WalletAccount.exists({ userId })) return;
  const latest = await WalletTransaction.findOne({ userId })
    .sort({ occurredAt: -1, _id: -1 })
    .lean();
  try {
    await WalletAccount.updateOne(
      { userId },
      {
        $setOnInsert: {
          userId,
          seedTag: latest?.seedTag ?? null,
          balance: latest?.resultingBalance ?? 0,
        },
      },
      { upsert: true, runValidators: true },
    );
  } catch (error) {
    if (!isDuplicateKeyError(error) || !(await WalletAccount.exists({ userId }))) throw error;
  }
}

export async function getOwnWallet(userId: string): Promise<WalletSummary> {
  const [transactions, walletAccount] = await Promise.all([
    WalletTransaction.find({ userId }).sort({ occurredAt: -1, _id: -1 }).lean(),
    WalletAccount.findOne({ userId }).select("balance").lean(),
  ]);

  return {
    balance: walletAccount?.balance ?? transactions[0]?.resultingBalance ?? 0,
    currency: "EGP",
    transactions: transactions.map((transaction) => ({
      id: transaction._id.toString(),
      type: transaction.type,
      amount: transaction.amount,
      occurredAt: transaction.occurredAt.toISOString(),
      related: transaction.related,
      resultingBalance: transaction.resultingBalance,
    })),
  };
}

export async function getOwnExtraHoursHistory(
  userId: string,
): Promise<z.infer<typeof myExtraHoursHistorySchema>> {
  const requests = await ExtraHoursRequest.find({ studentUserId: userId })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  const deferredChargeIds = requests.flatMap((request) =>
    request.deferredChargeId ? [request.deferredChargeId] : [],
  );
  const charges =
    deferredChargeIds.length === 0
      ? []
      : await DeferredCharge.find({ studentUserId: userId, _id: { $in: deferredChargeIds } })
          .select("status")
          .lean();
  const statusByChargeId = new Map(charges.map((charge) => [charge._id.toString(), charge.status]));

  return requests.map((request) => {
    const status = request.status as z.infer<typeof myExtraHoursHistorySchema>[number]["status"];
    const settlementStatus =
      status === "paid"
        ? "settled"
        : status === "cancelled"
          ? "cancelled"
          : request.deferredChargeId
            ? (statusByChargeId.get(request.deferredChargeId.toString()) ?? null)
            : null;
    return {
      id: request._id.toString(),
      academicTermId: request.academicTermId,
      status,
      settlementOption:
        status === "paid" || request.reversalType === "refund"
          ? "pay-now"
          : status === "deferred" || request.reversalType === "deferred-charge-cancellation"
            ? "next-installment"
            : null,
      paymentMethod:
        status === "paid" || request.reversalType === "refund"
          ? (request.paymentMethod ??
            (request.paymentTransactionId
              ? "wallet"
              : request.gatewayPaymentReference
                ? "gateway"
                : null))
          : null,
      settlementStatus:
        settlementStatus === "outstanding" ||
        settlementStatus === "settled" ||
        settlementStatus === "cancelled"
          ? settlementStatus
          : null,
      courses: request.courses.map((course) => ({
        courseCode: course.courseCode,
        courseName: course.courseName,
        creditHours: course.creditHours,
        pricePerHour: course.pricePerHour,
        subtotal: course.subtotal,
      })),
      totalCost: request.totalCost,
      approvedAt: request.approvedAt ? request.approvedAt.toISOString() : null,
      submittedAt: (request.createdAt ?? new Date(0)).toISOString(),
      requestHistory: extraHoursRequestHistory({ ...request, status }),
    };
  });
}

/** Return the canonical paid or deferred document data for one of the student's own records. */
export async function getOwnExtraHoursReceipt(
  userId: string,
  requestId: string,
): Promise<z.infer<typeof extraHoursReceiptSchema>> {
  if (!Types.ObjectId.isValid(requestId)) {
    throw new ExtraHoursSettlementError(404, "Payment document not found.");
  }
  const request = await ExtraHoursRequest.findOne({
    _id: requestId,
    studentUserId: userId,
    status: { $in: ["paid", "deferred"] },
  }).lean();
  if (!request) throw new ExtraHoursSettlementError(404, "Payment document not found.");

  const courses = request.courses.map(({ courseCode, courseName }) => ({ courseCode, courseName }));
  if (request.status === "paid") {
    const method =
      request.paymentMethod ??
      (request.paymentTransactionId
        ? "wallet"
        : request.gatewayPaymentReference
          ? "gateway"
          : null);
    if (method === "wallet" && request.paymentTransactionId) {
      const payment = await WalletTransaction.findOne({
        _id: request.paymentTransactionId,
        userId,
        type: "payment-debit",
      }).lean();
      if (
        !payment ||
        !isExactExtraHoursPaymentLineage(payment, request._id.toString(), request.totalCost)
      ) {
        throw new ExtraHoursSettlementError(404, "Payment document not found.");
      }
      return {
        type: "payment-receipt",
        requestId: request._id.toString(),
        amount: request.totalCost,
        paymentMethod: "wallet" as const,
        transactionReference: payment._id.toString(),
        paidAt: payment.occurredAt.toISOString(),
        courses,
      };
    }
    if (method === "gateway" && request.gatewayPaymentReference && request.activatedAt) {
      return {
        type: "payment-receipt",
        requestId: request._id.toString(),
        amount: request.totalCost,
        paymentMethod: "gateway",
        transactionReference: request.gatewayPaymentReference,
        paidAt: request.activatedAt.toISOString(),
        courses,
      };
    }
    throw new ExtraHoursSettlementError(404, "Payment document not found.");
  }

  if (!request.deferredChargeId) {
    throw new ExtraHoursSettlementError(404, "Deferred-payment confirmation not found.");
  }
  const charge = await DeferredCharge.findOne({
    _id: request.deferredChargeId,
    studentUserId: userId,
  }).lean();
  if (
    !charge ||
    !isExactExtraHoursDeferredChargeLineage(charge, request._id.toString(), request.totalCost)
  ) {
    throw new ExtraHoursSettlementError(404, "Deferred-payment confirmation not found.");
  }
  const installment = await UniversityInstallment.findOne({
    _id: charge.installmentId,
    studentUserId: userId,
  })
    .select("dueAt")
    .lean();
  if (!installment) {
    throw new ExtraHoursSettlementError(404, "Deferred-payment confirmation not found.");
  }
  return {
    type: "deferred-payment-confirmation",
    requestId: request._id.toString(),
    amountDue: charge.amount,
    installmentId: installment._id.toString(),
    installmentDueAt: installment.dueAt.toISOString(),
    confirmationDate: charge.confirmedAt.toISOString(),
    courses,
  };
}

export async function confirmPaidExtraHours(
  userId: string,
  requestId: string,
  method: "wallet" | "gateway" = "wallet",
  now = new Date(),
  checkoutSession: (
    input: StripeCheckoutRequest,
  ) => Promise<{ id: string; url: string }> = createStripeCheckoutSession,
): Promise<z.infer<typeof payExtraHoursResultSchema>> {
  const paidAt = now;
  if (!Types.ObjectId.isValid(requestId))
    throw new ExtraHoursSettlementError(404, "Approved extra-hours request not found.");
  const eligible = await ExtraHoursRequest.exists({
    _id: requestId,
    studentUserId: userId,
    status: "awaiting-payment-choice",
  });
  if (!eligible) {
    const exists = await ExtraHoursRequest.findOne({ _id: requestId, studentUserId: userId })
      .select("status paymentMethod")
      .lean();
    if (method === "gateway" && exists?.status === "paid" && exists.paymentMethod === "gateway")
      return { requestId, checkoutStatus: "paid" };
    throw new ExtraHoursSettlementError(
      exists ? 409 : 404,
      exists
        ? "This request is no longer awaiting settlement."
        : "Approved extra-hours request not found.",
    );
  }
  if (method === "wallet") await ensureWalletAccount(userId);
  if (method === "gateway") {
    const request = await ExtraHoursRequest.findOne({
      _id: requestId,
      studentUserId: userId,
    }).lean();
    if (request?.status === "paid" && request.paymentMethod === "gateway")
      return { requestId, checkoutStatus: "paid" };
    if (request?.status !== "awaiting-payment-choice")
      throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
    if (request.gatewayCheckoutSessionId) {
      const { checkoutStatus, checkout } = await resolveStripeCheckout(
        { requestId, studentUserId: userId, amount: request.totalCost },
        request.gatewayCheckoutSessionId,
      );
      if (checkoutStatus === "open" && typeof checkout.url === "string") {
        return {
          requestId,
          checkoutSessionId: request.gatewayCheckoutSessionId,
          checkoutUrl: checkout.url,
        };
      }
      return { requestId, checkoutStatus };
    }
    const attempt = (request.gatewayPaymentAttempts ?? 0) + 1;
    let session: { id: string; url: string };
    try {
      session = await checkoutSession({
        requestId: request._id.toString(),
        studentUserId: userId,
        amount: request.totalCost,
        attempt,
      });
    } catch {
      throw new ExtraHoursSettlementError(
        503,
        "Stripe test checkout is unavailable. Check the Stripe test-mode configuration and retry.",
      );
    }
    if (!session.id.startsWith("cs_test_"))
      throw new ExtraHoursSettlementError(502, "Stripe returned a non-test Checkout Session.");
    const legacyOutcome = legacyGatewayOutcome(request);
    const update = await ExtraHoursRequest.updateOne(
      {
        _id: request._id,
        studentUserId: userId,
        status: "awaiting-payment-choice",
        gatewayPaymentAttempts: request.gatewayPaymentAttempts ?? null,
        gatewayCheckoutSessionId: null,
        gatewayPaymentStatus: request.gatewayPaymentStatus ?? null,
      },
      {
        $set: {
          gatewayCheckoutSessionId: session.id,
          gatewayPaymentStatus: null,
          gatewayPaymentAttempts: attempt,
        },
        ...(legacyOutcome ? { $push: { gatewayPaymentHistory: legacyOutcome } } : {}),
      },
    );
    if (update.modifiedCount !== 1)
      throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
    return {
      requestId: request._id.toString(),
      checkoutSessionId: session.id,
      checkoutUrl: session.url,
    };
  }
  try {
    const paymentResult = await mongoose.connection.transaction(async (session) => {
      const request = await ExtraHoursRequest.findOne({
        _id: requestId,
        studentUserId: userId,
        status: "awaiting-payment-choice",
      }).session(session);
      if (!request)
        throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
      requireNoPendingStripeCheckout(request);

      let resultingBalance: number | null = null;
      let paymentTransactionId: Types.ObjectId | null = null;
      {
        const wallet = await WalletAccount.findOneAndUpdate(
          { userId, balance: { $gte: request.totalCost } },
          { $inc: { balance: -request.totalCost } },
          { returnDocument: "after", session, runValidators: true },
        );
        if (!wallet)
          throw new ExtraHoursSettlementError(
            409,
            "Your wallet balance is not enough to pay this request.",
          );

        const [payment] = await WalletTransaction.create(
          [
            {
              userId,
              seedTag: request.seedTag ?? null,
              type: "payment-debit",
              amount: request.totalCost,
              occurredAt: paidAt,
              related: {
                type: "request",
                id: request._id.toString(),
                label: "Wallet payment for approved extra hours",
              },
              resultingBalance: wallet.balance,
            },
          ],
          { session },
        );
        if (!payment) throw new Error("Wallet payment transaction was not created.");
        resultingBalance = wallet.balance;
        paymentTransactionId = payment._id;
      }

      const legacyOutcome = legacyGatewayOutcome(request);
      const updated = await ExtraHoursRequest.updateOne(
        { _id: request._id, studentUserId: userId, status: "awaiting-payment-choice" },
        {
          $set: {
            status: "paid",
            paymentMethod: "wallet",
            paymentTransactionId,
            gatewayPaymentReference: null,
            gatewayPaymentStatus: null,
            activatedAt: paidAt,
            activatedCreditHours: request.courses.reduce(
              (total, course) => total + course.creditHours,
              0,
            ),
            activeCourseCodes: request.courses.map((course) => course.courseCode),
          },
          ...(legacyOutcome ? { $push: { gatewayPaymentHistory: legacyOutcome } } : {}),
        },
        { session },
      );
      if (updated.modifiedCount !== 1)
        throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
      // Publish in the transaction that records the successful payment.
      await notifyExtraHoursPaid(
        {
          request: studentNoticeRecord(request),
          method: "wallet",
          paymentReference: paymentTransactionId?.toString() ?? "",
          paidAt,
        },
        session,
      );
      return {
        requestId: request._id.toString(),
        paymentMethod: "wallet" as const,
        paymentTransactionId: paymentTransactionId?.toString() ?? null,
        gatewayPaymentReference: null,
        amount: request.totalCost,
        paidAt: paidAt.toISOString(),
        resultingBalance,
        activatedCourses: request.courses.map((course) => course.courseCode),
      };
    });
    return paymentResult;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const stillAwaitingChoice = await ExtraHoursRequest.exists({
        _id: requestId,
        studentUserId: userId,
        status: "awaiting-payment-choice",
      });
      if (!stillAwaitingChoice)
        throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
    }
    throw error;
  }
}

async function recordStripeCheckoutOutcome(
  checkout: StripeCheckoutEvent["session"],
  outcome: "paid" | "cancelled" | "failed",
) {
  const requestId = checkout.metadata?.requestId ?? checkout.client_reference_id;
  const studentUserId = checkout.metadata?.studentUserId;
  if (!requestId || !studentUserId) throw new Error("Stripe Checkout metadata is incomplete.");
  const now = new Date();

  await mongoose.connection.transaction(async (session) => {
    const request = await ExtraHoursRequest.findOne({
      _id: requestId,
      studentUserId,
      status: "awaiting-payment-choice",
      gatewayCheckoutSessionId: checkout.id,
    }).session(session);
    if (!request) {
      if (outcome !== "paid") return;
      const alreadyPaid = await ExtraHoursRequest.exists({
        _id: requestId,
        studentUserId,
        paymentMethod: "gateway",
        gatewayCheckoutSessionId: checkout.id,
      }).session(session);
      if (alreadyPaid) return;
      throw new Error("Stripe Checkout Session does not match an awaiting request.");
    }

    if (outcome === "paid") {
      if (
        checkout.payment_status !== "paid" ||
        checkout.amount_total !== Math.round(request.totalCost * 100) ||
        checkout.currency?.toLowerCase() !== "egp"
      )
        throw new Error("Stripe payment amount or status does not match the approved request.");
      const paymentReference =
        typeof checkout.payment_intent === "string"
          ? checkout.payment_intent
          : (checkout.payment_intent?.id ?? checkout.id);
      const update = await ExtraHoursRequest.updateOne(
        {
          _id: request._id,
          studentUserId,
          status: "awaiting-payment-choice",
          gatewayCheckoutSessionId: checkout.id,
        },
        {
          $set: {
            status: "paid",
            paymentMethod: "gateway",
            gatewayPaymentReference: paymentReference,
            gatewayCheckoutSessionId: checkout.id,
            gatewayPaymentStatus: null,
            activatedAt: now,
            activatedCreditHours: request.courses.reduce(
              (total, course) => total + course.creditHours,
              0,
            ),
            activeCourseCodes: request.courses.map((course) => course.courseCode),
          },
        },
        { session },
      );
      if (update.modifiedCount !== 1)
        throw new Error("The extra-hours payment was already handled.");
      await notifyExtraHoursPaid(
        { request: studentNoticeRecord(request), method: "gateway", paymentReference, paidAt: now },
        session,
      );
      return;
    }

    const status = outcome;
    const update = await ExtraHoursRequest.updateOne(
      {
        _id: request._id,
        studentUserId,
        status: "awaiting-payment-choice",
        gatewayCheckoutSessionId: checkout.id,
      },
      {
        $set: { gatewayPaymentStatus: status, gatewayCheckoutSessionId: null },
        $push: { gatewayPaymentHistory: { status, occurredAt: now } },
      },
      { session },
    );
    if (update.modifiedCount !== 1) return;
    await notifyGatewayPaymentFailed(
      {
        request: studentNoticeRecord(request),
        status,
        attempt: request.gatewayPaymentAttempts ?? 1,
        occurredAt: now,
      },
      session,
    );
  });
}

export async function handleStripeCheckoutWebhook(payload: Buffer, signature: string | undefined) {
  const event = parseStripeCheckoutEvent(payload, signature);
  // Deferred payment methods send a later success or failure event.
  if (event.type !== "checkout.session.completed" || event.session.payment_status !== "unpaid") {
    const outcome =
      event.type === "checkout.session.expired"
        ? "cancelled"
        : event.type === "checkout.session.async_payment_failed"
          ? "failed"
          : "paid";
    await recordStripeCheckoutOutcome(event.session, outcome);
  }
  return { received: true };
}

function assertCheckoutMatchesRequest(
  checkout: StripeCheckoutDetails,
  request: { requestId: string; studentUserId: string; amount: number },
) {
  if (
    (checkout.metadata?.requestId ?? checkout.client_reference_id) !== request.requestId ||
    checkout.metadata?.studentUserId !== request.studentUserId ||
    checkout.amount_total !== Math.round(request.amount * 100) ||
    checkout.currency?.toLowerCase() !== "egp"
  )
    throw new Error("Stripe Checkout Session does not match the approved extra-hours request.");
}

async function resolveStripeCheckout(
  request: Parameters<typeof assertCheckoutMatchesRequest>[1],
  sessionId: string,
  cancel = false,
): Promise<{
  checkoutStatus: "paid" | "cancelled" | "open" | "processing";
  checkout: StripeCheckoutDetails;
}> {
  let checkout: StripeCheckoutDetails;
  try {
    checkout = await retrieveStripeCheckoutSession(sessionId);
    assertCheckoutMatchesRequest(checkout, request);
    if (cancel && checkout.status === "open") {
      checkout = await expireStripeCheckoutSession(sessionId);
      assertCheckoutMatchesRequest(checkout, request);
    }
  } catch {
    throw new ExtraHoursSettlementError(
      503,
      "Could not verify this Stripe checkout. Check its status again before retrying payment.",
    );
  }
  if (checkout.status === "complete" && checkout.payment_status === "paid") {
    await recordStripeCheckoutOutcome(checkout, "paid");
    return { checkoutStatus: "paid", checkout };
  }
  if (checkout.status === "expired") {
    await recordStripeCheckoutOutcome(checkout, "cancelled");
    return { checkoutStatus: "cancelled", checkout };
  }
  return {
    checkoutStatus: checkout.status === "open" && checkout.url ? "open" : "processing",
    checkout,
  };
}

export async function syncStripeCheckouts(
  userId: string,
): Promise<z.infer<typeof stripeCheckoutStatusSchema>[]> {
  const requests = await ExtraHoursRequest.find({
    studentUserId: userId,
    status: "awaiting-payment-choice",
    gatewayCheckoutSessionId: { $type: "string" },
  }).lean();
  return Promise.all(
    requests.map(async (request) => {
      const requestId = request._id.toString();
      try {
        const { checkoutStatus } = await resolveStripeCheckout(
          { requestId, studentUserId: userId, amount: request.totalCost },
          request.gatewayCheckoutSessionId!,
        );
        return { requestId, checkoutStatus };
      } catch (error) {
        if (!(error instanceof ExtraHoursSettlementError)) throw error;
        return { requestId, checkoutStatus: "unavailable" };
      }
    }),
  );
}

export async function cancelStripeCheckout(userId: string, requestId: string) {
  if (!Types.ObjectId.isValid(requestId))
    throw new ExtraHoursSettlementError(404, "Approved extra-hours request not found.");
  const request = await ExtraHoursRequest.findOne({
    _id: requestId,
    studentUserId: userId,
  }).lean();
  if (!request) throw new ExtraHoursSettlementError(404, "Approved extra-hours request not found.");
  if (request.status === "paid" && request.paymentMethod === "gateway")
    return { requestId, checkoutStatus: "paid" as const, cancelled: false };
  if (request.status !== "awaiting-payment-choice" || !request.gatewayCheckoutSessionId)
    return { requestId, checkoutStatus: "inactive" as const, cancelled: false };
  const { checkoutStatus } = await resolveStripeCheckout(
    {
      requestId,
      studentUserId: userId,
      amount: request.totalCost,
    },
    request.gatewayCheckoutSessionId,
    true,
  );
  return { requestId, checkoutStatus, cancelled: checkoutStatus === "cancelled" };
}

export async function getApprovedExtraHours(
  userId: string,
  now = new Date(),
): Promise<z.infer<typeof approvedExtraHoursRequestSchema>[]> {
  const [requests, installment] = await Promise.all([
    ExtraHoursRequest.find({ studentUserId: userId, status: "awaiting-payment-choice" })
      .sort({ approvedAt: 1, _id: 1 })
      .lean(),
    UniversityInstallment.findOne({
      studentUserId: userId,
      status: "upcoming",
      dueAt: { $gte: now },
    })
      .sort({ dueAt: 1, _id: 1 })
      .lean(),
  ]);
  return requests.map((request) => ({
    id: request._id.toString(),
    academicTermId: request.academicTermId,
    courses: request.courses.map((course) => ({
      courseCode: course.courseCode,
      courseName: course.courseName,
      creditHours: course.creditHours,
      pricePerHour: course.pricePerHour,
      subtotal: course.subtotal,
    })),
    totalCost: request.totalCost,
    approvedAt: (request.approvedAt as Date).toISOString(),
    gatewayPaymentStatus: request.gatewayPaymentStatus ?? null,
    ...(request.gatewayCheckoutSessionId ? { gatewayCheckoutPending: true } : {}),
    nextInstallment: installment
      ? { id: installment._id.toString(), dueAt: installment.dueAt.toISOString() }
      : null,
  }));
}

export async function confirmDeferredExtraHours(
  userId: string,
  requestId: string,
  now = new Date(),
): Promise<z.infer<typeof deferredExtraHoursSchema>> {
  if (!Types.ObjectId.isValid(requestId))
    throw new ExtraHoursSettlementError(404, "Approved extra-hours request not found.");
  try {
    return await mongoose.connection.transaction(async (session) => {
      const request = await ExtraHoursRequest.findOne({
        _id: requestId,
        studentUserId: userId,
        status: "awaiting-payment-choice",
      }).session(session);
      if (!request) {
        const exists = await ExtraHoursRequest.exists({
          _id: requestId,
          studentUserId: userId,
        }).session(session);
        throw new ExtraHoursSettlementError(
          exists ? 409 : 404,
          exists
            ? "This request is no longer awaiting settlement."
            : "Approved extra-hours request not found.",
        );
      }
      requireNoPendingStripeCheckout(request);
      const installment = await UniversityInstallment.findOne({
        studentUserId: userId,
        status: "upcoming",
        dueAt: { $gte: now },
      })
        .sort({ dueAt: 1, _id: 1 })
        .session(session);
      if (!installment)
        throw new ExtraHoursSettlementError(404, "No upcoming university installment was found.");
      const confirmedAt = now;
      const [charge] = await DeferredCharge.create(
        [
          {
            studentUserId: userId,
            // Legacy databases still enforce uniqueness on this field.
            reference: `extra-hours-${request._id.toString()}`,
            seedTag: request.seedTag ?? null,
            requestId: request._id,
            installmentId: installment._id,
            amount: request.totalCost,
            status: "outstanding",
            confirmedAt,
          },
        ],
        { session },
      );
      if (!charge) throw new Error("Deferred charge was not created.");
      const updated = await ExtraHoursRequest.updateOne(
        { _id: request._id, studentUserId: userId, status: "awaiting-payment-choice" },
        {
          $set: {
            status: "deferred",
            activatedAt: confirmedAt,
            activatedCreditHours: request.courses.reduce(
              (total, course) => total + course.creditHours,
              0,
            ),
            activeCourseCodes: request.courses.map((course) => course.courseCode),
            deferredChargeId: charge._id,
          },
        },
        { session },
      );
      if (updated.modifiedCount !== 1)
        throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
      // The deferred charge and the student's notification commit together.
      await notifyExtraHoursDeferred(
        {
          request: studentNoticeRecord(request),
          chargeId: charge._id.toString(),
          installmentDueAt: installment.dueAt,
          confirmedAt,
        },
        session,
      );
      return {
        requestId: request._id.toString(),
        chargeId: charge._id.toString(),
        installmentId: installment._id.toString(),
        installmentDueAt: installment.dueAt.toISOString(),
        amount: request.totalCost,
        confirmedAt: confirmedAt.toISOString(),
        activatedCourses: request.courses.map((course) => course.courseCode),
      };
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const stillAwaitingChoice = await ExtraHoursRequest.exists({
        _id: requestId,
        studentUserId: userId,
        status: "awaiting-payment-choice",
      });
      if (!stillAwaitingChoice)
        throw new ExtraHoursSettlementError(409, "This request is no longer awaiting settlement.");
    }
    throw error;
  }
}

async function resolveFinancialRecordStudent(userId: string) {
  const [identity, profile] = await Promise.all([
    getAccountIdentity(userId),
    getStudentProfile(userId),
  ]);
  if (!identity?.fullName || !profile?.studentId) return null;
  return {
    id: userId,
    fullName: identity.fullName,
    studentId: profile.studentId,
  };
}

/** Exact wallet payment-debit ownership for one ExtraHoursRequest. */
export function isExactExtraHoursPaymentLineage(
  payment:
    | {
        type?: string;
        amount?: number;
        occurredAt?: Date;
        related?: { type?: string; id?: string } | null;
      }
    | null
    | undefined,
  requestId: string,
  totalCost: number,
): boolean {
  return (
    payment != null &&
    payment.type === "payment-debit" &&
    payment.related?.type === "request" &&
    payment.related.id === requestId &&
    payment.amount === totalCost &&
    payment.occurredAt instanceof Date
  );
}

/** Exact deferred-charge ownership for one ExtraHoursRequest. */
export function isExactExtraHoursDeferredChargeLineage(
  charge:
    | {
        requestId?: { toString(): string } | string | null;
        amount?: number;
        status?: string;
        confirmedAt?: Date | null;
      }
    | null
    | undefined,
  requestId: string,
  totalCost: number,
): boolean {
  if (!charge?.requestId || charge.amount !== totalCost) return false;
  if (charge.requestId.toString() !== requestId) return false;
  return (
    charge.status === "outstanding" || charge.status === "settled" || charge.status === "cancelled"
  );
}

/**
 * Build the canonical financial records for settled (paid/deferred/cancelled) extra-hours
 * requests, applying exact wallet-payment and deferred-charge lineage checks. Shared by the
 * Search and the per-term finance summary so both always agree on what a record is.
 */
export async function mapExtraHoursFinancialRecords(
  requests: SettledExtraHoursRequest[],
): Promise<ExtraHoursFinancialRecord[]> {
  if (requests.length === 0) return [];

  const chargeIds = requests.flatMap((request) =>
    request.deferredChargeId ? [request.deferredChargeId] : [],
  );
  const paymentIds = requests.flatMap((request) =>
    request.paymentTransactionId ? [request.paymentTransactionId] : [],
  );
  const [charges, payments, students] = await Promise.all([
    chargeIds.length === 0 && requests.length === 0
      ? Promise.resolve([])
      : DeferredCharge.find({
          $or: [
            ...(chargeIds.length > 0 ? [{ _id: { $in: chargeIds } }] : []),
            { requestId: { $in: requests.map((request) => request._id) } },
          ],
        })
          .select("status confirmedAt requestId amount")
          .lean(),
    paymentIds.length === 0
      ? Promise.resolve([])
      : WalletTransaction.find({ _id: { $in: paymentIds }, type: "payment-debit" })
          .select("occurredAt amount related type")
          .lean(),
    Promise.all(
      [...new Set(requests.map((request) => request.studentUserId))].map(async (userId) => {
        const student = await resolveFinancialRecordStudent(userId);
        return student ? ([userId, student] as const) : null;
      }),
    ),
  ]);

  const chargeById = new Map(charges.map((charge) => [charge._id.toString(), charge]));
  const paymentById = new Map(payments.map((payment) => [payment._id.toString(), payment]));
  const studentById = new Map(students.flatMap((entry) => (entry ? [entry] : [])));

  const records: ExtraHoursFinancialRecord[] = [];
  for (const request of requests) {
    const student = studentById.get(request.studentUserId);
    if (!student) continue;
    const requestId = request._id.toString();

    if (
      request.status === "paid" ||
      (request.status === "cancelled" && request.reversalType === "refund")
    ) {
      const method =
        request.paymentMethod ??
        (request.paymentTransactionId
          ? "wallet"
          : request.gatewayPaymentReference
            ? "gateway"
            : null);
      if (method === "wallet" && request.paymentTransactionId) {
        const payment = paymentById.get(request.paymentTransactionId.toString());
        if (!isExactExtraHoursPaymentLineage(payment, requestId, request.totalCost)) continue;
        records.push({
          requestId,
          student,
          amount: request.totalCost,
          status: request.status === "cancelled" ? "cancelled" : "paid",
          settlementOption: "pay-now",
          paymentMethod: "wallet",
          settlementStatus: request.status === "cancelled" ? "cancelled" : "settled",
          transactionReference: request.paymentTransactionId.toString(),
          deferredChargeReference: null,
          recordedAt: payment!.occurredAt.toISOString(),
        });
        continue;
      }
      if (method === "gateway" && request.gatewayPaymentReference && request.activatedAt) {
        records.push({
          requestId,
          student,
          amount: request.totalCost,
          status: request.status === "cancelled" ? "cancelled" : "paid",
          settlementOption: "pay-now",
          paymentMethod: "gateway",
          settlementStatus: request.status === "cancelled" ? "cancelled" : "settled",
          transactionReference: request.gatewayPaymentReference,
          deferredChargeReference: null,
          recordedAt: request.activatedAt.toISOString(),
        });
      }
      continue;
    }

    if (
      request.status !== "deferred" &&
      !(request.status === "cancelled" && request.reversalType === "deferred-charge-cancellation")
    )
      continue;
    const charge = request.deferredChargeId
      ? chargeById.get(request.deferredChargeId.toString())
      : charges.find((candidate) => candidate.requestId?.toString() === requestId);
    if (!charge) continue;
    const settlementStatus =
      charge!.status === "outstanding" ||
      charge!.status === "settled" ||
      charge!.status === "cancelled"
        ? charge!.status
        : null;
    if (!settlementStatus) continue;
    if (!isExactExtraHoursDeferredChargeLineage(charge, requestId, request.totalCost)) continue;
    records.push({
      requestId,
      student,
      amount: request.totalCost,
      status: request.status === "cancelled" ? "cancelled" : "deferred",
      settlementOption: "next-installment",
      paymentMethod: null,
      settlementStatus: request.status === "cancelled" ? "cancelled" : settlementStatus,
      transactionReference: null,
      deferredChargeReference: charge!._id.toString(),
      recordedAt: (
        charge!.confirmedAt ??
        request.activatedAt ??
        request.createdAt ??
        new Date(0)
      ).toISOString(),
    });
  }
  return records;
}

type CairoYmd = { year: number; month: number; day: number };

const cairoYmdFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function parseIsoDate(value: string): CairoYmd {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("Enter a date in YYYY-MM-DD format.");
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function cairoYmdAt(instant: Date): CairoYmd {
  const parts = cairoYmdFormatter.formatToParts(instant);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return { year: values.year!, month: values.month!, day: values.day! };
}

function compareCairoYmd(left: CairoYmd, right: CairoYmd) {
  return left.year - right.year || left.month - right.month || left.day - right.day;
}

/**
 * First UTC instant that belongs to the given Africa/Cairo calendar date.
 * Uses a binary search over Intl calendar parts so skipped local midnights
 * (DST start) and offset changes are handled without hardcoded offsets.
 */
export function cairoCalendarDayStart(value: string): Date {
  const target = parseIsoDate(value);
  // Any IANA offset stays within ±14h of UTC midnight for the civil date.
  let low = Date.UTC(target.year, target.month - 1, target.day) - 36 * 60 * 60 * 1000;
  let high = Date.UTC(target.year, target.month - 1, target.day) + 36 * 60 * 60 * 1000;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (compareCairoYmd(cairoYmdAt(new Date(mid)), target) < 0) low = mid + 1;
    else high = mid;
  }
  if (compareCairoYmd(cairoYmdAt(new Date(low)), target) !== 0) {
    throw new Error(`No Africa/Cairo calendar day exists for ${value}.`);
  }
  return new Date(low);
}

function nextIsoDay(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
}

function recordedAtBounds(dateFrom?: string, dateTo?: string) {
  const lower = dateFrom ? cairoCalendarDayStart(dateFrom) : null;
  const upper = dateTo ? cairoCalendarDayStart(nextIsoDay(dateTo)) : null;
  return { lower, upper };
}

function requestStatusesForSettlementOption(
  settlementOption?: "pay-now" | "next-installment",
): Array<"deferred" | "paid" | "cancelled"> {
  if (settlementOption === "pay-now") return ["paid", "cancelled"];
  if (settlementOption === "next-installment") return ["deferred", "cancelled"];
  return ["deferred", "paid", "cancelled"];
}

export function matchesFinancialRecordFilters(
  record: ExtraHoursFinancialRecord,
  input: {
    dateFrom?: string | undefined;
    dateTo?: string | undefined;
    settlementOption?: "pay-now" | "next-installment" | undefined;
    status?: "outstanding" | "settled" | "cancelled" | undefined;
    paymentMethod?: "wallet" | "gateway" | undefined;
  },
) {
  if (input.settlementOption && record.settlementOption !== input.settlementOption) return false;
  if (input.status && record.settlementStatus !== input.status) return false;
  if (input.paymentMethod && record.paymentMethod !== input.paymentMethod) return false;
  const recordedAt = new Date(record.recordedAt);
  const { lower, upper } = recordedAtBounds(input.dateFrom, input.dateTo);
  if (lower && recordedAt < lower) return false;
  if (upper && recordedAt >= upper) return false;
  return true;
}

export async function searchExtraHoursFinancialRecords(input: {
  studentId?: string | undefined;
  requestId?: string | undefined;
  transactionReference?: string | undefined;
  deferredChargeReference?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  settlementOption?: "pay-now" | "next-installment" | undefined;
  status?: "outstanding" | "settled" | "cancelled" | undefined;
  paymentMethod?: "wallet" | "gateway" | undefined;
  awaitingReversal?: "true" | "false" | undefined;
}): Promise<ExtraHoursFinancialRecord[]> {
  const statuses = requestStatusesForSettlementOption(input.settlementOption);
  let requests: SettledExtraHoursRequest[] = [];

  if (input.studentId) {
    const students = await findAdvisingStudentsByStudentId(input.studentId);
    if (students.length === 0) return [];
    requests = (await ExtraHoursRequest.find({
      studentUserId: { $in: students.map((student) => student.id) },
      status: { $in: statuses },
    })
      .sort({ createdAt: -1, _id: -1 })
      .lean()) as SettledExtraHoursRequest[];
  } else if (input.requestId) {
    if (!Types.ObjectId.isValid(input.requestId)) return [];
    const request = await ExtraHoursRequest.findOne({
      _id: input.requestId,
      status: { $in: statuses },
    }).lean();
    requests = request ? ([request] as SettledExtraHoursRequest[]) : [];
  } else if (input.transactionReference) {
    if (input.settlementOption === "next-installment") return [];
    let request = await ExtraHoursRequest.findOne({
      gatewayPaymentReference: input.transactionReference,
      status: { $in: ["paid", "cancelled"] },
    }).lean();
    if (!request && Types.ObjectId.isValid(input.transactionReference)) {
      const paymentId = new Types.ObjectId(input.transactionReference);
      const linkedPayment = await WalletTransaction.findOne({
        _id: paymentId,
        type: { $in: ["payment-debit", "refund-credit"] },
        "related.type": "request",
      })
        .select("related amount occurredAt type")
        .lean();
      const relatedRequestId = linkedPayment?.related?.id;
      if (relatedRequestId && Types.ObjectId.isValid(relatedRequestId)) {
        request = await ExtraHoursRequest.findOne({
          _id: relatedRequestId,
          $or: [{ paymentTransactionId: paymentId }, { refundTransactionId: paymentId }],
          status: { $in: ["paid", "cancelled"] },
          totalCost: linkedPayment.amount,
        }).lean();
      }
    }
    requests = request ? ([request] as SettledExtraHoursRequest[]) : [];
  } else if (input.deferredChargeReference) {
    if (!Types.ObjectId.isValid(input.deferredChargeReference)) return [];
    if (input.settlementOption === "pay-now") return [];
    const chargeId = new Types.ObjectId(input.deferredChargeReference);
    const charge = await DeferredCharge.findById(chargeId)
      .select("requestId status amount confirmedAt")
      .lean();
    if (!charge) return [];
    if (input.status && charge.status !== input.status) return [];
    const request = await ExtraHoursRequest.findOne({
      _id: charge.requestId,
      deferredChargeId: chargeId,
      status: { $in: ["deferred", "cancelled"] },
      totalCost: charge.amount,
    }).lean();
    if (
      !request ||
      !isExactExtraHoursDeferredChargeLineage(charge, request._id.toString(), request.totalCost)
    ) {
      return [];
    }
    requests = [request] as SettledExtraHoursRequest[];
  } else {
    const query: Record<string, unknown> = { status: { $in: statuses } };
    if (input.status === "settled" && !input.settlementOption) {
      // paid records are settled; deferred settled charges need charge lookup below
    } else if (input.status === "cancelled") {
      // Include both explicitly cancelled requests and historical cancelled deferred charges.
    } else if (input.status === "outstanding") {
      const charges = await DeferredCharge.find({ status: input.status })
        .select("requestId")
        .lean();
      if (charges.length === 0) return [];
      query._id = { $in: charges.map((charge) => charge.requestId) };
      query.status = "deferred";
    } else if (input.status === "settled" && input.settlementOption === "next-installment") {
      const charges = await DeferredCharge.find({ status: "settled" }).select("requestId").lean();
      if (charges.length === 0) return [];
      query._id = { $in: charges.map((charge) => charge.requestId) };
      query.status = "deferred";
    } else if (input.status === "settled" && input.settlementOption === "pay-now") {
      query.status = "paid";
    }
    requests = (await ExtraHoursRequest.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .lean()) as SettledExtraHoursRequest[];
  }

  if (input.awaitingReversal === "true") {
    // A cancellation request awaits the Coordinator until it is reversed (status cancelled) or declined.
    requests = requests.filter(
      (request) => Boolean(request.reversalRequestedAt) && request.status !== "cancelled",
    );
  }

  const records = await mapExtraHoursFinancialRecords(requests);
  const reversalRequestedAt = new Map(
    requests.flatMap((request) =>
      request.reversalRequestedAt
        ? [[request._id.toString(), request.reversalRequestedAt.toISOString()] as const]
        : [],
    ),
  );
  return records
    .filter((record) => matchesFinancialRecordFilters(record, input))
    .map((record) => {
      const requestedAt = reversalRequestedAt.get(record.requestId);
      return requestedAt ? { ...record, reversalRequestedAt: requestedAt } : record;
    });
}

export async function getExtraHoursFinancialRecordDetail(
  requestId: string,
): Promise<ExtraHoursFinancialRecordDetail | null> {
  if (!Types.ObjectId.isValid(requestId)) return null;

  const request = await ExtraHoursRequest.findOne({
    _id: requestId,
    status: { $in: ["paid", "deferred", "cancelled"] },
  }).lean();
  if (
    !request ||
    (request.status !== "paid" && request.status !== "deferred" && request.status !== "cancelled")
  )
    return null;
  const originalStatus =
    request.status === "cancelled"
      ? request.reversalType === "refund"
        ? "paid"
        : request.reversalType === "deferred-charge-cancellation"
          ? "deferred"
          : null
      : request.status;
  if (!originalStatus) return null;
  const reversal =
    request.cancelledAt && request.cancelledByUserId && request.reversalType
      ? {
          type: request.reversalType,
          cancelledAt: request.cancelledAt.toISOString(),
          cancelledByUserId: request.cancelledByUserId,
          refundTransactionReference: request.refundTransactionId?.toString() ?? null,
        }
      : null;

  const reversalRequestedFields = request.reversalRequestedAt
    ? { reversalRequestedAt: request.reversalRequestedAt.toISOString() }
    : {};

  const student = await resolveFinancialRecordStudent(request.studentUserId);
  if (!student) return null;

  const courses = request.courses.map((course) => ({
    courseCode: course.courseCode,
    courseName: course.courseName,
    creditHours: course.creditHours,
    pricePerHour: course.pricePerHour,
    subtotal: course.subtotal,
  }));

  if (originalStatus === "paid") {
    const method =
      request.paymentMethod ??
      (request.paymentTransactionId
        ? "wallet"
        : request.gatewayPaymentReference
          ? "gateway"
          : null);
    let paymentReference: string;
    let paymentAmount: number;
    let paymentOccurredAt: Date;
    let paymentType: "payment-debit" | "gateway-payment";
    if (method === "wallet" && request.paymentTransactionId) {
      const payment = await WalletTransaction.findOne({
        _id: request.paymentTransactionId,
        type: "payment-debit",
        "related.type": "request",
        "related.id": request._id.toString(),
      }).lean();
      if (!isExactExtraHoursPaymentLineage(payment, request._id.toString(), request.totalCost)) {
        return null;
      }
      paymentReference = payment!._id.toString();
      paymentAmount = payment!.amount;
      paymentOccurredAt = payment!.occurredAt;
      paymentType = "payment-debit";
    } else if (method === "gateway" && request.gatewayPaymentReference && request.activatedAt) {
      paymentReference = request.gatewayPaymentReference;
      paymentAmount = request.totalCost;
      paymentOccurredAt = request.activatedAt;
      paymentType = "gateway-payment";
    } else {
      return null;
    }

    return {
      requestId: request._id.toString(),
      student,
      amount: request.totalCost,
      status: request.status === "cancelled" ? "cancelled" : "paid",
      settlementOption: "pay-now",
      paymentMethod: method,
      settlementStatus: request.status === "cancelled" ? "cancelled" : "settled",
      transactionReference: paymentReference,
      deferredChargeReference: null,
      recordedAt: (paymentOccurredAt ?? request.createdAt ?? new Date(0)).toISOString(),
      academicTermId: request.academicTermId,
      approvedAt: request.approvedAt ? request.approvedAt.toISOString() : null,
      decidedAt: request.decidedAt ? request.decidedAt.toISOString() : null,
      responseNote: request.responseNote ?? null,
      courses,
      payment: {
        transactionReference: paymentReference,
        amount: paymentAmount,
        occurredAt: paymentOccurredAt.toISOString(),
        type: paymentType,
      },
      deferredCharge: null,
      reversal,
      ...reversalRequestedFields,
    };
  }

  if (!request.deferredChargeId) return null;
  const charge = await DeferredCharge.findOne({
    _id: request.deferredChargeId,
    requestId: request._id,
  }).lean();
  if (!isExactExtraHoursDeferredChargeLineage(charge, request._id.toString(), request.totalCost)) {
    return null;
  }

  const installment = charge!.installmentId
    ? await UniversityInstallment.findById(charge!.installmentId).select("dueAt").lean()
    : null;
  const settlementStatus =
    charge!.status === "outstanding" ||
    charge!.status === "settled" ||
    charge!.status === "cancelled"
      ? charge!.status
      : null;
  if (!settlementStatus) return null;

  return {
    requestId: request._id.toString(),
    student,
    amount: request.totalCost,
    status: request.status === "cancelled" ? "cancelled" : "deferred",
    settlementOption: "next-installment",
    paymentMethod: null,
    settlementStatus,
    transactionReference: null,
    deferredChargeReference: charge!._id.toString(),
    recordedAt: (
      charge!.confirmedAt ??
      request.activatedAt ??
      request.createdAt ??
      new Date(0)
    ).toISOString(),
    academicTermId: request.academicTermId,
    approvedAt: request.approvedAt ? request.approvedAt.toISOString() : null,
    decidedAt: request.decidedAt ? request.decidedAt.toISOString() : null,
    responseNote: request.responseNote ?? null,
    courses,
    payment: null,
    deferredCharge: {
      deferredChargeReference: charge!._id.toString(),
      amount: charge!.amount,
      status: settlementStatus,
      confirmedAt: charge!.confirmedAt.toISOString(),
      installmentId: charge!.installmentId ? charge!.installmentId.toString() : null,
      installmentDueAt: installment?.dueAt ? installment.dueAt.toISOString() : null,
    },
    reversal,
    ...reversalRequestedFields,
  };
}
