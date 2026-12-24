import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStudentDetails } from "../accounts/service.js";
import { createStudentFixture } from "../accounts/test-support.js";
import { getExtraHoursFinancialRecordDetail, searchExtraHoursFinancialRecords } from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

function course(
  courseCode: string,
  creditHours: number,
  pricePerHour: number,
  subtotal: number,
  courseName = courseCode,
) {
  return { courseCode, courseName, creditHours, pricePerHour, subtotal };
}

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra-hours financial record detail persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it101_test_${randomUUID().replaceAll("-", "")}`;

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
            !/^chronos_it101_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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

    it("opens paid and deferred details from search results without mutation", async () => {
      const studentAId = await createStudentFixture({ name: "Student A" });
      const studentBId = await createStudentFixture({ name: "Student B" });
      const studentA = await getStudentDetails(studentAId);
      const studentB = await getStudentDetails(studentBId);
      expect(studentA?.studentId).toBeTruthy();
      expect(studentB?.studentId).toBeTruthy();

      const paymentId = new mongoose.Types.ObjectId();
      const unrelatedPaymentId = new mongoose.Types.ObjectId();
      const installment = await UniversityInstallment.create({
        studentUserId: studentAId,
        dueAt: new Date("2026-12-01T10:00:00.000Z"),
        status: "upcoming",
      });

      const [pending, paid, deferred, otherPaid] = await ExtraHoursRequest.create([
        {
          studentUserId: studentAId,
          academicTermId: "winter-2026",
          status: "pending",
          courses: [course("CSEN 401", 3, 800, 2400, "Networks")],
          totalCost: 2400,
        },
        {
          studentUserId: studentAId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [
            course("CSEN 401", 3, 800, 2400, "Networks"),
            course("MATH 201", 2, 500, 1000, "Calculus"),
          ],
          totalCost: 3400,
          approvedAt: new Date("2026-11-01T10:00:00.000Z"),
          decidedAt: new Date("2026-11-01T10:00:00.000Z"),
          responseNote: "Approved paid overload.",
          activatedAt: new Date("2026-11-02T10:00:00.000Z"),
          paymentTransactionId: paymentId,
        },
        {
          studentUserId: studentAId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("MATH 301", 4, 1000, 4000, "Analysis")],
          totalCost: 4000,
          approvedAt: new Date("2026-11-03T10:00:00.000Z"),
          decidedAt: new Date("2026-11-03T10:00:00.000Z"),
          responseNote: "Defer approved.",
          activatedAt: new Date("2026-11-04T10:00:00.000Z"),
        },
        {
          studentUserId: studentBId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [course("CSEN 502", 6, 100, 600)],
          totalCost: 600,
          approvedAt: new Date("2026-11-05T10:00:00.000Z"),
          activatedAt: new Date("2026-11-06T10:00:00.000Z"),
          paymentTransactionId: unrelatedPaymentId,
        },
      ]);

      await WalletTransaction.create([
        {
          _id: paymentId,
          userId: studentAId,
          type: "payment-debit",
          amount: 3400,
          occurredAt: new Date("2026-11-02T10:00:00.000Z"),
          related: {
            type: "request",
            id: paid!._id.toString(),
            label: "Wallet payment for approved extra hours",
          },
          resultingBalance: 100,
        },
        {
          _id: unrelatedPaymentId,
          userId: studentBId,
          type: "payment-debit",
          amount: 600,
          occurredAt: new Date("2026-11-06T10:00:00.000Z"),
          related: {
            type: "request",
            id: otherPaid!._id.toString(),
            label: "Wallet payment for approved extra hours",
          },
          resultingBalance: 50,
        },
        {
          userId: studentAId,
          type: "refund-credit",
          amount: 50,
          occurredAt: new Date("2026-11-07T10:00:00.000Z"),
          related: { type: "payment", id: "unrelated", label: "Unrelated refund" },
          resultingBalance: 150,
        },
      ]);

      const charge = await DeferredCharge.create({
        studentUserId: studentAId,
        requestId: deferred!._id,
        installmentId: installment._id,
        amount: 4000,
        status: "outstanding",
        confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
      });
      await ExtraHoursRequest.updateOne(
        { _id: deferred!._id },
        { $set: { deferredChargeId: charge._id } },
      );

      const searched = await searchExtraHoursFinancialRecords({
        studentId: studentA!.studentId!,
      });
      expect(searched.map((record) => record.requestId)).toEqual([
        deferred!._id.toString(),
        paid!._id.toString(),
      ]);

      const before = await snapshot();

      const paidDetail = await getExtraHoursFinancialRecordDetail(paid!._id.toString());
      expect(paidDetail).toMatchObject({
        requestId: paid!._id.toString(),
        student: {
          id: studentAId,
          fullName: "Student A",
          studentId: studentA!.studentId,
        },
        amount: 3400,
        status: "paid",
        settlementOption: "pay-now",
        settlementStatus: "settled",
        transactionReference: paymentId.toString(),
        deferredChargeReference: null,
        recordedAt: "2026-11-02T10:00:00.000Z",
        responseNote: "Approved paid overload.",
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
          {
            courseCode: "MATH 201",
            courseName: "Calculus",
            creditHours: 2,
            pricePerHour: 500,
            subtotal: 1000,
          },
        ],
        payment: {
          transactionReference: paymentId.toString(),
          amount: 3400,
          occurredAt: "2026-11-02T10:00:00.000Z",
          type: "payment-debit",
        },
        deferredCharge: null,
      });

      const deferredDetail = await getExtraHoursFinancialRecordDetail(deferred!._id.toString());
      expect(deferredDetail).toMatchObject({
        requestId: deferred!._id.toString(),
        amount: 4000,
        status: "deferred",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
        deferredChargeReference: charge._id.toString(),
        transactionReference: null,
        recordedAt: "2026-11-04T10:00:00.000Z",
        responseNote: "Defer approved.",
        courses: [
          {
            courseCode: "MATH 301",
            courseName: "Analysis",
            creditHours: 4,
            pricePerHour: 1000,
            subtotal: 4000,
          },
        ],
        payment: null,
        deferredCharge: {
          deferredChargeReference: charge._id.toString(),
          amount: 4000,
          status: "outstanding",
          confirmedAt: "2026-11-04T10:00:00.000Z",
          installmentId: installment._id.toString(),
          installmentDueAt: "2026-12-01T10:00:00.000Z",
        },
      });

      expect(await getExtraHoursFinancialRecordDetail(pending!._id.toString())).toBeNull();
      expect(await getExtraHoursFinancialRecordDetail(paymentId.toString())).toBeNull();
      expect(await getExtraHoursFinancialRecordDetail(charge._id.toString())).toBeNull();
      expect(await getExtraHoursFinancialRecordDetail(otherPaid!._id.toString())).toMatchObject({
        requestId: otherPaid!._id.toString(),
        student: { studentId: studentB!.studentId },
      });

      expect(await snapshot()).toEqual(before);
    });
  },
);
