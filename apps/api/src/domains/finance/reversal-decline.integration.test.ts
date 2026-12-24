import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StudentProfile } from "../accounts/model.js";
import { createCoordinatorNoticeAudienceFixture } from "../accounts/coordinator-audience-test-support.js";
import { Notification } from "../notifications/model.js";
import {
  declineExtraHoursReversalRequest,
  requestExtraHoursReversal,
} from "./extra-hours-reversal-request.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";
import {
  financialReversalDeclinedEventId,
  financialReversalDeclinedType,
} from "./coordinator-notifications.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Reversal decline notice",
  { timeout: 60_000 },
  () => {
    const databaseName = `chronos_it96_decline_test_${randomUUID().replaceAll("-", "")}`;
    const now = new Date("2026-11-20T10:00:00.000Z");
    const declinedAt = new Date("2026-11-21T10:00:00.000Z");
    let audience: Awaited<ReturnType<typeof createCoordinatorNoticeAudienceFixture>>;
    let serial = 0;

    const advisor = () => ({ id: audience.advisorUserId, role: "advisor" });
    const coordinator = () => ({ id: audience.coordinatorIds[0]!, role: "coordinator" });
    const declinedNotices = () =>
      Notification.find({ type: financialReversalDeclinedType }).sort({ _id: 1 }).lean();

    // A gateway-paid approved request with two courses, the production shape used by reversals.
    async function createPaidRequest() {
      serial += 1;
      return ExtraHoursRequest.create({
        studentUserId: audience.studentUserId,
        advisorUserId: audience.advisorUserId,
        academicTermId: "reversal-decline-term",
        status: "paid",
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
        paymentMethod: "gateway",
        gatewayPaymentReference: `reversal-decline-gateway-${serial}`,
      });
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
      audience = await createCoordinatorNoticeAudienceFixture("Decline");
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
            !/^chronos_it96_decline_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("notifies only the requesting advisor, exactly once, when a coordinator declines", async () => {
      const request = await createPaidRequest();
      const id = request._id.toString();
      await requestExtraHoursReversal(advisor(), id, now);

      await declineExtraHoursReversalRequest(coordinator(), id, declinedAt);

      const notices = await declinedNotices();
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        recipientUserId: audience.advisorUserId,
        eventId: financialReversalDeclinedEventId(id, declinedAt),
        type: "finance.reversal-declined",
        title: "Cancellation request declined",
        actionUrl: "/extra-hours",
        source: { area: "finance", entityId: id },
        occurredAt: declinedAt,
      });
      expect(notices[0]!.body).toContain("Decline Student");
      expect(notices[0]!.body).toContain("CSEN 501, MATH 501");
      expect(notices[0]!.body).toContain("EGP 800");
      expect(notices[0]!.body).toContain("The request stays approved.");

      // No other advisor and no coordinator receives the decline notice.
      expect(
        await Notification.countDocuments({
          type: financialReversalDeclinedType,
          recipientUserId: { $in: [audience.otherAdvisorUserId, ...audience.coordinatorIds] },
        }),
      ).toBe(0);

      expect(await ExtraHoursRequest.findById(id).lean()).toMatchObject({
        status: "paid",
        reversalRequestedAt: null,
        reversalRequestedByUserId: null,
        reversalDeclinedAt: declinedAt,
        reversalDeclinedByUserId: audience.coordinatorIds[0],
      });
    });

    it("publishes no notice when there is no pending request to decline", async () => {
      const request = await createPaidRequest();
      const id = request._id.toString();
      await requestExtraHoursReversal(advisor(), id, now);
      await declineExtraHoursReversalRequest(coordinator(), id, declinedAt);

      await expect(
        declineExtraHoursReversalRequest(coordinator(), id, new Date("2026-11-22T10:00:00.000Z")),
      ).rejects.toMatchObject({ status: 409 });

      expect(await declinedNotices()).toHaveLength(1);
      expect(await Notification.countDocuments({ type: financialReversalDeclinedType })).toBe(1);
    });
  },
);
