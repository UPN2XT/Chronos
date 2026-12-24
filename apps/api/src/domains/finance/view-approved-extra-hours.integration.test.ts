import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getApprovedExtraHours, getOwnExtraHoursHistory } from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Approved extra-hours view persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it88_test_${randomUUID().replaceAll("-", "")}`;
    const studentUserId = "student-owner";
    const otherStudentUserId = "student-other";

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
            !/^chronos_it88_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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
      return {
        requests: requests.map((request) => ({
          id: request._id.toString(),
          studentUserId: request.studentUserId,
          status: request.status,
          totalCost: request.totalCost,
          approvedAt: request.approvedAt?.toISOString() ?? null,
          courses: request.courses.map((course) => ({
            courseCode: course.courseCode,
            creditHours: course.creditHours,
            pricePerHour: course.pricePerHour,
            subtotal: course.subtotal,
          })),
        })),
        charges,
        installments,
        wallet,
      };
    }

    it("shows own approved itemization across post-approval states without mutating records", async () => {
      const [pending, awaiting, deferred, paid, rejected, other] = await ExtraHoursRequest.create([
        request(studentUserId, "pending"),
        request(studentUserId, "awaiting-payment-choice"),
        request(studentUserId, "deferred"),
        request(studentUserId, "paid"),
        request(studentUserId, "rejected"),
        request(otherStudentUserId, "awaiting-payment-choice"),
      ]);
      const charge = await DeferredCharge.create({
        studentUserId,
        requestId: deferred!._id,
        installmentId: new mongoose.Types.ObjectId(),
        amount: 4400,
        status: "outstanding",
        confirmedAt: new Date("2026-11-06T10:00:00.000Z"),
      });
      await ExtraHoursRequest.updateOne(
        { _id: deferred!._id },
        { $set: { deferredChargeId: charge._id } },
      );
      void pending;
      void rejected;
      void other;

      const before = await snapshot();
      const approved = await getApprovedExtraHours(studentUserId);
      const history = await getOwnExtraHoursHistory(studentUserId);
      const otherApproved = await getApprovedExtraHours(otherStudentUserId);
      const otherHistory = await getOwnExtraHoursHistory(otherStudentUserId);

      expect(approved).toHaveLength(1);
      expect(approved[0]).toMatchObject({
        id: awaiting!._id.toString(),
        totalCost: 4400,
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
          {
            courseCode: "CSEN 301",
            courseName: "Algorithms",
            creditHours: 2,
            pricePerHour: 1000,
            subtotal: 2000,
          },
        ],
      });
      expect(approved.every((record) => record.id !== pending!._id.toString())).toBe(true);
      expect(approved.every((record) => record.id !== rejected!._id.toString())).toBe(true);
      expect(approved.every((record) => record.id !== deferred!._id.toString())).toBe(true);
      expect(approved.every((record) => record.id !== paid!._id.toString())).toBe(true);

      const visibleApproved = history.filter((record) => record.approvedAt !== null);
      expect(visibleApproved.map((record) => record.id).sort()).toEqual(
        [awaiting!._id.toString(), deferred!._id.toString(), paid!._id.toString()].sort(),
      );
      expect(
        visibleApproved.every((record) =>
          record.courses.every(
            (course) =>
              typeof course.pricePerHour === "number" &&
              typeof course.subtotal === "number" &&
              typeof course.creditHours === "number",
          ),
        ),
      ).toBe(true);
      expect(history.some((record) => record.status === "pending")).toBe(true);
      expect(history.some((record) => record.status === "rejected")).toBe(true);
      expect(history.every((record) => record.id !== other!._id.toString())).toBe(true);

      expect(otherApproved.map((record) => record.id)).toEqual([other!._id.toString()]);
      expect(otherHistory.map((record) => record.id)).toEqual([other!._id.toString()]);
      expect(await snapshot()).toEqual(before);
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
        courseCode: "CSEN 401",
        courseName: "Networks",
        creditHours: 3,
        classification: "new" as const,
        pricePerHour: 800,
        subtotal: 2400,
      },
      {
        courseCode: "CSEN 301",
        courseName: "Algorithms",
        creditHours: 2,
        classification: "repeated" as const,
        pricePerHour: 1000,
        subtotal: 2000,
      },
    ],
    requestedHours: 5,
    totalCost: 4400,
    ...(status === "pending" || status === "rejected"
      ? {}
      : { approvedAt: new Date("2026-11-05T10:00:00.000Z") }),
  };
}
