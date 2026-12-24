import { demoInstallmentDates } from "../finance/demo-installments.js";
import { createHmac, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Swap events need the second demo normal student, as in `pnpm demo:init`.
vi.hoisted(() => {
  process.env.CHRONOS_DEMO_SWAP_FIXTURES = "true";
});

import { createAuth, type Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { provisionDemoSystem } from "../../infrastructure/demo-system.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import type { CurrentAccount } from "../accounts/service.js";
import { extraCreditHoursService } from "../finance/extra-credit-hours.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  WalletAccount,
  WalletTransaction,
} from "../finance/model.js";
import { notifyExtraHoursDecided } from "../finance/student-notifications.js";
import {
  confirmDeferredExtraHours,
  confirmPaidExtraHours,
  handleStripeCheckoutWebhook,
} from "../finance/service.js";
import { ExitExamRequest, GraduationPlan } from "../graduation/model.js";
import { graduationPlanService } from "../graduation/service.js";
import { SlotChangeRequest, SwapRequest } from "../requests/model.js";
import { requestsService } from "../requests/service.js";
import { slotChangeReviewService } from "../requests/slot-change-review-service.js";
import { StudentSchedule } from "../schedules/model.js";
import { demoTermId } from "../terms/demo-terms.js";
import { studentNoticeDemoExamplePrefix } from "./demo-student-notifications.js";
import { Notification } from "./model.js";
import { studentNoticeNotificationTypes } from "./student-notifications.js";
import { notifications } from "./service.js";

const failure = () => new Error("Test: notification store unavailable");

async function expireStripeSession(requestId: string, studentUserId: string, sessionId: string) {
  const oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_notice_test";
  const payload = Buffer.from(
    JSON.stringify({
      id: `evt_expired_${sessionId}`,
      type: "checkout.session.expired",
      data: {
        object: {
          id: sessionId,
          client_reference_id: requestId,
          amount_total: 60000,
          currency: "egp",
          payment_status: "unpaid",
          payment_intent: null,
          metadata: { requestId, studentUserId },
        },
      },
    }),
  );
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET!)
    .update(`${timestamp}.`)
    .update(payload)
    .digest("hex");
  try {
    await handleStripeCheckoutWebhook(payload, `t=${timestamp},v1=${digest}`);
  } finally {
    if (oldSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = oldSecret;
  }
}

/** Signs and delivers a Stripe test-mode Checkout event to the real webhook handler. */
async function deliverStripeCheckoutEvent(body: Record<string, unknown>) {
  const oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_notice_test";
  const payload = Buffer.from(JSON.stringify(body));
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET)
    .update(`${timestamp}.`)
    .update(payload)
    .digest("hex");
  try {
    return await handleStripeCheckoutWebhook(payload, `t=${timestamp},v1=${digest}`);
  } finally {
    if (oldSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = oldSecret;
  }
}

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Student notifications on real workflows",
  { timeout: 60000 },
  () => {
    const databaseName = `chronos_it117_test_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;
    let seededAcceptanceEvent: string;
    const accounts = new Map<string, CurrentAccount>();
    const account = (key: string) => {
      const found = accounts.get(key);
      if (!found) throw new Error(`Missing demo account ${key}`);
      return found;
    };
    /** Live events only; the seeded demo examples are excluded. */
    async function events(filter: Record<string, unknown> = {}) {
      return Notification.find({
        type: { $in: [...studentNoticeNotificationTypes] },
        eventId: {
          $nin: [new RegExp(`^${studentNoticeDemoExamplePrefix}`), seededAcceptanceEvent],
        },
        ...filter,
      }).lean();
    }
    async function eventsFor(key: string, type?: string) {
      return events({ recipientUserId: account(key).id, ...(type ? { type } : {}) });
    }

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "student-notice-notification-integration-secret-at-least-32-chars",
      );
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      auth = createAuth(mongoose.connection, async () => {});
      await Notification.init();
      await provisionDemoSystem(auth, "create", "StudentNoticeTest123!");
      const accepted = await GraduationPlan.findOne({ seedTag: demoSeedTag, status: "accepted" })
        .select("_id")
        .lean();
      expect(accepted).not.toBeNull();
      seededAcceptanceEvent = `graduation:plan:${accepted!._id}:accepted`;
      for (const { fixture, user } of await getTaggedDemoUsers(auth))
        accounts.set(fixture.key, {
          id: user.id,
          name: user.name,
          email: user.email,
          role: fixture.role,
        });
    }, 120_000);
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it117_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        delete process.env.CHRONOS_DEMO_SWAP_FIXTURES;
      }
    });

    /** The next publish throws; later calls reach the real in-app adapter again. */
    function failNextPublish() {
      return vi.spyOn(notifications, "publish").mockRejectedValueOnce(failure());
    }

    describe("whole-schedule swaps (normal students)", () => {
      async function openSwap() {
        const profileId = (await mongoose.connection
          .collection("studentprofiles")
          .findOne({ userId: account("normal-student").id }))!._id;
        return SwapRequest.findOne({ requester: profileId, status: "Open" }).lean();
      }

      it("notified the requester once when the demo swap request opened", async () => {
        const request = await openSwap();
        expect(request).not.toBeNull();
        const opened = await eventsFor("normal-student", "requests.swap-opened");
        expect(opened).toHaveLength(1);
        expect(opened[0]).toMatchObject({
          eventId: `requests:swap:${request!._id.toString()}:opened`,
          actionUrl: "/requests",
          source: { area: "requests", entityId: request!._id.toString() },
        });
        expect(opened[0]!.body).toContain("group 1 to group 2");
        expect(await events({ type: "requests.swap-opened" })).toHaveLength(1);
      });

      it("rolls back the completed swap when its notification cannot be published", async () => {
        const request = (await openSwap())!;
        const before = await StudentSchedule.find({ academicTermId: demoTermId, kind: "standard" })
          .select("studentUserId groupNumber revision")
          .lean();
        failNextPublish();
        await expect(
          requestsService.completeSwapRequest(account("normal-student-2"), request._id.toString()),
        ).rejects.toThrow("notification store unavailable");
        expect((await SwapRequest.findById(request._id).lean())?.status).toBe("Open");
        expect(
          await StudentSchedule.find({ academicTermId: demoTermId, kind: "standard" })
            .select("studentUserId groupNumber revision")
            .lean(),
        ).toEqual(before);
        expect(await events({ type: "requests.swap-completed" })).toHaveLength(0);
      });

      it("notifies exactly both participants when the swap completes, without duplicates", async () => {
        const request = (await openSwap())!;
        await expect(
          requestsService.completeSwapRequest(account("normal-student-2"), request._id.toString()),
        ).resolves.toMatchObject({ status: "Completed", newGroupNumber: "1" });
        await expect(
          requestsService.completeSwapRequest(account("normal-student-2"), request._id.toString()),
        ).rejects.toMatchObject({ status: 409 });

        const completed = await events({ type: "requests.swap-completed" });
        expect(completed.map((event) => event.recipientUserId).sort()).toEqual(
          [account("normal-student").id, account("normal-student-2").id].sort(),
        );
        for (const event of completed)
          expect(event).toMatchObject({
            eventId: `requests:swap:${request._id.toString()}:completed`,
            actionUrl: "/requests",
          });
        const requester = completed.find((e) => e.recipientUserId === account("normal-student").id);
        expect(requester!.body).toContain("from group 1 to group 2");
      });

      it("publishes nothing for a swap request that fails validation or atomicity", async () => {
        // Advising students cannot open swaps.
        await expect(
          requestsService.createSwapRequest(account("advising-student"), { desiredGroups: ["1"] }),
        ).rejects.toMatchObject({ status: 403 });
        // Omar is now in group 2; a failed publish leaves no Open request behind.
        failNextPublish();
        await expect(
          requestsService.createSwapRequest(account("normal-student"), { desiredGroups: ["1"] }),
        ).rejects.toThrow("notification store unavailable");
        expect(await openSwap()).toBeNull();
        expect(await events({ type: "requests.swap-opened" })).toHaveLength(1);

        const created = await requestsService.createSwapRequest(account("normal-student"), {
          desiredGroups: ["1"],
        });
        const opened = await eventsFor("normal-student", "requests.swap-opened");
        expect(opened.map((event) => event.eventId)).toContain(
          `requests:swap:${created.id}:opened`,
        );
        expect(opened).toHaveLength(2);
        await requestsService.withdrawSwapRequest(account("normal-student"), created.id);
      });
    });

    describe("advising slot-change decisions", () => {
      async function pending(component: "lab" | "lecture") {
        return SlotChangeRequest.findOne({ componentType: component, status: "Pending" }).lean();
      }

      it("does not notify for a forbidden reviewer or a failed publish", async () => {
        const lab = (await pending("lab"))!;
        await expect(
          slotChangeReviewService.review(account("advisor-2"), lab._id.toString(), {
            decision: "Rejected",
          }),
        ).rejects.toMatchObject({ status: 404 });
        const scheduleBefore = await StudentSchedule.findOne({ _id: lab.scheduleId }).lean();
        failNextPublish();
        await expect(
          slotChangeReviewService.review(account("advisor"), lab._id.toString(), {
            decision: "Rejected",
            responseNote: "Not now.",
          }),
        ).rejects.toThrow("notification store unavailable");
        expect((await SlotChangeRequest.findById(lab._id).lean())?.status).toBe("Pending");
        expect((await StudentSchedule.findOne({ _id: lab.scheduleId }).lean())?.revision).toBe(
          scheduleBefore?.revision,
        );
        expect(await events({ type: "requests.slot-change-decided" })).toHaveLength(0);
      });

      it("notifies only the requesting advising student of approval and rejection", async () => {
        const lab = (await pending("lab"))!;
        const lecture = (await pending("lecture"))!;
        const details = await slotChangeReviewService.getDetails(
          account("advisor"),
          lab._id.toString(),
        );
        const alternative = details.alternatives.find((item) => !item.blockingIssues.length);
        expect(alternative).toBeDefined();
        await slotChangeReviewService.review(account("advisor"), lab._id.toString(), {
          decision: "Approved",
          replacementSlotId: alternative!.slotId,
          responseNote: "Moved to the open lab group.",
        });
        await slotChangeReviewService.review(account("coordinator"), lecture._id.toString(), {
          decision: "Rejected",
          responseNote: "The alternative lecture clashes.",
        });
        await expect(
          slotChangeReviewService.review(account("advisor"), lab._id.toString(), {
            decision: "Rejected",
          }),
        ).rejects.toMatchObject({ status: 409 });

        const decided = await events({ type: "requests.slot-change-decided" });
        expect(decided).toHaveLength(2);
        expect(new Set(decided.map((event) => event.recipientUserId))).toEqual(
          new Set([account("advising-student-11").id]),
        );
        const approved = decided.find((e) => e.eventId.includes(lab._id.toString()))!;
        expect(approved).toMatchObject({
          title: "Slot-change request approved",
          actionUrl: "/schedule",
          eventId: `requests:slot-change:${lab._id.toString()}:decided`,
        });
        expect(approved.body).toContain("CSEN 501 lab");
        expect(approved.body).toContain("Moved to the open lab group.");
        const rejected = decided.find((e) => e.eventId.includes(lecture._id.toString()))!;
        expect(rejected.title).toBe("Slot-change request rejected");
        expect(rejected.body).toContain("The alternative lecture clashes.");
      });
    });

    describe("extra-hours decisions, payments and deferred charges", () => {
      const pendingFilter = () => ({
        studentUserId: account("advising-student-9").id,
        demoKey: "student-notice-pending-decision",
      });

      it("keeps the request pending and silent when the decision cannot be published", async () => {
        const request = (await ExtraHoursRequest.findOne(pendingFilter()).lean())!;
        expect(request.status).toBe("pending");
        await expect(
          extraCreditHoursService.decideRequest(account("advisor"), request._id.toString(), {
            decision: "approved",
            responseNote: "Approved.",
          }),
        ).rejects.toMatchObject({ status: 403 });
        failNextPublish();
        await expect(
          extraCreditHoursService.decideRequest(account("coordinator"), request._id.toString(), {
            decision: "approved",
            responseNote: "Approved.",
          }),
        ).rejects.toThrow("notification store unavailable");
        expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe("pending");
        expect(await events({ type: "finance.extra-hours-decided" })).toHaveLength(0);
      });

      it("notifies the student once when concurrent Coordinator decisions race", async () => {
        const request = (await ExtraHoursRequest.findOne(pendingFilter()).lean())!;
        const results = await Promise.allSettled(
          ["approved", "rejected"].map((decision) =>
            extraCreditHoursService.decideRequest(account("coordinator"), request._id.toString(), {
              decision: decision as "approved" | "rejected",
              responseNote: `Coordinator ${decision} this request.`,
            }),
          ),
        );
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const decided = await events({ type: "finance.extra-hours-decided" });
        expect(decided).toHaveLength(1);
        expect(decided[0]).toMatchObject({
          recipientUserId: account("advising-student-9").id,
          eventId: `finance:extra-hours:${request._id.toString()}:decided`,
          actionUrl: "/wallet",
        });
        const stored = (await ExtraHoursRequest.findById(request._id).lean())!;
        expect(decided[0]!.title).toBe(
          stored.status === "rejected"
            ? "Extra-hours request rejected"
            : "Extra-hours request approved",
        );
        expect(decided[0]!.body).toContain(request.courses[0]!.courseCode);
        expect(decided[0]!.body).toContain(`EGP ${request.totalCost.toLocaleString("en-US")}`);
        // Re-publishing the same occurrence (a retried transaction) does not duplicate it.
        await mongoose.connection.transaction((session) =>
          notifyExtraHoursDecided(
            {
              request: {
                id: request._id.toString(),
                studentUserId: request.studentUserId,
                courses: request.courses,
                totalCost: request.totalCost,
              },
              decision: "approved",
              responseNote: "Retry",
              decidedAt: new Date(),
            },
            session,
          ),
        );
        expect(await events({ type: "finance.extra-hours-decided" })).toHaveLength(1);
      });

      it("rolls back a wallet payment when its notification fails, then notifies once", async () => {
        const studentUserId = account("advising-student").id;
        const request = (await ExtraHoursRequest.findOne({
          studentUserId,
          demoKey: "approved-deferred-choice",
        }).lean())!;
        const balance = (await WalletAccount.findOne({ userId: studentUserId }).lean())!.balance;
        const transactions = await WalletTransaction.countDocuments({ userId: studentUserId });
        failNextPublish();
        await expect(
          confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet"),
        ).rejects.toThrow("notification store unavailable");
        expect((await WalletAccount.findOne({ userId: studentUserId }).lean())!.balance).toBe(
          balance,
        );
        expect(await WalletTransaction.countDocuments({ userId: studentUserId })).toBe(
          transactions,
        );
        expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe(
          "awaiting-payment-choice",
        );
        expect(await events({ type: "finance.payment-succeeded" })).toHaveLength(0);

        const paid = await confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet");
        if (!("paymentTransactionId" in paid)) throw new Error("Wallet payment was not confirmed.");
        await expect(
          confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet"),
        ).rejects.toMatchObject({ status: 409 });
        const succeeded = await events({ type: "finance.payment-succeeded" });
        expect(succeeded).toHaveLength(1);
        expect(succeeded[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `finance:extra-hours:${request._id.toString()}:paid:${paid.paymentTransactionId}`,
          actionUrl: "/wallet",
        });
        expect(succeeded[0]!.body).toContain("EGP 1,000 from your wallet");
      });

      it("records a cancelled gateway attempt with one notification, atomically", async () => {
        const studentUserId = account("advising-student-12").id;
        const request = (await ExtraHoursRequest.findOne({
          studentUserId,
          demoKey: "gateway-gateway-choice",
        }).lean())!;
        const attempts = request.gatewayPaymentAttempts ?? 0;
        const checkout = async () => ({ id: "cs_test_notice_cancel", url: "https://stripe.test" });
        const created = await confirmPaidExtraHours(
          studentUserId,
          request._id.toString(),
          "gateway",
          new Date(),
          checkout,
        );
        if (!("checkoutSessionId" in created))
          throw new Error("Stripe Checkout session was not created.");
        failNextPublish();
        await expect(
          expireStripeSession(request._id.toString(), studentUserId, created.checkoutSessionId),
        ).rejects.toThrow("notification store unavailable");
        expect(
          (await ExtraHoursRequest.findById(request._id).lean())?.gatewayPaymentAttempts ?? 0,
        ).toBe(attempts + 1);
        await expect(
          expireStripeSession(request._id.toString(), studentUserId, created.checkoutSessionId),
        ).resolves.toMatchObject({});
        const failed = await events({ type: "finance.payment-failed" });
        expect(failed).toHaveLength(1);
        expect(failed[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `finance:extra-hours:${request._id.toString()}:payment-cancelled:${attempts + 1}`,
          title: "Gateway payment cancelled",
        });
      });

      it("notifies the paying student once when the gateway webhook confirms payment", async () => {
        const studentUserId = account("advising-student").id;
        const request = (await ExtraHoursRequest.findOne({
          studentUserId,
          demoKey: "approved-stripe-retry",
        }).lean())!;
        expect(request.status).toBe("awaiting-payment-choice");
        const requestId = request._id.toString();
        const sessionId = "cs_test_notice_paid";
        const created = await confirmPaidExtraHours(
          studentUserId,
          requestId,
          "gateway",
          new Date(),
          async () => ({ id: sessionId, url: "https://checkout.stripe.test/student-notice-paid" }),
        );
        if (!("checkoutSessionId" in created))
          throw new Error("Stripe Checkout session was not created.");

        const paymentIntent = "pi_test_notice_paid";
        const completed = {
          id: "evt_notice_checkout_completed",
          type: "checkout.session.completed",
          data: {
            object: {
              id: sessionId,
              client_reference_id: requestId,
              amount_total: Math.round(request.totalCost * 100),
              currency: "egp",
              payment_status: "paid",
              payment_intent: paymentIntent,
              metadata: { requestId, studentUserId },
            },
          },
        };
        await expect(deliverStripeCheckoutEvent(completed)).resolves.toEqual({ received: true });

        const stored = await ExtraHoursRequest.findById(request._id).lean();
        expect(stored).toMatchObject({
          status: "paid",
          paymentMethod: "gateway",
          gatewayPaymentReference: paymentIntent,
        });
        const succeeded = await events({
          type: "finance.payment-succeeded",
          recipientUserId: studentUserId,
          eventId: `finance:extra-hours:${requestId}:paid:${paymentIntent}`,
        });
        expect(succeeded).toHaveLength(1);
        expect(succeeded[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `finance:extra-hours:${requestId}:paid:${paymentIntent}`,
          actionUrl: "/wallet",
          source: { area: "finance", entityId: requestId },
        });
        expect(succeeded[0]!.body).toContain("through the payment gateway");
        expect(succeeded[0]!.body).toContain(`Reference: ${paymentIntent}`);
        expect(succeeded[0]!.body).toContain(`EGP ${request.totalCost.toLocaleString("en-US")}`);

        // Stripe redelivers the same event: the request is already paid, so nothing is sent.
        await expect(deliverStripeCheckoutEvent(completed)).resolves.toEqual({ received: true });
        expect(
          await events({
            type: "finance.payment-succeeded",
            recipientUserId: studentUserId,
            eventId: `finance:extra-hours:${requestId}:paid:${paymentIntent}`,
          }),
        ).toHaveLength(1);
      });

      it("rolls back a deferral when its notification fails, then notifies once", async () => {
        const studentUserId = account("advising-student-12").id;
        const request = (await ExtraHoursRequest.findOne({
          studentUserId,
          demoKey: "gateway-gateway-choice",
        }).lean())!;
        const charges = await DeferredCharge.countDocuments({ studentUserId });
        failNextPublish();
        await expect(
          confirmDeferredExtraHours(studentUserId, request._id.toString()),
        ).rejects.toThrow("notification store unavailable");
        expect(await DeferredCharge.countDocuments({ studentUserId })).toBe(charges);
        expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe(
          "awaiting-payment-choice",
        );
        await confirmDeferredExtraHours(studentUserId, request._id.toString());
        await expect(
          confirmDeferredExtraHours(studentUserId, request._id.toString()),
        ).rejects.toMatchObject({ status: 409 });
        const deferred = await events({ type: "finance.deferred-charge-created" });
        expect(deferred).toHaveLength(1);
        expect(deferred[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `finance:extra-hours:${request._id.toString()}:deferred`,
          actionUrl: "/wallet",
        });
        expect(deferred[0]!.body).toContain(
          new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(
            demoInstallmentDates().next,
          ),
        );
      });
    });

    describe("graduation-plan and exit-exam decisions", () => {
      it("sends nothing to the student when a plan is rejected", async () => {
        const studentUserId = account("advising-student-8").id;
        const plan = await GraduationPlan.create({
          studentUserId,
          advisorUserId: account("advisor-3").id,
          status: "submitted",
          terms: [
            {
              season: "spring",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 401"],
              totalCreditHours: 4,
              maxCreditHours: 21,
            },
          ],
          totalCreditHours: 4,
          submittedAt: new Date(),
          seedTag: demoSeedTag,
        });
        await graduationPlanService.decidePlan(account("coordinator").id, plan.id, {
          decision: "rejected",
          responseNote: "Add the remaining electives.",
        });
        expect((await GraduationPlan.findById(plan.id).lean())?.status).toBe("rejected");
        expect(await events({ type: "graduation.plan-accepted" })).toHaveLength(0);
        expect(await events({ recipientUserId: studentUserId })).toHaveLength(0);
      });

      it("accepts a submitted plan atomically and notifies only its student once", async () => {
        const studentUserId = account("advising-student-9").id;
        const plan = (await GraduationPlan.findOne({
          studentUserId,
          seedTag: demoSeedTag,
        }).lean())!;
        expect(plan.status).toBe("submitted");
        await expect(
          graduationPlanService.decidePlan(account("advisor").id, plan._id.toString(), {
            decision: "accepted",
            responseNote: "Accepted.",
          }),
        ).rejects.toThrow("Only coordinators");
        failNextPublish();
        await expect(
          graduationPlanService.decidePlan(account("coordinator").id, plan._id.toString(), {
            decision: "accepted",
            responseNote: "Accepted.",
          }),
        ).rejects.toThrow("notification store unavailable");
        expect((await GraduationPlan.findById(plan._id).lean())?.status).toBe("submitted");

        const results = await Promise.allSettled(
          [1, 2].map(() =>
            graduationPlanService.decidePlan(account("coordinator").id, plan._id.toString(), {
              decision: "accepted",
              responseNote: "Fits within one year.",
            }),
          ),
        );
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const accepted = await events({ type: "graduation.plan-accepted" });
        expect(accepted).toHaveLength(1);
        expect(accepted[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `graduation:plan:${plan._id.toString()}:accepted`,
          actionUrl: "/my-graduation-plan",
        });
        expect(accepted[0]!.body).toContain("Fits within one year.");
      });

      it("decides an exit-exam request atomically and notifies only its student once", async () => {
        // Hana's pending CSEN 603 request is seeded by the demo.
        const studentUserId = account("advising-student-8").id;
        const request = (await ExitExamRequest.findOne({
          studentUserId,
          status: "pending",
        }).lean())!;
        expect(request).not.toBeNull();
        failNextPublish();
        await expect(
          graduationPlanService.decideExitExam(
            account("coordinator").id,
            studentUserId,
            request._id.toString(),
            { decision: "approved", responseNote: "Approved." },
          ),
        ).rejects.toThrow("notification store unavailable");
        expect((await ExitExamRequest.findById(request._id).lean())?.status).toBe("pending");
        await graduationPlanService.decideExitExam(
          account("coordinator").id,
          studentUserId,
          request._id.toString(),
          { decision: "approved", responseNote: "CSEN 603 is not offered in time." },
        );
        await expect(
          graduationPlanService.decideExitExam(
            account("coordinator").id,
            studentUserId,
            request._id.toString(),
            { decision: "rejected", responseNote: "Second decision." },
          ),
        ).rejects.toThrow("already been decided");
        const decided = await events({ type: "graduation.exit-exam-decided" });
        expect(decided).toHaveLength(1);
        expect(decided[0]).toMatchObject({
          recipientUserId: studentUserId,
          eventId: `graduation:exit-exam:${request._id.toString()}:decided`,
          title: "Exit-exam request approved",
          actionUrl: "/my-graduation-plan",
        });
        expect(decided[0]!.body).toContain("CSEN 603 is not offered in time.");
      });
    });

    it("sent every live event only to students of the matching type", async () => {
      const normalIds = new Set(
        [...accounts.values()].filter((a) => a.role === "normal-student").map((a) => a.id),
      );
      const advisingIds = new Set(
        [...accounts.values()].filter((a) => a.role === "advising-student").map((a) => a.id),
      );
      const all = await events();
      expect(all.length).toBeGreaterThan(0);
      for (const event of all) {
        if (event.type.startsWith("requests.swap-"))
          expect(normalIds.has(event.recipientUserId)).toBe(true);
        else expect(advisingIds.has(event.recipientUserId)).toBe(true);
      }
      // Staff never receive student events.
      for (const key of ["advisor", "advisor-2", "advisor-3", "coordinator", "administrator"])
        expect(await eventsFor(key)).toHaveLength(0);
      // Students without an own request received no live event.
      for (const key of ["advising-student-2", "advising-student-3", "advising-student-7"])
        expect(await eventsFor(key)).toHaveLength(0);
    });
  },
);
