import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStudentDetails } from "../accounts/service.js";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import {
  eligibilitySnapshotFromEvaluation,
  extraCreditHoursService,
} from "./extra-credit-hours.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra-hours filter persistence",
  { timeout: 60000 },
  () => {
    const databaseName = `chronos_it86_test_${randomUUID().replaceAll("-", "")}`;
    let advisorA = "";
    let advisorB = "";
    let formerAdvisor = "";
    let unrelatedAdvisor = "";
    let studentUserId = "";
    let otherStudentUserId = "";
    let studentId = "";
    let otherStudentId = "";
    let pendingId = "";
    let awaitingId = "";
    let outstandingDeferredId = "";
    let settledDeferredId = "";
    let paidId = "";
    let formerPendingId = "";
    let otherStudentDeferredId = "";
    let cancelledRefundId = "";
    let cancelledDeferredId = "";
    let cancelledUnknownId = "";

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
      advisorA = await createAdvisorFixture("Advisor A");
      advisorB = await createAdvisorFixture("Inactive Advisor", { active: false });
      formerAdvisor = await createAdvisorFixture("Former Advisor", { role: "coordinator" });
      unrelatedAdvisor = await createAdvisorFixture("Unrelated Advisor");
      studentUserId = await createStudentFixture({
        name: "Student",
        assignedAdvisorId: advisorA,
      });
      otherStudentUserId = await createStudentFixture({ name: "Other Student" });
      studentId = (await getStudentDetails(studentUserId))?.studentId ?? "";
      otherStudentId = (await getStudentDetails(otherStudentUserId))?.studentId ?? "";

      const [
        pending,
        awaiting,
        outstandingRequest,
        settledRequest,
        paidRequest,
        formerRequest,
        otherStudentRequest,
        cancelledRefund,
        cancelledDeferred,
        cancelledUnknown,
      ] = await ExtraHoursRequest.create([
        request(studentUserId, advisorA, "pending"),
        request(studentUserId, advisorA, "awaiting-payment-choice"),
        request(studentUserId, advisorA, "deferred"),
        request(studentUserId, advisorB, "deferred"),
        request(studentUserId, advisorA, "paid"),
        request(studentUserId, formerAdvisor, "pending"),
        request(otherStudentUserId, advisorA, "deferred"),
        request(studentUserId, advisorA, "cancelled", "refund"),
        request(studentUserId, advisorB, "cancelled", "deferred-charge-cancellation"),
        request(studentUserId, advisorA, "cancelled"),
      ]);
      pendingId = pending!._id.toString();
      awaitingId = awaiting!._id.toString();
      outstandingDeferredId = outstandingRequest!._id.toString();
      settledDeferredId = settledRequest!._id.toString();
      paidId = paidRequest!._id.toString();
      formerPendingId = formerRequest!._id.toString();
      otherStudentDeferredId = otherStudentRequest!._id.toString();
      cancelledRefundId = cancelledRefund!._id.toString();
      cancelledDeferredId = cancelledDeferred!._id.toString();
      cancelledUnknownId = cancelledUnknown!._id.toString();

      const outstanding = await DeferredCharge.create(
        charge(studentUserId, outstandingRequest!._id, "outstanding"),
      );
      const settled = await DeferredCharge.create(
        charge(studentUserId, settledRequest!._id, "settled"),
      );
      const otherCharge = await DeferredCharge.create(
        charge(otherStudentUserId, otherStudentRequest!._id, "outstanding"),
      );
      const cancelledDeferredCharge = await DeferredCharge.create(
        charge(studentUserId, cancelledDeferred!._id, "cancelled"),
      );
      await ExtraHoursRequest.updateOne(
        { _id: outstandingRequest!._id },
        { deferredChargeId: outstanding._id },
      );
      await ExtraHoursRequest.updateOne(
        { _id: settledRequest!._id },
        { deferredChargeId: settled._id },
      );
      await ExtraHoursRequest.updateOne(
        { _id: otherStudentRequest!._id },
        { deferredChargeId: otherCharge._id },
      );
      await ExtraHoursRequest.updateOne(
        { _id: cancelledDeferred!._id },
        { deferredChargeId: cancelledDeferredCharge._id },
      );
      const paidTransaction = await WalletTransaction.create({
        userId: studentUserId,
        type: "payment-debit",
        amount: 2400,
        occurredAt: new Date("2026-11-06T09:00:00.000Z"),
        related: {
          type: "request",
          id: paidRequest!._id.toString(),
          label: "Wallet payment for approved extra hours",
        },
        resultingBalance: 0,
      });
      await ExtraHoursRequest.updateOne(
        { _id: paidRequest!._id },
        { paymentTransactionId: paidTransaction._id },
      );
      void unrelatedAdvisor;
      void otherStudentDeferredId;
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it86_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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
      const [student, requests, charges, installments, wallet] = await Promise.all([
        getStudentDetails(studentUserId),
        ExtraHoursRequest.find().sort({ createdAt: 1, _id: 1 }).lean(),
        DeferredCharge.find().sort({ _id: 1 }).lean(),
        UniversityInstallment.find().lean(),
        WalletTransaction.find().lean(),
      ]);
      return {
        student,
        requests: requests.map((entry) => ({
          id: entry._id.toString(),
          studentUserId: entry.studentUserId,
          advisorUserId: entry.advisorUserId,
          status: entry.status,
          reversalType: entry.reversalType ?? null,
          totalCost: entry.totalCost,
          deferredChargeId: entry.deferredChargeId?.toString() ?? null,
        })),
        charges: charges.map((entry) => ({
          requestId: entry.requestId.toString(),
          status: entry.status,
          amount: entry.amount,
        })),
        installments,
        wallet,
      };
    }

    it("returns the intersection of the stored Advisor, decision, option, and charge status", async () => {
      expect(studentId).toMatch(/^\d{2}-\d{4,5}$/);
      const before = await snapshot();
      expect(before.requests).toHaveLength(10);
      expect(before.charges).toHaveLength(4);

      const all = await extraCreditHoursService.searchByStudentId(studentId);
      const byAdvisor = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorA,
      });
      const pending = await extraCreditHoursService.searchByStudentId(studentId, {
        decision: "pending",
      });
      const approved = await extraCreditHoursService.searchByStudentId(studentId, {
        decision: "approved",
      });
      const installment = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "next-installment",
      });
      const payNow = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "pay-now",
      });
      const historicalAdvisor = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorB,
      });
      const former = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: formerAdvisor,
      });
      const requestingAdvisors = await extraCreditHoursService.listRequestingAdvisors(studentId);
      const outstanding = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementStatus: "outstanding",
      });
      const settled = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementStatus: "settled",
      });
      const combined = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorA,
        decision: "approved",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
      });
      const none = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorA,
        decision: "pending",
        settlementStatus: "settled",
      });

      expect(all.map((result) => result.id).sort()).toEqual(
        [
          pendingId,
          awaitingId,
          outstandingDeferredId,
          settledDeferredId,
          paidId,
          formerPendingId,
          cancelledRefundId,
          cancelledDeferredId,
          cancelledUnknownId,
        ].sort(),
      );
      expect(all.every((result) => result.student.studentId === studentId)).toBe(true);
      expect(byAdvisor.every((result) => result.advisor?.id === advisorA)).toBe(true);
      expect(byAdvisor.some((result) => result.advisor?.id === advisorB)).toBe(false);
      expect(pending.map((result) => result.id).sort()).toEqual(
        [pendingId, formerPendingId].sort(),
      );
      expect(pending.every((result) => result.settlementOption === null)).toBe(true);
      expect(approved.every((result) => result.decision === "approved")).toBe(true);
      expect(approved.some((result) => result.decision === "pending")).toBe(false);
      expect(
        all
          .filter((result) => result.status === "awaiting-payment-choice")
          .every((result) => result.settlementOption === null),
      ).toBe(true);
      expect(installment.map((result) => result.id).sort()).toEqual(
        [outstandingDeferredId, settledDeferredId, cancelledDeferredId].sort(),
      );
      expect(installment.every((result) => result.settlementOption === "next-installment")).toBe(
        true,
      );
      expect(installment.some((result) => result.id === cancelledRefundId)).toBe(false);
      expect(payNow.map((result) => result.id).sort()).toEqual([paidId, cancelledRefundId].sort());
      expect(payNow.every((result) => result.settlementOption === "pay-now")).toBe(true);
      expect(payNow.some((result) => result.id === cancelledDeferredId)).toBe(false);
      expect(payNow.some((result) => result.id === cancelledUnknownId)).toBe(false);
      expect(historicalAdvisor.map((result) => result.advisor?.id).sort()).toEqual(
        [advisorB, advisorB].sort(),
      );
      expect(former.map((result) => result.id)).toEqual([formerPendingId]);
      expect(requestingAdvisors.map((advisor) => advisor.id).sort()).toEqual(
        [advisorA, advisorB, formerAdvisor].sort(),
      );
      expect(requestingAdvisors.some((advisor) => advisor.id === unrelatedAdvisor)).toBe(false);
      expect(outstanding.map((result) => result.id)).toEqual([outstandingDeferredId]);
      expect(settled.map((result) => result.id).sort()).toEqual([settledDeferredId, paidId].sort());
      expect(combined.map((result) => result.id)).toEqual([outstandingDeferredId]);
      expect(combined[0]).toMatchObject({
        decision: "approved",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
        advisor: { id: advisorA },
        student: { studentId },
      });
      expect(none).toEqual([]);
      expect(otherStudentId).not.toBe(studentId);
      expect(await snapshot()).toEqual(before);
    });

    it("keeps cancelled refund and deferred-charge cancellations mutually exclusive under option filters", async () => {
      const before = await snapshot();

      const payNow = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "pay-now",
      });
      const nextInstallment = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "next-installment",
      });
      const cancelledPayNow = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "pay-now",
        settlementStatus: "cancelled",
      });
      const cancelledNext = await extraCreditHoursService.searchByStudentId(studentId, {
        settlementOption: "next-installment",
        settlementStatus: "cancelled",
      });
      const advisorPayNow = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorA,
        settlementOption: "pay-now",
      });
      const advisorNext = await extraCreditHoursService.searchByStudentId(studentId, {
        advisorId: advisorB,
        settlementOption: "next-installment",
      });
      const approvedPayNow = await extraCreditHoursService.searchByStudentId(studentId, {
        decision: "approved",
        settlementOption: "pay-now",
      });
      const unfiltered = await extraCreditHoursService.searchByStudentId(studentId);

      expect(payNow.map((result) => result.id).sort()).toEqual([paidId, cancelledRefundId].sort());
      expect(nextInstallment.map((result) => result.id).sort()).toEqual(
        [outstandingDeferredId, settledDeferredId, cancelledDeferredId].sort(),
      );
      expect(cancelledPayNow.map((result) => result.id)).toEqual([cancelledRefundId]);
      expect(cancelledNext.map((result) => result.id)).toEqual([cancelledDeferredId]);
      expect(advisorPayNow.map((result) => result.id).sort()).toEqual(
        [paidId, cancelledRefundId].sort(),
      );
      expect(advisorNext.map((result) => result.id).sort()).toEqual(
        [settledDeferredId, cancelledDeferredId].sort(),
      );
      expect(approvedPayNow.map((result) => result.id).sort()).toEqual(
        [paidId, cancelledRefundId].sort(),
      );
      expect(unfiltered.map((result) => result.id)).toContain(cancelledUnknownId);
      expect(unfiltered.find((result) => result.id === cancelledUnknownId)?.settlementOption).toBe(
        null,
      );
      expect(payNow.some((result) => result.id === cancelledUnknownId)).toBe(false);
      expect(nextInstallment.some((result) => result.id === cancelledUnknownId)).toBe(false);
      expect(await snapshot()).toEqual(before);
    });
  },
);

function request(
  studentUserId: string,
  advisorUserId: string,
  status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "cancelled",
  reversalType?: "refund" | "deferred-charge-cancellation",
) {
  const snapshot = eligibilitySnapshotFromEvaluation({
    academicStanding: "good-academic-standing",
    currentCreditHours: 28,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    maximumTotalHours: 33,
    requestedHours: 3,
  });
  return {
    studentUserId,
    advisorUserId,
    academicTermId: "term-86",
    status,
    courses: [
      {
        courseCode: status === "pending" ? "CSEN 401" : "MATH 301",
        courseName: "Course",
        creditHours: 3,
        classification: "new" as const,
        pricePerHour: 800,
        subtotal: 2400,
      },
    ],
    requestedHours: 3,
    totalCost: 2400,
    eligibilitySnapshot: snapshot,
    ...(status === "pending"
      ? {}
      : {
          approvedAt: new Date("2026-11-05T08:00:00.000Z"),
          decidedAt: new Date("2026-11-05T08:00:00.000Z"),
          responseNote: "Approved for settlement.",
        }),
    ...(status === "cancelled"
      ? {
          cancelledAt: new Date("2026-11-07T08:00:00.000Z"),
          ...(reversalType ? { reversalType } : {}),
        }
      : {}),
  };
}

function charge(
  studentUserId: string,
  requestId: mongoose.Types.ObjectId,
  status: "outstanding" | "settled" | "cancelled",
) {
  return {
    studentUserId,
    requestId,
    installmentId: new mongoose.Types.ObjectId(),
    amount: 2400,
    status,
    confirmedAt: new Date("2026-11-06T08:00:00.000Z"),
  };
}
