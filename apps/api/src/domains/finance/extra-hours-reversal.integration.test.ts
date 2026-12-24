import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getActivatedExtraCreditHours } from "./credit-hour-summary.js";
import { getOwnExtraHoursHistory, getOwnWallet, reverseExtraHoursRequest } from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra-hours cancellation and financial reversal",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it102_test_${randomUUID().replaceAll("-", "")}`;
    const now = new Date("2026-11-16T10:00:00.000Z");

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
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it102_test_[a-f\d]{32}$/.test(databaseName)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function createPaidRequest(
      studentUserId: string,
      method: "wallet" | "gateway" = "wallet",
    ) {
      const request = await ExtraHoursRequest.create({
        studentUserId,
        academicTermId: "winter-2026",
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
        approvedAt: new Date("2026-11-10T10:00:00.000Z"),
        activatedAt: new Date("2026-11-11T10:00:00.000Z"),
        activatedCreditHours: 3,
        activeCourseCodes: ["CSEN 501"],
        paymentMethod: method,
        ...(method === "gateway" ? { gatewayPaymentReference: `gateway-${studentUserId}` } : {}),
      });
      if (method === "gateway") return request;
      await WalletAccount.create({ userId: studentUserId, balance: 0 });
      const payment = new WalletTransaction({
        userId: studentUserId,
        type: "payment-debit",
        amount: 600,
        occurredAt: new Date("2026-11-11T10:00:00.000Z"),
        related: { type: "request", id: request._id.toString(), label: "Wallet payment" },
        resultingBalance: 0,
      });
      await payment.save();
      request.paymentTransactionId = payment._id;
      await request.save();
      return request;
    }

    it("credits one wallet refund, revokes hours, preserves history and rejects a second refund", async () => {
      const studentUserId = "student-paid";
      const request = await createPaidRequest(studentUserId);

      const result = await reverseExtraHoursRequest("coordinator-1", request._id.toString(), now);
      expect(result).toMatchObject({
        status: "cancelled",
        type: "refund",
        amount: 600,
        resultingBalance: 600,
      });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 600,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "refund-credit" }),
      ).toBe(1);
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "cancelled",
        cancelledAt: now,
        cancelledByUserId: "coordinator-1",
        reversalType: "refund",
        activatedCreditHours: 0,
        activeCourseCodes: [],
      });
      expect(await getActivatedExtraCreditHours(studentUserId, "winter-2026")).toBe(0);
      await expect(
        reverseExtraHoursRequest("administrator-1", request._id.toString(), now),
      ).rejects.toMatchObject({ status: 409 });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 600,
      });
      expect((await getOwnWallet(studentUserId)).transactions.map(({ type }) => type)).toContain(
        "refund-credit",
      );
      expect(
        await Notification.countDocuments({
          recipientUserId: studentUserId,
          type: "finance.refund-issued",
        }),
      ).toBe(1);
      expect(await getOwnExtraHoursHistory(studentUserId)).toMatchObject([
        { id: request._id.toString(), status: "cancelled", settlementStatus: "cancelled" },
      ]);
    });

    it("credits a gateway-paid amount to the wallet", async () => {
      const studentUserId = "student-gateway";
      const request = await createPaidRequest(studentUserId, "gateway");
      const result = await reverseExtraHoursRequest("coordinator-1", request._id.toString(), now);
      expect(result).toMatchObject({ type: "refund", amount: 600, resultingBalance: 600 });
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 600,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "refund-credit" }),
      ).toBe(1);
    });

    it("allows only one refund when two staff actions race", async () => {
      const studentUserId = "student-race";
      const request = await createPaidRequest(studentUserId);
      const outcomes = await Promise.allSettled([
        reverseExtraHoursRequest("coordinator-1", request._id.toString(), now),
        reverseExtraHoursRequest("administrator-1", request._id.toString(), now),
      ]);
      expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1);
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 600,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "refund-credit" }),
      ).toBe(1);
    });

    it("cancels only an outstanding deferred charge without a wallet credit", async () => {
      const studentUserId = "student-deferred";
      const installment = await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-12-15T00:00:00.000Z"),
      });
      const request = await ExtraHoursRequest.create({
        studentUserId,
        academicTermId: "winter-2026",
        status: "deferred",
        courses: [
          {
            courseCode: "MATH 501",
            courseName: "Analysis",
            creditHours: 2,
            pricePerHour: 300,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: new Date("2026-11-10T10:00:00.000Z"),
        activatedAt: new Date("2026-11-11T10:00:00.000Z"),
        activatedCreditHours: 2,
        activeCourseCodes: ["MATH 501"],
      });
      const charge = new DeferredCharge({
        studentUserId,
        requestId: request._id,
        installmentId: installment._id,
        amount: 600,
        status: "outstanding",
        confirmedAt: new Date("2026-11-11T10:00:00.000Z"),
      });
      await charge.save();
      request.deferredChargeId = charge._id;
      await request.save();

      const result = await reverseExtraHoursRequest("administrator-1", request._id.toString(), now);
      expect(result).toMatchObject({
        status: "cancelled",
        type: "deferred-charge-cancellation",
        amount: 600,
        reversalTransactionId: null,
        resultingBalance: null,
      });
      expect(await DeferredCharge.findById(charge._id).lean()).toMatchObject({
        status: "cancelled",
        amount: 600,
      });
      expect(await WalletAccount.exists({ userId: studentUserId })).toBeNull();
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "refund-credit" }),
      ).toBe(0);
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "cancelled",
        activatedCreditHours: 0,
        activeCourseCodes: [],
      });
      expect(await getActivatedExtraCreditHours(studentUserId, "winter-2026")).toBe(0);
      expect(
        await Notification.countDocuments({
          recipientUserId: studentUserId,
          type: "finance.deferred-charge-cancelled",
        }),
      ).toBe(1);
    });

    it("does not cancel a deferred amount that was already settled", async () => {
      const studentUserId = "student-settled";
      const installment = await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-12-15T00:00:00.000Z"),
      });
      const request = await ExtraHoursRequest.create({
        studentUserId,
        academicTermId: "winter-2026",
        status: "deferred",
        courses: [
          {
            courseCode: "MATH 502",
            courseName: "Algebra",
            creditHours: 2,
            pricePerHour: 300,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: now,
        activatedAt: now,
      });
      const charge = new DeferredCharge({
        studentUserId,
        requestId: request._id,
        installmentId: installment._id,
        amount: 600,
        status: "settled",
        confirmedAt: now,
      });
      await charge.save();
      request.deferredChargeId = charge._id;
      await request.save();
      await expect(
        reverseExtraHoursRequest("coordinator-1", request._id.toString(), now),
      ).rejects.toMatchObject({ status: 409 });
      expect(await DeferredCharge.findById(charge._id).lean()).toMatchObject({
        status: "settled",
      });
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "deferred",
      });
    });

    it("rolls back the refund and cancellation when notification publishing fails", async () => {
      const studentUserId = "student-rollback";
      const request = await createPaidRequest(studentUserId);
      const publish = vi
        .spyOn(notifications, "publish")
        .mockRejectedValueOnce(new Error("notification unavailable"));
      await expect(
        reverseExtraHoursRequest("coordinator-1", request._id.toString(), now),
      ).rejects.toThrow("notification unavailable");
      publish.mockRestore();
      expect(await WalletAccount.findOne({ userId: studentUserId }).lean()).toMatchObject({
        balance: 0,
      });
      expect(
        await WalletTransaction.countDocuments({ userId: studentUserId, type: "refund-credit" }),
      ).toBe(0);
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "paid",
        activatedCreditHours: 3,
      });
    });

    it("rolls back deferred charge cancellation when notification publishing fails", async () => {
      const studentUserId = "student-deferred-rollback";
      const installment = await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-12-15T00:00:00.000Z"),
      });
      const request = await ExtraHoursRequest.create({
        studentUserId,
        academicTermId: "winter-2026",
        status: "deferred",
        courses: [
          {
            courseCode: "MATH 503",
            courseName: "Geometry",
            creditHours: 2,
            pricePerHour: 300,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: now,
        activatedAt: now,
        activatedCreditHours: 2,
        activeCourseCodes: ["MATH 503"],
      });
      const charge = new DeferredCharge({
        studentUserId,
        requestId: request._id,
        installmentId: installment._id,
        amount: 600,
        status: "outstanding",
        confirmedAt: now,
      });
      await charge.save();
      request.deferredChargeId = charge._id;
      await request.save();
      const publish = vi
        .spyOn(notifications, "publish")
        .mockRejectedValueOnce(new Error("notification unavailable"));
      await expect(
        reverseExtraHoursRequest("coordinator-1", request._id.toString(), now),
      ).rejects.toThrow("notification unavailable");
      publish.mockRestore();
      expect(await DeferredCharge.findById(charge._id).lean()).toMatchObject({
        status: "outstanding",
      });
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: "deferred",
        activatedCreditHours: 2,
        activeCourseCodes: ["MATH 503"],
      });
    });
  },
);
