import { createHmac, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cancelStripeCheckout,
  confirmDeferredExtraHours,
  confirmPaidExtraHours,
  getApprovedExtraHours,
  getOwnExtraHoursHistory,
  getOwnWallet,
  handleStripeCheckoutWebhook,
  reverseExtraHoursRequest,
  syncStripeCheckouts,
} from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Wallet and gateway payment transactions",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it90_test_${randomUUID().replaceAll("-", "")}`;
    const now = new Date("2026-11-07T10:00:00.000Z");

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        ExtraHoursRequest.init(),
        WalletAccount.init(),
        WalletTransaction.init(),
        DeferredCharge.init(),
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it90_test_[a-f\d]{32}$/.test(databaseName)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function createApproved(studentUserId: string, totalCost = 600) {
      return ExtraHoursRequest.create({
        studentUserId,
        academicTermId: "winter-2026",
        status: "awaiting-payment-choice",
        courses: [
          {
            courseCode: "CSEN 502",
            courseName: "Theory of Computation",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
        ],
        totalCost,
        approvedAt: new Date("2026-11-06T10:00:00.000Z"),
      });
    }

    async function seedWallet(studentUserId: string, balance: number) {
      await WalletAccount.create({ userId: studentUserId, balance });
      await WalletTransaction.create({
        userId: studentUserId,
        type: "refund-credit",
        amount: balance,
        occurredAt: new Date("2026-11-01T10:00:00.000Z"),
        related: { type: "payment", id: `credit-${studentUserId}`, label: "Fixture wallet credit" },
        resultingBalance: balance,
      });
    }

    it("debits once, activates approved courses and leaves installment records untouched", async () => {
      const studentUserId = "student-paid";
      await seedWallet(studentUserId, 1500);
      const request = await createApproved(studentUserId);

      const result = await confirmPaidExtraHours(
        studentUserId,
        request._id.toString(),
        "wallet",
        now,
      );

      expect(result).toMatchObject({
        requestId: request._id.toString(),
        amount: 600,
        paidAt: now.toISOString(),
        resultingBalance: 900,
        activatedCourses: ["CSEN 502"],
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 900,
      });
      const debits = await WalletTransaction.find({
        userId: studentUserId,
        type: "payment-debit",
      }).lean();
      expect(debits).toHaveLength(1);
      expect(debits[0]).toMatchObject({
        amount: 600,
        occurredAt: now,
        resultingBalance: 900,
        related: { type: "request", id: request._id.toString() },
      });
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "paid",
        activatedAt: now,
        activatedCreditHours: 6,
        activeCourseCodes: ["CSEN 502"],
        paymentTransactionId: new mongoose.Types.ObjectId(
          "paymentMethod" in result ? result.paymentTransactionId! : "",
        ),
      });
      expect(await DeferredCharge.countDocuments({ requestId: request._id })).toBe(0);
      await expect(
        confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", now),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        confirmDeferredExtraHours(studentUserId, request._id.toString(), now),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "payment-debit" }),
      ).toBe(1);
      expect(await getOwnWallet(studentUserId)).toMatchObject({ balance: 900 });
    });

    it("keeps the request and wallet unchanged when funds are insufficient", async () => {
      const studentUserId = "student-insufficient";
      await seedWallet(studentUserId, 599);
      const request = await createApproved(studentUserId, 600);

      await expect(
        confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", now),
      ).rejects.toMatchObject({
        status: 409,
        message: "Your wallet balance is not enough to pay this request.",
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 599,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "payment-debit" }),
      ).toBe(0);
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "awaiting-payment-choice",
        activatedAt: null,
        activeCourseCodes: [],
      });
    });

    it("creates Stripe Checkout and activates only after a signed paid event", async () => {
      const studentUserId = "student-gateway-gateway";
      const request = await createApproved(studentUserId);
      const createCheckout = vi.fn(async () => ({
        id: "cs_test_507f1f77bcf86cd799439011",
        url: "https://checkout.stripe.com/c/pay/cs_test_507f1f77bcf86cd799439011",
      }));

      const result = await confirmPaidExtraHours(
        studentUserId,
        request._id.toString(),
        "gateway",
        now,
        createCheckout,
      );

      expect(createCheckout).toHaveBeenCalledWith({
        requestId: request._id.toString(),
        studentUserId,
        amount: 600,
        attempt: 1,
      });
      expect(result).toMatchObject({
        requestId: request._id.toString(),
        checkoutSessionId: "cs_test_507f1f77bcf86cd799439011",
        checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_507f1f77bcf86cd799439011",
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toBeNull();
      expect(await WalletTransaction.countDocuments({ userId: studentUserId })).toBe(0);
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "awaiting-payment-choice",
        gatewayCheckoutSessionId: "cs_test_507f1f77bcf86cd799439011",
        gatewayPaymentAttempts: 1,
        activatedAt: null,
        activeCourseCodes: [],
      });
      const oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
      process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
      const event = {
        id: "evt_test_checkout_paid",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_507f1f77bcf86cd799439011",
            client_reference_id: request._id.toString(),
            amount_total: 60000,
            currency: "egp",
            payment_status: "paid",
            payment_intent: "pi_test_123",
            metadata: { requestId: request._id.toString(), studentUserId },
          },
        },
      };
      const payload = Buffer.from(JSON.stringify(event));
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
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "paid",
        paymentMethod: "gateway",
        gatewayPaymentReference: "pi_test_123",
        activatedAt: expect.any(Date),
        activeCourseCodes: ["CSEN 502"],
      });
      expect(await WalletTransaction.countDocuments({ userId: studentUserId })).toBe(0);
    });

    it("reuses an open checkout and allows deferral only after the checkout is cancelled", async () => {
      const studentUserId = "student-open-checkout";
      await seedWallet(studentUserId, 1000);
      await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-12-15T00:00:00.000Z"),
      });
      const requestId = (await createApproved(studentUserId))._id.toString();
      const checkout = { id: "cs_test_open", url: "https://checkout.stripe.com/c/pay/test" };
      const createCheckout = vi.fn().mockResolvedValue(checkout);
      await confirmPaidExtraHours(studentUserId, requestId, "gateway", now, createCheckout);

      expect(await getApprovedExtraHours(studentUserId, now)).toEqual([
        expect.objectContaining({ id: requestId, gatewayCheckoutPending: true }),
      ]);
      for (const settle of [
        () => confirmPaidExtraHours(studentUserId, requestId, "wallet", now),
        () => confirmDeferredExtraHours(studentUserId, requestId, now),
      ]) {
        await expect(settle()).rejects.toMatchObject({
          status: 409,
          message: expect.stringContaining("open Stripe checkout"),
        });
      }
      expect(await DeferredCharge.countDocuments({ requestId })).toBe(0);

      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
      const stripeSession = {
        ...checkout,
        amount_total: 60000,
        currency: "egp",
        payment_status: "unpaid",
        metadata: { requestId, studentUserId },
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) =>
          Response.json({ ...stripeSession, status: init?.method === "POST" ? "expired" : "open" }),
        ),
      );
      try {
        await expect(
          confirmPaidExtraHours(studentUserId, requestId, "gateway", now, createCheckout),
        ).resolves.toMatchObject({ checkoutSessionId: checkout.id, checkoutUrl: checkout.url });
        await expect(cancelStripeCheckout(studentUserId, requestId)).resolves.toMatchObject({
          checkoutStatus: "cancelled",
          cancelled: true,
        });
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
      expect(createCheckout).toHaveBeenCalledTimes(1);

      await expect(confirmDeferredExtraHours(studentUserId, requestId, now)).resolves.toMatchObject(
        {
          amount: 600,
          activatedCourses: ["CSEN 502"],
        },
      );
      expect(await DeferredCharge.countDocuments({ requestId, status: "outstanding" })).toBe(1);
      expect(await getOwnWallet(studentUserId)).toMatchObject({ balance: 1000 });
    });

    it.each(["sync", "continue", "cancel", "cancel-race"] as const)(
      "reconciles a paid session through %s before the webhook arrives",
      async (action) => {
        const studentUserId = `student-stripe-${action}`;
        const requestId = (await createApproved(studentUserId))._id.toString();
        const checkout = { id: `cs_test_${action}`, url: "https://checkout.stripe.com/test" };
        const createCheckout = vi.fn().mockResolvedValue(checkout);
        await confirmPaidExtraHours(studentUserId, requestId, "gateway", now, createCheckout);
        const paidSession = {
          ...checkout,
          status: "complete",
          payment_status: "paid",
          amount_total: 60000,
          currency: "egp",
          payment_intent: `pi_test_${action}`,
          metadata: { requestId, studentUserId },
        };
        let expiryAttempted = false;
        const stripe = vi.fn(async (_url: string, init?: RequestInit) => {
          if (action === "cancel-race" && !expiryAttempted && init?.method !== "POST")
            return Response.json({ ...paidSession, status: "open", payment_status: "unpaid" });
          if (init?.method === "POST") {
            expiryAttempted = true;
            return Response.json({}, { status: 400 });
          }
          return Response.json(paidSession);
        });
        vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
        vi.stubGlobal("fetch", stripe);
        try {
          if (action === "sync") {
            const result = await Promise.all([
              syncStripeCheckouts(studentUserId),
              syncStripeCheckouts(studentUserId),
            ]);
            expect(result.flat()).toContainEqual({ requestId, checkoutStatus: "paid" });
          } else if (action === "continue") {
            await expect(
              confirmPaidExtraHours(studentUserId, requestId, "gateway", now, createCheckout),
            ).resolves.toEqual({ requestId, checkoutStatus: "paid" });
          } else {
            await expect(cancelStripeCheckout(studentUserId, requestId)).resolves.toEqual({
              requestId,
              checkoutStatus: "paid",
              cancelled: false,
            });
          }
        } finally {
          vi.unstubAllGlobals();
          vi.unstubAllEnvs();
        }
        expect(expiryAttempted).toBe(action === "cancel-race");
        expect(createCheckout).toHaveBeenCalledTimes(1);
        expect(await ExtraHoursRequest.findById(requestId).lean()).toMatchObject({
          status: "paid",
          gatewayPaymentReference: paidSession.payment_intent,
          activeCourseCodes: ["CSEN 502"],
        });
        expect(await getApprovedExtraHours(studentUserId, now)).toEqual([]);
        expect(await WalletTransaction.countDocuments({ userId: studentUserId })).toBe(0);
      },
    );

    it("keeps both gateway outcomes after a retry, wallet payment and refund", async () => {
      const studentUserId = "student-gateway-cancelled";
      const request = await createApproved(studentUserId);
      const createCheckout = vi
        .fn()
        .mockResolvedValueOnce({
          id: "cs_test_cancelled",
          url: "https://checkout.stripe.com/cancel",
        })
        .mockResolvedValueOnce({ id: "cs_test_retry", url: "https://checkout.stripe.com/retry" });
      await confirmPaidExtraHours(
        studentUserId,
        request._id.toString(),
        "gateway",
        now,
        createCheckout,
      );
      const oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
      process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
      const event = {
        id: "evt_test_checkout_expired",
        type: "checkout.session.expired",
        data: {
          object: {
            id: "cs_test_cancelled",
            client_reference_id: request._id.toString(),
            amount_total: 60000,
            currency: "egp",
            payment_status: "unpaid",
            payment_intent: null,
            metadata: { requestId: request._id.toString(), studentUserId },
          },
        },
      };
      async function deliverStripeEvent(checkoutEvent: typeof event) {
        const payload = Buffer.from(JSON.stringify(checkoutEvent));
        const timestamp = Math.floor(Date.now() / 1000);
        const digest = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET!)
          .update(`${timestamp}.`)
          .update(payload)
          .digest("hex");
        return handleStripeCheckoutWebhook(payload, `t=${timestamp},v1=${digest}`);
      }
      try {
        await deliverStripeEvent(event);
        expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
          status: "awaiting-payment-choice",
          gatewayPaymentStatus: "cancelled",
          gatewayCheckoutSessionId: null,
          activatedAt: null,
        });
        const [cancelled] = await getOwnExtraHoursHistory(studentUserId);
        expect(cancelled?.requestHistory.status).toBe("cancelled");
        const retry = await confirmPaidExtraHours(
          studentUserId,
          request._id.toString(),
          "gateway",
          now,
          createCheckout,
        );
        expect(retry).toMatchObject({ checkoutSessionId: "cs_test_retry" });
        expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
          gatewayPaymentAttempts: 2,
          gatewayCheckoutSessionId: "cs_test_retry",
          gatewayPaymentStatus: null,
        });
        const [awaiting] = await getOwnExtraHoursHistory(studentUserId);
        expect(awaiting?.requestHistory.status).toBe("awaiting-payment-choice");
        expect(awaiting?.requestHistory.events).toEqual(cancelled?.requestHistory.events);
        await expect(deliverStripeEvent(event)).resolves.toEqual({ received: true });
        await deliverStripeEvent({
          ...event,
          id: "evt_test_checkout_failed",
          type: "checkout.session.async_payment_failed",
          data: { object: { ...event.data.object, id: "cs_test_retry" } },
        });
        const [failed] = await getOwnExtraHoursHistory(studentUserId);
        expect(failed?.requestHistory.status).toBe("failed");
      } finally {
        if (oldSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
        else process.env.STRIPE_WEBHOOK_SECRET = oldSecret;
      }
      await seedWallet(studentUserId, 1000);
      const paidAt = new Date();
      await confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", paidAt);
      const [paid] = await getOwnExtraHoursHistory(studentUserId);
      expect(paid?.requestHistory.status).toBe("paid");
      const refundedAt = new Date(paidAt.getTime() + 1000);
      await reverseExtraHoursRequest("coordinator-test", request._id.toString(), refundedAt);
      const [refunded] = await getOwnExtraHoursHistory(studentUserId);
      expect(refunded?.requestHistory).toEqual({
        status: "refunded",
        decision: {
          result: "approved",
          decidedAt: "2026-11-06T10:00:00.000Z",
          responseNote: null,
        },
        events: [
          { kind: "awaiting-payment-choice", occurredAt: "2026-11-06T10:00:00.000Z" },
          { kind: "gateway-payment-cancelled", occurredAt: expect.any(String) },
          { kind: "gateway-payment-failed", occurredAt: expect.any(String) },
          { kind: "paid", occurredAt: paidAt.toISOString() },
          { kind: "refunded", occurredAt: refundedAt.toISOString() },
        ],
      });
    });

    it("does not expose or debit a request belonging to a different student", async () => {
      await seedWallet("student-owner", 1000);
      await seedWallet("student-other", 1000);
      const request = await createApproved("student-owner");

      await expect(
        confirmPaidExtraHours("student-other", request._id.toString(), "wallet", now),
      ).rejects.toMatchObject({ status: 404 });
      expect(await WalletAccount.findOne({ userId: "student-other" }).lean()).toMatchObject({
        balance: 1000,
      });
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "awaiting-payment-choice",
      });
    });

    it("retains a legacy gateway failure with an unknown date when the student retries", async () => {
      const studentUserId = "student-legacy";
      const request = await createApproved(studentUserId);
      await ExtraHoursRequest.collection.updateOne(
        { _id: request._id },
        {
          $set: { gatewayPaymentStatus: "failed" },
          $unset: { gatewayPaymentHistory: "", gatewayPaymentAttempts: "" },
        },
      );
      const [before] = await getOwnExtraHoursHistory(studentUserId);
      expect(before?.requestHistory.status).toBe("failed");
      await confirmPaidExtraHours(studentUserId, request.id, "gateway", now, async () => ({
        id: "cs_test_legacy_retry",
        url: "https://checkout.stripe.com/retry",
      }));
      const [after] = await getOwnExtraHoursHistory(studentUserId);
      expect(after?.requestHistory.status).toBe("awaiting-payment-choice");
      expect(after?.requestHistory.events).toEqual([
        { kind: "awaiting-payment-choice", occurredAt: "2026-11-06T10:00:00.000Z" },
        { kind: "gateway-payment-failed", occurredAt: null },
      ]);
    });

    it("allows one confirmation when the same request is paid concurrently", async () => {
      const studentUserId = "student-race-same";
      await seedWallet(studentUserId, 1000);
      const request = await createApproved(studentUserId, 600);

      const outcomes = await Promise.allSettled([
        confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", now),
        confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", now),
      ]);

      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
      expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
        reason: { status: 409 },
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 400,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "payment-debit" }),
      ).toBe(1);
      expect(await ExtraHoursRequest.countDocuments({ _id: request._id, status: "paid" })).toBe(1);
    });

    it("serializes separate request payments against the same wallet balance", async () => {
      const studentUserId = "student-race-wallet";
      await seedWallet(studentUserId, 1000);
      const requests = await Promise.all([
        createApproved(studentUserId, 700),
        createApproved(studentUserId, 700),
      ]);

      const outcomes = await Promise.allSettled(
        requests.map((request) =>
          confirmPaidExtraHours(studentUserId, request._id.toString(), "wallet", now),
        ),
      );

      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
      expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
        reason: { status: 409 },
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 300,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "payment-debit" }),
      ).toBe(1);
      expect(await ExtraHoursRequest.countDocuments({ studentUserId, status: "paid" })).toBe(1);
      expect(
        await ExtraHoursRequest.countDocuments({
          studentUserId,
          status: "awaiting-payment-choice",
        }),
      ).toBe(1);
    });
  },
);
