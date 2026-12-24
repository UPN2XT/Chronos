import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAccountIdentity, getStudentDetails } from "../accounts/service.js";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { extraCreditHoursService } from "./extra-credit-hours.js";
import { getOwnExtraHoursHistory } from "./service.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra-hours search persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it85_test_${randomUUID().replaceAll("-", "")}`;
    let advisorUserId = "";
    let studentUserId = "";
    let otherStudentUserId = "";
    let normalStudentUserId = "";
    let studentId = "";
    let otherStudentId = "";
    let normalStudentId = "";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        ExtraHoursRequest.init(),
        WalletTransaction.init(),
        UniversityInstallment.init(),
        DeferredCharge.init(),
      ]);
      advisorUserId = await createAdvisorFixture("Advisor");
      studentUserId = await createStudentFixture({
        name: "Student",
        assignedAdvisorId: advisorUserId,
      });
      otherStudentUserId = await createStudentFixture({ name: "Other Student" });
      normalStudentUserId = await createStudentFixture({
        name: "Normal Student",
        role: "normal-student",
      });
      studentId = (await getStudentDetails(studentUserId))?.studentId ?? "";
      otherStudentId = (await getStudentDetails(otherStudentUserId))?.studentId ?? "";
      normalStudentId = (await getStudentDetails(normalStudentUserId))?.studentId ?? "";

      await ExtraHoursRequest.create([
        {
          studentUserId,
          advisorUserId,
          academicTermId: "term-85",
          status: "pending",
          courses: [
            {
              courseCode: "CSEN 401",
              courseName: "Algorithms",
              creditHours: 3,
              classification: "new",
              pricePerHour: 800,
              subtotal: 2400,
            },
          ],
          requestedHours: 3,
          totalCost: 2400,
          createdAt: new Date("2026-11-06T08:00:00.000Z"),
        },
        {
          studentUserId,
          advisorUserId,
          academicTermId: "term-85",
          status: "deferred",
          courses: [
            {
              courseCode: "MATH 301",
              courseName: "Calculus",
              creditHours: 4,
              classification: "repeated",
              pricePerHour: 1000,
              subtotal: 4000,
            },
          ],
          requestedHours: 4,
          totalCost: 4000,
          approvedAt: new Date("2026-11-05T08:00:00.000Z"),
          decidedAt: new Date("2026-11-05T08:00:00.000Z"),
          responseNote: "Approved for this term.",
          activatedAt: new Date("2026-11-06T10:00:00.000Z"),
          createdAt: new Date("2026-11-06T09:00:00.000Z"),
        },
        {
          studentUserId: otherStudentUserId,
          advisorUserId,
          academicTermId: "term-85",
          status: "awaiting-payment-choice",
          courses: [
            {
              courseCode: "DMET 901",
              courseName: "Other",
              creditHours: 2,
              classification: "new",
              pricePerHour: 800,
              subtotal: 1600,
            },
          ],
          requestedHours: 2,
          totalCost: 1600,
          approvedAt: new Date("2026-11-04T08:00:00.000Z"),
        },
      ]);
      await WalletTransaction.create({
        userId: studentUserId,
        type: "refund-credit",
        amount: 10,
        occurredAt: new Date("2026-11-01T00:00:00.000Z"),
        related: { type: "request", id: "seed", label: "Seed" },
        resultingBalance: 10,
      });
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it85_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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
      const [student, other, advisor, requests, wallet, installments, charges] = await Promise.all([
        getStudentDetails(studentUserId),
        getStudentDetails(otherStudentUserId),
        getAccountIdentity(advisorUserId),
        ExtraHoursRequest.find().sort({ createdAt: 1, _id: 1 }).lean(),
        WalletTransaction.find({ userId: studentUserId }).lean(),
        UniversityInstallment.find({ studentUserId }).lean(),
        DeferredCharge.find({ studentUserId }).lean(),
      ]);
      return {
        student,
        other,
        advisor,
        requests: requests.map((request) => ({
          studentUserId: request.studentUserId,
          status: request.status,
          requestedHours: request.requestedHours,
          totalCost: request.totalCost,
        })),
        wallet,
        installments,
        charges,
      };
    }

    it("returns only the matching student's requests and writes nothing", async () => {
      expect(studentId).toMatch(/^\d{2}-\d{4,5}$/);
      const before = await snapshot();
      expect(before.requests).toHaveLength(3);
      expect(before.wallet).toHaveLength(1);

      const results = await extraCreditHoursService.searchByStudentId(studentId);
      const emptyStudent = await extraCreditHoursService.searchByStudentId("64-00000");
      const noRequests = await extraCreditHoursService.searchByStudentId(normalStudentId);

      expect(results.map((result) => result.status)).toEqual(["pending", "deferred"]);
      expect(results.every((result) => result.student.studentId === studentId)).toBe(true);
      expect(
        results.some((result) => result.courses.some((course) => course.courseCode === "DMET 901")),
      ).toBe(false);
      expect(results[0]?.courses[0]).toMatchObject({
        courseCode: "CSEN 401",
        classification: "new",
        pricePerHour: 800,
        subtotal: 2400,
      });
      expect(emptyStudent).toEqual([]);
      expect(noRequests).toEqual([]);
      expect(otherStudentId).not.toBe(studentId);
      expect(await snapshot()).toEqual(before);
    });

    it("shows the same Coordinator decision and deferred history to all three authorized roles", async () => {
      const [student, advisor, coordinator] = await Promise.all([
        getOwnExtraHoursHistory(studentUserId),
        extraCreditHoursService.listOwnRequests(
          { id: advisorUserId, role: "advisor" },
          studentUserId,
        ),
        extraCreditHoursService.searchByStudentId(studentId),
      ]);
      const deferred = coordinator.find((request) => request.status === "deferred");
      expect(deferred?.requestHistory).toEqual({
        status: "deferred",
        decision: {
          result: "approved",
          decidedAt: "2026-11-05T08:00:00.000Z",
          responseNote: "Approved for this term.",
        },
        events: [
          { kind: "awaiting-payment-choice", occurredAt: "2026-11-05T08:00:00.000Z" },
          { kind: "deferred", occurredAt: "2026-11-06T10:00:00.000Z" },
        ],
      });
      expect(student.find((request) => request.id === deferred?.id)?.requestHistory).toEqual(
        deferred?.requestHistory,
      );
      expect(advisor.find((request) => request.id === deferred?.id)?.requestHistory).toEqual(
        deferred?.requestHistory,
      );
      expect(await getOwnExtraHoursHistory(otherStudentUserId)).not.toContainEqual(
        expect.objectContaining({ id: deferred?.id }),
      );
      await expect(
        extraCreditHoursService.listOwnRequests(
          { id: advisorUserId, role: "advisor" },
          otherStudentUserId,
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  },
);
