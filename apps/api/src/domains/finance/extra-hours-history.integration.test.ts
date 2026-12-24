import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getOwnExtraHoursHistory } from "./service.js";
import { DeferredCharge, ExtraHoursRequest } from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Own extra-hours history persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it97_test_${randomUUID().replaceAll("-", "")}`;
    const studentUserId = "student-owner";
    const otherStudentUserId = "student-other";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([ExtraHoursRequest.init(), DeferredCharge.init()]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it97_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("returns every own request with its option and linked settlement status", async () => {
      const requests = await ExtraHoursRequest.create([
        request(studentUserId, "pending"),
        request(studentUserId, "awaiting-payment-choice"),
        request(studentUserId, "deferred"),
        request(studentUserId, "deferred"),
        request(studentUserId, "paid"),
        request(studentUserId, "rejected"),
        request(otherStudentUserId, "deferred"),
      ]);
      const [outstandingRequest, cancelledRequest, paidRequest] = requests.slice(2);
      const [outstandingCharge, cancelledCharge] = await DeferredCharge.create([
        charge(studentUserId, outstandingRequest!._id, "outstanding"),
        charge(studentUserId, cancelledRequest!._id, "cancelled"),
      ]);
      await ExtraHoursRequest.updateOne(
        { _id: outstandingRequest!._id },
        { $set: { deferredChargeId: outstandingCharge!._id } },
      );
      await ExtraHoursRequest.updateOne(
        { _id: cancelledRequest!._id },
        { $set: { deferredChargeId: cancelledCharge!._id } },
      );
      await ExtraHoursRequest.updateOne(
        { _id: paidRequest!._id },
        { $set: { paymentTransactionId: new mongoose.Types.ObjectId() } },
      );

      const history = await getOwnExtraHoursHistory(studentUserId);
      const rowsByStatus = new Map(history.map((record) => [record.status, record] as const));

      expect(history).toHaveLength(6);
      expect(history.every((record) => record.submittedAt.length > 0)).toBe(true);
      expect(rowsByStatus.get("pending")).toMatchObject({
        settlementOption: null,
        settlementStatus: null,
        approvedAt: null,
        courses: [expect.objectContaining({ pricePerHour: 100, subtotal: 600 })],
      });
      expect(rowsByStatus.get("awaiting-payment-choice")).toMatchObject({
        settlementOption: null,
        settlementStatus: null,
        courses: [expect.objectContaining({ pricePerHour: 100, creditHours: 6, subtotal: 600 })],
      });
      expect(rowsByStatus.get("awaiting-payment-choice")?.approvedAt).toMatch(/^\d{4}-/);
      expect(history.filter((record) => record.status === "deferred")).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            settlementOption: "next-installment",
            settlementStatus: "outstanding",
          }),
          expect.objectContaining({
            settlementOption: "next-installment",
            settlementStatus: "cancelled",
          }),
        ]),
      );
      expect(rowsByStatus.get("paid")).toMatchObject({
        settlementOption: "pay-now",
        settlementStatus: "settled",
      });
      expect(rowsByStatus.get("rejected")).toMatchObject({
        settlementOption: null,
        settlementStatus: null,
      });
      expect(await ExtraHoursRequest.countDocuments({ studentUserId: otherStudentUserId })).toBe(1);
    });
  },
);

function request(
  studentUserId: string,
  status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "rejected",
) {
  return {
    studentUserId,
    academicTermId: "winter-2026",
    status,
    courses: [
      {
        courseCode: "CSEN 502",
        courseName: "Theory of Computation",
        creditHours: 6,
        pricePerHour: 100,
        subtotal: 600,
      },
    ],
    totalCost: 600,
    ...(status === "pending" || status === "rejected"
      ? {}
      : { approvedAt: new Date("2026-10-31T10:00:00.000Z") }),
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
    amount: 600,
    status,
    confirmedAt: new Date("2026-11-01T10:00:00.000Z"),
  };
}
