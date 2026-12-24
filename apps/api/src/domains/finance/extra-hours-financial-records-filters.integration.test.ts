import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStudentDetails } from "../accounts/service.js";
import { createStudentFixture } from "../accounts/test-support.js";
import { searchExtraHoursFinancialRecords } from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra-hours financial record filter persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it100_test_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        ExtraHoursRequest.init(),
        DeferredCharge.init(),
        UniversityInstallment.init(),
        WalletTransaction.init(),
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it100_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function snapshot() {
      const [requests, charges, installments, wallet] = await Promise.all([
        ExtraHoursRequest.find().sort({ _id: 1 }).lean(),
        DeferredCharge.find().sort({ _id: 1 }).lean(),
        UniversityInstallment.find().lean(),
        WalletTransaction.find().lean(),
      ]);
      return { requests, charges, installments, wallet };
    }

    it("filters by recorded date, settlement option and status without mutation", async () => {
      const studentId = await createStudentFixture({ name: "Student" });
      const otherId = await createStudentFixture({ name: "Other" });
      const student = await getStudentDetails(studentId);
      expect(student?.studentId).toBeTruthy();

      const paymentId = new mongoose.Types.ObjectId();
      const [paid, deferredOutstanding, deferredCancelled] = await ExtraHoursRequest.create([
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [course("CSEN 401", 3, 800, 2400)],
          totalCost: 2400,
          approvedAt: new Date("2026-11-01T10:00:00.000Z"),
          activatedAt: new Date("2026-11-02T10:00:00.000Z"),
          paymentTransactionId: paymentId,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("MATH 301", 4, 1000, 4000)],
          totalCost: 4000,
          approvedAt: new Date("2026-11-03T10:00:00.000Z"),
          activatedAt: new Date("2026-11-04T10:00:00.000Z"),
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("CSEN 502", 6, 100, 600)],
          totalCost: 600,
          approvedAt: new Date("2026-10-01T10:00:00.000Z"),
          activatedAt: new Date("2026-10-02T10:00:00.000Z"),
        },
      ]);

      await WalletTransaction.create([
        {
          _id: paymentId,
          userId: studentId,
          type: "payment-debit",
          amount: 2400,
          occurredAt: new Date("2026-11-02T08:00:00.000Z"),
          related: {
            type: "request",
            id: paid!._id.toString(),
            label: "Wallet payment for approved extra hours",
          },
          resultingBalance: 100,
        },
        {
          userId: otherId,
          type: "refund-credit",
          amount: 50,
          occurredAt: new Date("2026-11-02T08:00:00.000Z"),
          related: { type: "payment", id: "unrelated", label: "Unrelated refund" },
          resultingBalance: 50,
        },
      ]);

      const [outstandingCharge, cancelledCharge] = await DeferredCharge.create([
        {
          studentUserId: studentId,
          requestId: deferredOutstanding!._id,
          installmentId: new mongoose.Types.ObjectId(),
          amount: 4000,
          status: "outstanding",
          confirmedAt: new Date("2026-11-04T08:00:00.000Z"),
        },
        {
          studentUserId: studentId,
          requestId: deferredCancelled!._id,
          installmentId: new mongoose.Types.ObjectId(),
          amount: 600,
          status: "cancelled",
          confirmedAt: new Date("2026-10-02T08:00:00.000Z"),
        },
      ]);
      await ExtraHoursRequest.updateOne(
        { _id: deferredOutstanding!._id },
        { $set: { deferredChargeId: outstandingCharge!._id } },
      );
      await ExtraHoursRequest.updateOne(
        { _id: deferredCancelled!._id },
        { $set: { deferredChargeId: cancelledCharge!._id } },
      );

      const before = await snapshot();

      expect(
        (
          await searchExtraHoursFinancialRecords({
            settlementOption: "pay-now",
          })
        ).map((record) => record.requestId),
      ).toEqual([paid!._id.toString()]);

      expect(
        (
          await searchExtraHoursFinancialRecords({
            status: "outstanding",
          })
        ).map((record) => record.requestId),
      ).toEqual([deferredOutstanding!._id.toString()]);

      expect(
        (
          await searchExtraHoursFinancialRecords({
            status: "cancelled",
          })
        ).map((record) => record.requestId),
      ).toEqual([deferredCancelled!._id.toString()]);

      expect(
        (
          await searchExtraHoursFinancialRecords({
            dateFrom: "2026-11-02",
            dateTo: "2026-11-02",
          })
        ).map((record) => record.requestId),
      ).toEqual([paid!._id.toString()]);

      expect(
        (
          await searchExtraHoursFinancialRecords({
            dateFrom: "2026-11-01",
            dateTo: "2026-11-07",
            settlementOption: "next-installment",
            status: "outstanding",
          })
        ).map((record) => record.requestId),
      ).toEqual([deferredOutstanding!._id.toString()]);

      expect(
        await searchExtraHoursFinancialRecords({
          studentId: student!.studentId!,
          settlementOption: "pay-now",
          status: "settled",
        }),
      ).toEqual([
        expect.objectContaining({
          requestId: paid!._id.toString(),
          settlementOption: "pay-now",
          settlementStatus: "settled",
        }),
      ]);

      expect(
        await searchExtraHoursFinancialRecords({
          settlementOption: "pay-now",
          status: "outstanding",
        }),
      ).toEqual([]);

      expect(await snapshot()).toEqual(before);
    });
  },
);

function course(courseCode: string, creditHours: number, pricePerHour: number, subtotal: number) {
  return {
    courseCode,
    courseName: courseCode,
    creditHours,
    pricePerHour,
    subtotal,
  };
}
