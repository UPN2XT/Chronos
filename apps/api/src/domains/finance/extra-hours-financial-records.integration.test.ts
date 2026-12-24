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
  "Extra-hours financial record listing and search persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it99_test_${randomUUID().replaceAll("-", "")}`;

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
            !/^chronos_it99_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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

    it("lists paid, deferred and cancelled financial records and searches by all four identifiers without mutation", async () => {
      const studentAId = await createStudentFixture({ name: "Student A" });
      const studentBId = await createStudentFixture({ name: "Student B" });
      const studentA = await getStudentDetails(studentAId);
      const studentB = await getStudentDetails(studentBId);
      expect(studentA?.studentId).toBeTruthy();
      expect(studentB?.studentId).toBeTruthy();

      const paymentId = new mongoose.Types.ObjectId();
      const otherPaymentId = new mongoose.Types.ObjectId();
      const [pending, paid, deferred, otherPaid, cancelledDeferred] =
        await ExtraHoursRequest.create([
          {
            studentUserId: studentAId,
            academicTermId: "winter-2026",
            status: "pending",
            courses: [course("CSEN 401", 3, 800, 2400)],
            totalCost: 2400,
          },
          {
            studentUserId: studentAId,
            academicTermId: "winter-2026",
            status: "paid",
            courses: [course("CSEN 401", 3, 800, 2400)],
            totalCost: 2400,
            approvedAt: new Date("2026-11-01T10:00:00.000Z"),
            activatedAt: new Date("2026-11-02T10:00:00.000Z"),
            paymentTransactionId: paymentId,
          },
          {
            studentUserId: studentAId,
            academicTermId: "winter-2026",
            status: "deferred",
            courses: [course("MATH 301", 4, 1000, 4000)],
            totalCost: 4000,
            approvedAt: new Date("2026-11-03T10:00:00.000Z"),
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
            paymentTransactionId: otherPaymentId,
          },
          {
            studentUserId: studentAId,
            academicTermId: "winter-2026",
            status: "cancelled",
            reversalType: "deferred-charge-cancellation",
            courses: [course("MATH 302", 2, 500, 1000)],
            totalCost: 1000,
            approvedAt: new Date("2026-11-03T11:00:00.000Z"),
            activatedAt: new Date("2026-11-04T11:00:00.000Z"),
            cancelledAt: new Date("2026-11-05T11:00:00.000Z"),
          },
        ]);

      await WalletTransaction.create([
        {
          _id: paymentId,
          userId: studentAId,
          type: "payment-debit",
          amount: 2400,
          occurredAt: new Date("2026-11-02T10:00:00.000Z"),
          related: {
            type: "request",
            id: paid!._id.toString(),
            label: "Wallet payment for approved extra hours",
          },
          resultingBalance: 100,
        },
        {
          _id: otherPaymentId,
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
        installmentId: new mongoose.Types.ObjectId(),
        amount: 4000,
        status: "outstanding",
        confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
      });
      await ExtraHoursRequest.updateOne(
        { _id: deferred!._id },
        { $set: { deferredChargeId: charge._id } },
      );
      const cancelledCharge = await DeferredCharge.create({
        studentUserId: studentAId,
        requestId: cancelledDeferred!._id,
        installmentId: new mongoose.Types.ObjectId(),
        amount: 1000,
        status: "cancelled",
        confirmedAt: new Date("2026-11-04T11:00:00.000Z"),
      });
      await ExtraHoursRequest.updateOne(
        { _id: cancelledDeferred!._id },
        { $set: { deferredChargeId: cancelledCharge._id } },
      );

      const before = await snapshot();

      const allRecords = await searchExtraHoursFinancialRecords({});
      expect(allRecords).toHaveLength(4);
      expect(allRecords.map((record) => record.requestId).sort()).toEqual(
        [
          paid!._id.toString(),
          deferred!._id.toString(),
          otherPaid!._id.toString(),
          cancelledDeferred!._id.toString(),
        ].sort(),
      );
      expect(allRecords).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            requestId: paid!._id.toString(),
            student: expect.objectContaining({ fullName: "Student A" }),
            amount: 2400,
            settlementOption: "pay-now",
            transactionReference: paymentId.toString(),
            recordedAt: expect.any(String),
            status: "paid",
          }),
          expect.objectContaining({
            requestId: deferred!._id.toString(),
            student: expect.objectContaining({ fullName: "Student A" }),
            amount: 4000,
            settlementOption: "next-installment",
            deferredChargeReference: expect.any(String),
            recordedAt: expect.any(String),
            status: "deferred",
          }),
          expect.objectContaining({
            requestId: cancelledDeferred!._id.toString(),
            student: expect.objectContaining({ fullName: "Student A" }),
            amount: 1000,
            settlementOption: "next-installment",
            settlementStatus: "cancelled",
            deferredChargeReference: cancelledCharge._id.toString(),
            recordedAt: expect.any(String),
            status: "cancelled",
          }),
        ]),
      );

      const byStudent = await searchExtraHoursFinancialRecords({
        studentId: studentA!.studentId!,
      });
      expect(byStudent).toHaveLength(3);
      expect(byStudent.map((record) => record.requestId).sort()).toEqual(
        [deferred!._id.toString(), paid!._id.toString(), cancelledDeferred!._id.toString()].sort(),
      );
      expect(byStudent.every((record) => record.student.studentId === studentA!.studentId)).toBe(
        true,
      );
      expect(byStudent.find((record) => record.status === "paid")).toMatchObject({
        transactionReference: paymentId.toString(),
        deferredChargeReference: null,
        settlementOption: "pay-now",
        settlementStatus: "settled",
        amount: 2400,
      });
      expect(byStudent.find((record) => record.status === "deferred")).toMatchObject({
        deferredChargeReference: charge._id.toString(),
        transactionReference: null,
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
        amount: 4000,
      });

      expect(await searchExtraHoursFinancialRecords({ requestId: paid!._id.toString() })).toEqual([
        expect.objectContaining({
          requestId: paid!._id.toString(),
          transactionReference: paymentId.toString(),
        }),
      ]);
      expect(
        await searchExtraHoursFinancialRecords({ requestId: pending!._id.toString() }),
      ).toEqual([]);
      expect(
        await searchExtraHoursFinancialRecords({
          transactionReference: paymentId.toString(),
        }),
      ).toEqual([
        expect.objectContaining({
          requestId: paid!._id.toString(),
          student: expect.objectContaining({ studentId: studentA!.studentId }),
        }),
      ]);
      expect(
        await searchExtraHoursFinancialRecords({
          deferredChargeReference: charge._id.toString(),
        }),
      ).toEqual([
        expect.objectContaining({
          requestId: deferred!._id.toString(),
          deferredChargeReference: charge._id.toString(),
        }),
      ]);

      const refund = await WalletTransaction.findOne({ type: "refund-credit" }).lean();
      expect(
        await searchExtraHoursFinancialRecords({
          transactionReference: refund!._id.toString(),
        }),
      ).toEqual([]);
      expect(await searchExtraHoursFinancialRecords({ studentId: "64-99999" })).toEqual([]);
      expect(
        await searchExtraHoursFinancialRecords({
          requestId: new mongoose.Types.ObjectId().toString(),
        }),
      ).toEqual([]);
      expect(
        (await searchExtraHoursFinancialRecords({ studentId: studentB!.studentId! })).map(
          (record) => record.requestId,
        ),
      ).toEqual([otherPaid!._id.toString()]);

      expect(await snapshot()).toEqual(before);
    });

    it("omits paid and deferred records with mismatched finance lineage or amounts", async () => {
      const studentId = await createStudentFixture({ name: "Lineage Student" });
      const student = await getStudentDetails(studentId);
      expect(student?.studentId).toBeTruthy();

      const paymentForB = new mongoose.Types.ObjectId();
      const chargeForB = new mongoose.Types.ObjectId();
      const amountMismatchPayment = new mongoose.Types.ObjectId();
      const amountMismatchCharge = new mongoose.Types.ObjectId();

      const [
        requestAPaid,
        requestBPaid,
        requestADeferred,
        requestBDeferred,
        paidAmountMismatch,
        deferredAmountMismatch,
      ] = await ExtraHoursRequest.create([
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [course("CSEN 401", 3, 800, 2400)],
          totalCost: 2400,
          approvedAt: new Date("2026-11-09T10:00:00.000Z"),
          activatedAt: new Date("2026-11-10T10:00:00.000Z"),
          paymentTransactionId: paymentForB,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [course("CSEN 402", 3, 800, 2400)],
          totalCost: 2400,
          approvedAt: new Date("2026-11-10T10:00:00.000Z"),
          activatedAt: new Date("2026-11-11T10:00:00.000Z"),
          paymentTransactionId: paymentForB,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("MATH 301", 4, 1000, 4000)],
          totalCost: 4000,
          approvedAt: new Date("2026-11-11T10:00:00.000Z"),
          activatedAt: new Date("2026-11-12T10:00:00.000Z"),
          deferredChargeId: chargeForB,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("MATH 302", 4, 1000, 4000)],
          totalCost: 4000,
          approvedAt: new Date("2026-11-12T10:00:00.000Z"),
          activatedAt: new Date("2026-11-13T10:00:00.000Z"),
          deferredChargeId: chargeForB,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "paid",
          courses: [course("CSEN 501", 3, 800, 2400)],
          totalCost: 2400,
          approvedAt: new Date("2026-11-13T10:00:00.000Z"),
          activatedAt: new Date("2026-11-14T10:00:00.000Z"),
          paymentTransactionId: amountMismatchPayment,
        },
        {
          studentUserId: studentId,
          academicTermId: "winter-2026",
          status: "deferred",
          courses: [course("MATH 501", 4, 1000, 4000)],
          totalCost: 4000,
          approvedAt: new Date("2026-11-14T10:00:00.000Z"),
          activatedAt: new Date("2026-11-15T10:00:00.000Z"),
          deferredChargeId: amountMismatchCharge,
        },
      ]);

      await WalletTransaction.create([
        {
          _id: paymentForB,
          userId: studentId,
          type: "payment-debit",
          amount: 2400,
          occurredAt: new Date("2026-11-11T10:00:00.000Z"),
          related: {
            type: "request",
            id: requestBPaid!._id.toString(),
            label: "Owned by request B",
          },
          resultingBalance: 10,
        },
        {
          _id: amountMismatchPayment,
          userId: studentId,
          type: "payment-debit",
          amount: 9999,
          occurredAt: new Date("2026-11-14T10:00:00.000Z"),
          related: {
            type: "request",
            id: paidAmountMismatch!._id.toString(),
            label: "Amount mismatch",
          },
          resultingBalance: 5,
        },
      ]);

      await DeferredCharge.create([
        {
          _id: chargeForB,
          studentUserId: studentId,
          requestId: requestBDeferred!._id,
          installmentId: new mongoose.Types.ObjectId(),
          amount: 4000,
          status: "outstanding",
          confirmedAt: new Date("2026-11-13T10:00:00.000Z"),
        },
        {
          _id: amountMismatchCharge,
          studentUserId: studentId,
          requestId: deferredAmountMismatch!._id,
          installmentId: new mongoose.Types.ObjectId(),
          amount: 1111,
          status: "outstanding",
          confirmedAt: new Date("2026-11-15T10:00:00.000Z"),
        },
      ]);

      const byStudent = await searchExtraHoursFinancialRecords({
        studentId: student!.studentId!,
      });
      const ids = byStudent.map((record) => record.requestId);
      expect(ids).toContain(requestBPaid!._id.toString());
      expect(ids).toContain(requestBDeferred!._id.toString());
      expect(ids).not.toContain(requestAPaid!._id.toString());
      expect(ids).not.toContain(requestADeferred!._id.toString());
      expect(ids).not.toContain(paidAmountMismatch!._id.toString());
      expect(ids).not.toContain(deferredAmountMismatch!._id.toString());

      expect(
        await searchExtraHoursFinancialRecords({ requestId: requestAPaid!._id.toString() }),
      ).toEqual([]);
      expect(
        await searchExtraHoursFinancialRecords({ requestId: requestADeferred!._id.toString() }),
      ).toEqual([]);
      expect(
        await searchExtraHoursFinancialRecords({
          transactionReference: paymentForB.toString(),
        }),
      ).toEqual([
        expect.objectContaining({
          requestId: requestBPaid!._id.toString(),
        }),
      ]);
      expect(
        await searchExtraHoursFinancialRecords({
          deferredChargeReference: chargeForB.toString(),
        }),
      ).toEqual([
        expect.objectContaining({
          requestId: requestBDeferred!._id.toString(),
        }),
      ]);
      expect(
        await searchExtraHoursFinancialRecords({
          transactionReference: amountMismatchPayment.toString(),
        }),
      ).toEqual([]);
      expect(
        await searchExtraHoursFinancialRecords({
          deferredChargeReference: amountMismatchCharge.toString(),
        }),
      ).toEqual([]);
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
