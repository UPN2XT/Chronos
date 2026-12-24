import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { getStudentDetails } from "../accounts/service.js";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { CourseOffering } from "../offerings/model.js";
import {
  createExistingStudentScheduleFixture,
  initScheduleFixtureModels,
  readTermScheduleReferences,
} from "../schedules/test-support.js";
import {
  ABSOLUTE_MAXIMUM_HOURS,
  eligibilitySnapshotFromEvaluation,
  extraCreditHoursService,
} from "./extra-credit-hours.js";
import {
  findRequestsMissingEligibilitySnapshot,
  migrateLocalDemoExtraHoursEligibility,
} from "./extra-hours-eligibility-migration.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "View-all extra-hours persistence",
  { timeout: 60000 },
  () => {
    const databaseName = `chronos_it84_validation_${randomUUID().replaceAll("-", "")}`;
    let advisorA = "";
    let advisorB = "";
    let studentAUserId = "";
    let studentBUserId = "";
    let studentAId = "";
    let studentBId = "";
    let pendingId = "";
    let awaitingId = "";
    let deferredOutstandingId = "";
    let deferredSettledId = "";
    let paidId = "";
    let rejectedId = "";
    let cancelledId = "";
    const scheduleTermId = "term-84-schedule";
    let offeringId = "";

    const snapshotPending = eligibilitySnapshotFromEvaluation({
      academicStanding: "good-academic-standing",
      currentCreditHours: 28,
      standardAllowance: 30,
      graduatingWithinOneYear: false,
      maximumTotalHours: 33,
      requestedHours: 3,
    });
    const snapshotDeferred = eligibilitySnapshotFromEvaluation({
      academicStanding: "good-academic-standing",
      currentCreditHours: 30,
      standardAllowance: 30,
      graduatingWithinOneYear: true,
      maximumTotalHours: ABSOLUTE_MAXIMUM_HOURS,
      requestedHours: 4,
    });
    const snapshotPaid = eligibilitySnapshotFromEvaluation({
      academicStanding: "good-academic-standing",
      currentCreditHours: 27,
      standardAllowance: 30,
      graduatingWithinOneYear: false,
      maximumTotalHours: 33,
      requestedHours: 3,
    });

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        ExtraHoursRequest.init(),
        WalletAccount.init(),
        WalletTransaction.init(),
        UniversityInstallment.init(),
        DeferredCharge.init(),
        CourseOffering.init(),
        initScheduleFixtureModels(),
      ]);
      advisorA = await createAdvisorFixture("Advisor A");
      advisorB = await createAdvisorFixture("Advisor B");
      studentAUserId = await createStudentFixture({
        name: "Student A",
        assignedAdvisorId: advisorA,
        currentAcademicTermId: scheduleTermId,
      });
      studentBUserId = await createStudentFixture({
        name: "Student B",
        assignedAdvisorId: advisorB,
        currentAcademicTermId: scheduleTermId,
      });
      studentAId = (await getStudentDetails(studentAUserId))?.studentId ?? "";
      studentBId = (await getStudentDetails(studentBUserId))?.studentId ?? "";
      await createExistingStudentScheduleFixture({
        studentUserId: studentAUserId,
        academicTermId: scheduleTermId,
        courses: [{ courseCode: "CSEN 401", slotIds: ["lecture-1-1"] }],
      });
      await createExistingStudentScheduleFixture({
        studentUserId: studentBUserId,
        academicTermId: scheduleTermId,
        courses: [{ courseCode: "MATH 301", slotIds: ["lecture-1-1"] }],
      });
      const [offering] = await CourseOffering.create([
        {
          academicTermId: scheduleTermId,
          courseCode: "CSEN 401",
          revision: 1,
          published: true,
          instructors: ["Dr. Read-Only"],
          eligibleGroups: [{ major: "CS", semester: 5 }],
          slots: [
            {
              id: "lecture-1-1",
              component: "lecture",
              groupNumber: "1",
              sessionNumber: 1,
              day: 1,
              startTime: "09:00",
              endTime: "10:30",
              room: "C401",
              maximumCapacity: 30,
              assignedStudentCount: 2,
            },
          ],
        },
      ]);
      offeringId = offering!._id.toString();

      const [pending, awaiting, deferredOutstanding, deferredSettled, paid, rejected, cancelled] =
        await ExtraHoursRequest.create([
          {
            studentUserId: studentAUserId,
            advisorUserId: advisorA,
            academicTermId: "term-84",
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
            eligibilitySnapshot: snapshotPending,
            createdAt: new Date("2026-11-01T08:00:00.000Z"),
          },
          {
            studentUserId: studentAUserId,
            advisorUserId: advisorA,
            academicTermId: "term-84",
            status: "awaiting-payment-choice",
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
            eligibilitySnapshot: snapshotPending,
            approvedAt: new Date("2026-11-02T10:00:00.000Z"),
            decidedAt: new Date("2026-11-02T10:00:00.000Z"),
            responseNote: "Approved for settlement.",
            createdAt: new Date("2026-11-02T08:00:00.000Z"),
          },
          {
            studentUserId: studentBUserId,
            advisorUserId: advisorB,
            academicTermId: "term-84",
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
            eligibilitySnapshot: snapshotDeferred,
            approvedAt: new Date("2026-11-03T10:00:00.000Z"),
            decidedAt: new Date("2026-11-03T10:00:00.000Z"),
            activatedAt: new Date("2026-11-03T11:00:00.000Z"),
            createdAt: new Date("2026-11-03T08:00:00.000Z"),
          },
          {
            studentUserId: studentBUserId,
            advisorUserId: advisorB,
            academicTermId: "term-84",
            status: "deferred",
            courses: [
              {
                courseCode: "CSEN 301",
                courseName: "Data Structures",
                creditHours: 3,
                classification: "repeated",
                pricePerHour: 1000,
                subtotal: 3000,
              },
            ],
            requestedHours: 3,
            totalCost: 3000,
            eligibilitySnapshot: snapshotPaid,
            approvedAt: new Date("2026-11-04T10:00:00.000Z"),
            decidedAt: new Date("2026-11-04T10:00:00.000Z"),
            activatedAt: new Date("2026-11-04T11:00:00.000Z"),
            createdAt: new Date("2026-11-04T08:00:00.000Z"),
          },
          {
            studentUserId: studentAUserId,
            advisorUserId: advisorA,
            academicTermId: "term-84",
            status: "paid",
            courses: [
              {
                courseCode: "CSEN 502",
                courseName: "Theory",
                creditHours: 3,
                classification: "new",
                pricePerHour: 800,
                subtotal: 2400,
              },
            ],
            requestedHours: 3,
            totalCost: 2400,
            eligibilitySnapshot: snapshotPaid,
            approvedAt: new Date("2026-11-05T10:00:00.000Z"),
            decidedAt: new Date("2026-11-05T10:00:00.000Z"),
            activatedAt: new Date("2026-11-05T11:00:00.000Z"),
            paymentMethod: "wallet",
            createdAt: new Date("2026-11-05T08:00:00.000Z"),
          },
          {
            studentUserId: studentAUserId,
            advisorUserId: advisorA,
            academicTermId: "term-84",
            status: "rejected",
            courses: [
              {
                courseCode: "CSEN 503",
                courseName: "Compilers",
                creditHours: 3,
                classification: "new",
                pricePerHour: 800,
                subtotal: 2400,
              },
            ],
            requestedHours: 3,
            totalCost: 2400,
            eligibilitySnapshot: snapshotPending,
            responseNote: "Not eligible.",
            decidedAt: new Date("2026-11-06T10:00:00.000Z"),
            createdAt: new Date("2026-11-06T08:00:00.000Z"),
          },
          {
            studentUserId: studentBUserId,
            advisorUserId: advisorB,
            academicTermId: "term-84",
            status: "cancelled",
            courses: [
              {
                courseCode: "MATH 401",
                courseName: "Analysis",
                creditHours: 3,
                classification: "new",
                pricePerHour: 800,
                subtotal: 2400,
              },
            ],
            requestedHours: 3,
            totalCost: 2400,
            eligibilitySnapshot: snapshotPaid,
            approvedAt: new Date("2026-11-07T10:00:00.000Z"),
            decidedAt: new Date("2026-11-07T10:00:00.000Z"),
            cancelledAt: new Date("2026-11-07T12:00:00.000Z"),
            reversalType: "refund",
            createdAt: new Date("2026-11-07T08:00:00.000Z"),
          },
        ]);
      pendingId = pending!._id.toString();
      awaitingId = awaiting!._id.toString();
      deferredOutstandingId = deferredOutstanding!._id.toString();
      deferredSettledId = deferredSettled!._id.toString();
      paidId = paid!._id.toString();
      rejectedId = rejected!._id.toString();
      cancelledId = cancelled!._id.toString();

      const installment = await UniversityInstallment.create({
        studentUserId: studentBUserId,
        dueAt: new Date("2026-12-01T00:00:00.000Z"),
        status: "upcoming",
      });
      const outstandingCharge = await DeferredCharge.create({
        studentUserId: studentBUserId,
        requestId: deferredOutstanding!._id,
        installmentId: installment._id,
        amount: 4000,
        status: "outstanding",
        confirmedAt: new Date("2026-11-03T11:00:00.000Z"),
      });
      const settledCharge = await DeferredCharge.create({
        studentUserId: studentBUserId,
        requestId: deferredSettled!._id,
        installmentId: installment._id,
        amount: 3000,
        status: "settled",
        confirmedAt: new Date("2026-11-04T11:00:00.000Z"),
      });
      await ExtraHoursRequest.updateOne(
        { _id: deferredOutstanding!._id },
        { $set: { deferredChargeId: outstandingCharge._id } },
      );
      await ExtraHoursRequest.updateOne(
        { _id: deferredSettled!._id },
        { $set: { deferredChargeId: settledCharge._id } },
      );
      await WalletAccount.create({ userId: studentAUserId, balance: 5000 });
      await WalletTransaction.create({
        userId: studentAUserId,
        type: "payment-debit",
        amount: 2400,
        occurredAt: new Date("2026-11-05T11:00:00.000Z"),
        related: { type: "request", id: paidId, label: "Extra hours" },
        resultingBalance: 2600,
      });
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it84_validation_[a-f\d]{32}$/.test(mongoose.connection.name)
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
      const [
        requests,
        charges,
        wallets,
        walletTx,
        installments,
        identities,
        profiles,
        schedules,
        offerings,
      ] = await Promise.all([
        ExtraHoursRequest.find().sort({ _id: 1 }).lean(),
        DeferredCharge.find().sort({ _id: 1 }).lean(),
        WalletAccount.find().sort({ _id: 1 }).lean(),
        WalletTransaction.find().sort({ _id: 1 }).lean(),
        UniversityInstallment.find().sort({ _id: 1 }).lean(),
        AccountIdentity.find().sort({ _id: 1 }).lean(),
        StudentProfile.find().sort({ _id: 1 }).lean(),
        readTermScheduleReferences(scheduleTermId),
        CourseOffering.find().sort({ _id: 1 }).lean(),
      ]);
      return {
        requests,
        charges,
        wallets,
        walletTx,
        installments,
        identities,
        profiles,
        schedules,
        offerings,
      };
    }

    it("returns every lifecycle request with eligibility evidence without mutating finance, accounts, schedules, or offerings", async () => {
      expect(mongoose.connection.name).toBe(databaseName);
      expect(mongoose.connection.name).not.toBe("chronos");
      expect(await findRequestsMissingEligibilitySnapshot()).toEqual([]);
      expect(offeringId.length).toBeGreaterThan(0);

      const before = await snapshot();
      expect(before.identities.length).toBeGreaterThanOrEqual(4);
      expect(before.profiles).toHaveLength(2);
      expect(before.schedules.students).toHaveLength(2);
      expect(before.offerings).toHaveLength(1);
      expect(before.offerings[0]?.slots[0]?.assignedStudentCount).toBe(2);

      const results = await extraCreditHoursService.searchByStudentId();
      const byStudent = await extraCreditHoursService.searchByStudentId(studentAId);
      const filtered = await extraCreditHoursService.searchByStudentId(studentAId, {
        decision: "pending",
      });

      expect(results.map((result) => result.id)).toEqual([
        pendingId,
        awaitingId,
        deferredOutstandingId,
        deferredSettledId,
        paidId,
        rejectedId,
        cancelledId,
      ]);
      expect(results.every((result) => result.eligibility.recorded === true)).toBe(true);
      expect(results.map((result) => result.eligibility)).toEqual([
        { recorded: true, ...snapshotPending },
        { recorded: true, ...snapshotPending },
        { recorded: true, ...snapshotDeferred },
        { recorded: true, ...snapshotPaid },
        { recorded: true, ...snapshotPaid },
        { recorded: true, ...snapshotPending },
        { recorded: true, ...snapshotPaid },
      ]);
      expect(results[0]?.student.studentId).toBe(studentAId);
      expect(results[2]?.student.studentId).toBe(studentBId);
      expect(byStudent.every((result) => result.student.studentId === studentAId)).toBe(true);
      expect(filtered.map((result) => result.id)).toEqual([pendingId]);
      expect(await snapshot()).toEqual(before);
    });

    it("keeps historical requests without snapshots visible in the all-request list", async () => {
      const [historical] = await ExtraHoursRequest.create([
        {
          studentUserId: studentAUserId,
          advisorUserId: advisorA,
          academicTermId: "term-84",
          status: "pending",
          courses: [
            {
              courseCode: "CSEN 701",
              courseName: "Historical Course",
              creditHours: 3,
              classification: "new",
              pricePerHour: 800,
              subtotal: 2400,
            },
          ],
          requestedHours: 3,
          totalCost: 2400,
          createdAt: new Date("2026-10-01T08:00:00.000Z"),
        },
      ]);
      const historicalId = historical!._id.toString();
      await ExtraHoursRequest.collection.updateOne(
        { _id: historical!._id },
        { $unset: { eligibilitySnapshot: "" } },
      );

      const before = await snapshot();
      const results = await extraCreditHoursService.searchByStudentId();
      expect(results.map((result) => result.id)).toContain(historicalId);
      expect(results).toHaveLength(8);
      const listed = results.find((result) => result.id === historicalId);
      expect(listed?.eligibility).toMatchObject({
        recorded: false,
        eligible: null,
        currentCreditHours: null,
      });
      expect(listed?.status).toBe("pending");
      expect(await snapshot()).toEqual(before);
    });
  },
);

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Local demo eligibility migration",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it84_migrate_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await ExtraHoursRequest.init();
      await ExtraHoursRequest.collection.insertMany([
        {
          studentUserId: "aaaaaaaaaaaaaaaaaaaaaaaa",
          advisorUserId: "bbbbbbbbbbbbbbbbbbbbbbbb",
          academicTermId: "term-84",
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
          requestedHours: 10,
          totalCost: 2400,
          seedTag: demoSeedTag,
          demoKey: "approved-deferred-choice",
          createdAt: new Date("2026-11-01T08:00:00.000Z"),
          updatedAt: new Date("2026-11-01T08:00:00.000Z"),
        },
        {
          studentUserId: "cccccccccccccccccccccccc",
          advisorUserId: "bbbbbbbbbbbbbbbbbbbbbbbb",
          academicTermId: "term-84",
          status: "pending",
          courses: [
            {
              courseCode: "CSEN 999",
              courseName: "Unknown Demo",
              creditHours: 3,
              classification: "new",
              pricePerHour: 800,
              subtotal: 2400,
            },
          ],
          requestedHours: 3,
          totalCost: 2400,
          seedTag: demoSeedTag,
          demoKey: "unknown-seeded-demo",
          createdAt: new Date("2026-11-02T08:00:00.000Z"),
          updatedAt: new Date("2026-11-02T08:00:00.000Z"),
        },
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it84_migrate_[a-f\d]{32}$/.test(mongoose.connection.name)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("backfills known demo fixtures idempotently without deleting unresolved rows", async () => {
      const before = await findRequestsMissingEligibilitySnapshot();
      expect(before).toHaveLength(2);

      const first = await migrateLocalDemoExtraHoursEligibility();
      expect(first.backfilled.length).toBeGreaterThan(0);
      expect(first.remainingMissing).toHaveLength(1);
      expect(first.remainingMissing[0]?.demoKey).toBe("unknown-seeded-demo");

      const second = await migrateLocalDemoExtraHoursEligibility();
      expect(second.backfilled).toEqual([]);
      expect(second.remainingMissing).toHaveLength(1);

      const known = await ExtraHoursRequest.findOne({
        seedTag: demoSeedTag,
        demoKey: "approved-deferred-choice",
      }).lean();
      expect(known?.eligibilitySnapshot).toMatchObject({
        requestedHours: 10,
        eligible: true,
      });
      expect(
        await ExtraHoursRequest.exists({ seedTag: demoSeedTag, demoKey: "unknown-seeded-demo" }),
      ).toBeTruthy();
      expect(second.remainingMissing[0]?.demoKey).toBe("unknown-seeded-demo");
    });
  },
);
