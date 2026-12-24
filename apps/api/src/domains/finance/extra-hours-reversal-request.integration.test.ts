import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StudentProfile } from "../accounts/model.js";
import { createCoordinatorNoticeAudienceFixture } from "../accounts/coordinator-audience-test-support.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { ExtraCreditHoursRequestError } from "./extra-credit-hours.js";
import { requestExtraHoursReversal } from "./extra-hours-reversal-request.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";
import {
  financialReversalRequestedEventId,
  financialReversalRequestedType,
} from "./coordinator-notifications.js";
import { reverseExtraHoursRequest } from "./service.js";

function transientError() {
  const error = new mongoose.mongo.MongoServerError({ message: "Simulated transient error" });
  error.addErrorLabel("TransientTransactionError");
  return error;
}

function failPublishAfter(passes: number, error: Error) {
  const original = notifications.publish.bind(notifications);
  let calls = 0;
  return vi.spyOn(notifications, "publish").mockImplementation(async (event, options) => {
    calls += 1;
    if (calls === passes + 1) throw error;
    return original(event, options);
  });
}

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Advisor reversal request (hand-off, notice)",
  { timeout: 60_000 },
  () => {
    const databaseName = `chronos_it96_reversal_test_${randomUUID().replaceAll("-", "")}`;
    const now = new Date("2026-11-20T10:00:00.000Z");
    let audience: Awaited<ReturnType<typeof createCoordinatorNoticeAudienceFixture>>;
    let serial = 0;

    const advisor = () => ({ id: audience.advisorUserId, role: "advisor" });
    const reversalNotices = () =>
      Notification.find({ type: financialReversalRequestedType }).sort({ _id: 1 }).lean();

    // Approved requests use the production shape: a gateway-paid record needs no wallet
    // ledger row, and a deferred record needs its installment and outstanding charge.
    async function createApprovedRequest(
      status: "paid" | "deferred",
      studentUserId = audience.studentUserId,
    ) {
      serial += 1;
      const base = {
        studentUserId,
        advisorUserId: audience.advisorUserId,
        academicTermId: "reversal-term",
        status,
        courses: [
          {
            courseCode: "CSEN 501",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 200,
            subtotal: 600,
          },
          {
            courseCode: "MATH 501",
            courseName: "Discrete Mathematics",
            creditHours: 2,
            pricePerHour: 100,
            subtotal: 200,
          },
        ],
        requestedHours: 5,
        totalCost: 800,
        approvedAt: new Date("2026-11-10T10:00:00.000Z"),
        activatedAt: new Date("2026-11-11T10:00:00.000Z"),
        activatedCreditHours: 5,
        activeCourseCodes: ["CSEN 501", "MATH 501"],
      };
      if (status === "paid") {
        return ExtraHoursRequest.create({
          ...base,
          paymentMethod: "gateway",
          gatewayPaymentReference: `reversal-gateway-${serial}`,
        });
      }
      const installment = await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-12-15T00:00:00.000Z"),
        status: "upcoming",
      });
      const request = await ExtraHoursRequest.create(base);
      const charge = await DeferredCharge.create({
        studentUserId,
        requestId: request._id,
        installmentId: installment._id,
        amount: 800,
        status: "outstanding",
        confirmedAt: new Date("2026-11-11T10:00:00.000Z"),
      });
      request.deferredChargeId = charge._id;
      await request.save();
      return request;
    }

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        ExtraHoursRequest.init(),
        DeferredCharge.init(),
        UniversityInstallment.init(),
        WalletAccount.init(),
        WalletTransaction.init(),
        Notification.init(),
        StudentProfile.init(),
      ]);
      audience = await createCoordinatorNoticeAudienceFixture("Reversal");
    });
    beforeEach(async () => {
      await Promise.all([
        Notification.deleteMany({}),
        ExtraHoursRequest.deleteMany({}),
        DeferredCharge.deleteMany({}),
        UniversityInstallment.deleteMany({}),
        WalletAccount.deleteMany({}),
        WalletTransaction.deleteMany({}),
      ]);
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it96_reversal_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("notifies every active coordinator once for a paid request and nobody else", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();

      const result = await requestExtraHoursReversal(advisor(), id, now);
      expect(result).toEqual({
        id,
        reversalType: "refund",
        amount: 800,
        reversalRequestedAt: now.toISOString(),
      });

      const items = await reversalNotices();
      expect(items.map((item) => item.recipientUserId).sort()).toEqual(
        [...audience.coordinatorIds].sort(),
      );
      expect(await Notification.countDocuments()).toBe(audience.coordinatorIds.length);
      for (const item of items) {
        expect(item).toMatchObject({
          eventId: financialReversalRequestedEventId(id),
          type: "finance.reversal-requested",
          actionUrl: `/extra-hours/financial-records/${id}`,
          source: { area: "finance", entityId: id },
          occurredAt: new Date(now),
        });
        expect(item.body).toContain("Reversal Student");
        expect(item.body).toContain("CSEN 501, MATH 501");
        expect(item.body).toContain("refund EGP 800 to the student's wallet");
      }
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "paid",
        reversalRequestedAt: now,
        reversalRequestedByUserId: audience.advisorUserId,
      });
    });

    it("names the amount that will be removed from the next installment for a deferred request", async () => {
      const request = await createApprovedRequest("deferred");
      const id = request._id.toString();

      const result = await requestExtraHoursReversal(advisor(), id, now);
      expect(result).toMatchObject({ reversalType: "deferred-charge-cancellation", amount: 800 });

      const items = await reversalNotices();
      expect(items).toHaveLength(audience.coordinatorIds.length);
      for (const item of items) {
        expect(item.body).toContain(
          "remove EGP 800 from the student's next installment without a wallet credit",
        );
      }
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "deferred",
        reversalRequestedAt: now,
      });
    });

    it("rejects a coordinator, a student and an advisor who did not request it, with no state change or notice", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();

      await expect(
        requestExtraHoursReversal({ id: audience.otherAdvisorUserId, role: "advisor" }, id, now),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        requestExtraHoursReversal(
          { id: audience.coordinatorIds[0]!, role: "coordinator" },
          id,
          now,
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        requestExtraHoursReversal(
          { id: audience.studentUserId, role: "advising-student" },
          id,
          now,
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        requestExtraHoursReversal({ id: audience.administratorId, role: "administrator" }, id, now),
      ).rejects.toBeInstanceOf(ExtraCreditHoursRequestError);

      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "paid",
        reversalRequestedAt: null,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("rejects the requesting advisor once the student is no longer assigned to them", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();
      await StudentProfile.updateOne(
        { userId: audience.studentUserId },
        { $set: { assignedAdvisorId: audience.otherAdvisorUserId } },
      );
      try {
        await expect(requestExtraHoursReversal(advisor(), id, now)).rejects.toMatchObject({
          status: 404,
        });
      } finally {
        await StudentProfile.updateOne(
          { userId: audience.studentUserId },
          { $set: { assignedAdvisorId: audience.advisorUserId } },
        );
      }
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        reversalRequestedAt: null,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("rejects pending, rejected, withdrawn, awaiting-payment and already cancelled requests", async () => {
      for (const status of [
        "pending",
        "rejected",
        "withdrawn",
        "awaiting-payment-choice",
      ] as const) {
        const request = await ExtraHoursRequest.create({
          studentUserId: audience.studentUserId,
          advisorUserId: audience.advisorUserId,
          academicTermId: "reversal-term",
          status,
          courses: [
            {
              courseCode: "CSEN 501",
              courseName: "Networks",
              creditHours: 3,
              pricePerHour: 200,
              subtotal: 600,
            },
          ],
          totalCost: 600,
          ...(status === "awaiting-payment-choice" ? { approvedAt: now } : {}),
        });
        await expect(
          requestExtraHoursReversal(advisor(), request._id.toString(), now),
        ).rejects.toMatchObject({ status: 409 });
      }

      const paid = await createApprovedRequest("paid");
      await reverseExtraHoursRequest("coordinator-test", paid._id.toString(), now);
      await expect(requestExtraHoursReversal(advisor(), paid._id.toString(), now)).rejects.toThrow(
        "already been cancelled",
      );

      // The refund also notifies the student; only the reversal-request type is counted here.
      expect(await reversalNotices()).toHaveLength(0);
    });

    it("rejects a paid request whose wallet payment cannot be verified", async () => {
      const request = await ExtraHoursRequest.create({
        studentUserId: audience.studentUserId,
        advisorUserId: audience.advisorUserId,
        academicTermId: "reversal-term",
        status: "paid",
        courses: [
          {
            courseCode: "CSEN 501",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 200,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: now,
        activatedAt: now,
        paymentMethod: "wallet",
      });
      await expect(
        requestExtraHoursReversal(advisor(), request._id.toString(), now),
      ).rejects.toMatchObject({ status: 409 });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("rejects a deferred request whose charge is no longer outstanding", async () => {
      const request = await createApprovedRequest("deferred");
      await DeferredCharge.updateOne({ requestId: request._id }, { $set: { status: "settled" } });
      await expect(
        requestExtraHoursReversal(advisor(), request._id.toString(), now),
      ).rejects.toThrow("Only an unpaid deferred charge can be cancelled.");
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        reversalRequestedAt: null,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("accepts one request and rejects a repeated submission, leaving one notice per coordinator", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();

      await requestExtraHoursReversal(advisor(), id, now);
      await expect(requestExtraHoursReversal(advisor(), id, now)).rejects.toThrow(
        "already waiting for Coordinator reversal",
      );

      expect(
        await Notification.countDocuments({ eventId: financialReversalRequestedEventId(id) }),
      ).toBe(audience.coordinatorIds.length);
      expect(await Notification.countDocuments()).toBe(audience.coordinatorIds.length);
    });

    it("lets only one of two concurrent submissions win", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();

      const outcomes = await Promise.allSettled([
        requestExtraHoursReversal(advisor(), id, now),
        requestExtraHoursReversal(advisor(), id, now),
      ]);
      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(
        await Notification.countDocuments({ eventId: financialReversalRequestedEventId(id) }),
      ).toBe(audience.coordinatorIds.length);
    });

    it("rolls the reversal request back when publishing a notice fails", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(
        new Error("Simulated publish failure"),
      );

      await expect(requestExtraHoursReversal(advisor(), id, now)).rejects.toThrow(
        "Simulated publish failure",
      );
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "paid",
        reversalRequestedAt: null,
        reversalRequestedByUserId: null,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("does not duplicate the request or the notices when a transaction is retried", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();
      // The second coordinator's notice fails with a transient error once, so the whole
      // transaction is retried. The retry must write each notice exactly once.
      failPublishAfter(1, transientError());

      await requestExtraHoursReversal(advisor(), id, now);
      expect(
        await Notification.countDocuments({ eventId: financialReversalRequestedEventId(id) }),
      ).toBe(audience.coordinatorIds.length);
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        reversalRequestedAt: now,
      });
    });

    it("keeps reversal working for a request the advisor did not ask to cancel", async () => {
      const request = await createApprovedRequest("paid");
      const id = request._id.toString();

      const result = await reverseExtraHoursRequest("coordinator-test", id, now);
      expect(result).toMatchObject({ status: "cancelled", type: "refund", amount: 800 });
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "cancelled",
        reversalType: "refund",
        reversalRequestedAt: null,
      });
      // The Coordinator's own reversal never produces a reversal-request notice.
      expect(await reversalNotices()).toHaveLength(0);
    });

    it("keeps the advisor request on record and sends no further notice when the coordinator reverses it", async () => {
      const request = await createApprovedRequest("deferred");
      const id = request._id.toString();
      await requestExtraHoursReversal(advisor(), id, now);
      const noticesBefore = await reversalNotices();

      const result = await reverseExtraHoursRequest("coordinator-test", id, now);
      expect(result).toMatchObject({
        status: "cancelled",
        type: "deferred-charge-cancellation",
        amount: 800,
      });
      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "cancelled",
        reversalRequestedAt: now,
        reversalRequestedByUserId: audience.advisorUserId,
      });
      expect(await reversalNotices()).toHaveLength(noticesBefore.length);
    });
  },
);
