import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { createAcademicCourseRecordFixture } from "../advising/test-support.js";
import { courseService } from "../courses/service.js";
import { createOffering, getTermOfferings } from "../offerings/service.js";
import {
  createTermRequestFixtures,
  initRequestFixtureModels,
  readTermRequestFixtures,
} from "../requests/test-support.js";
import {
  createExistingStudentScheduleFixture,
  createStandardTemplateFixture,
  initScheduleFixtureModels,
  readTermScheduleReferences,
} from "../schedules/test-support.js";
import { termService } from "../terms/service.js";
import { extraCreditHoursService } from "./extra-credit-hours.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Extra credit hours persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it83_test_${randomUUID().replaceAll("-", "")}`;
    let academicTermId = "";
    let advisorUserId = "";
    let otherAdvisorUserId = "";
    let studentUserId = "";
    let otherStudentUserId = "";
    let probationStudentUserId = "";
    let scheduledCode = "";
    let repeatedCode = "";
    let newCode = "";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        initScheduleFixtureModels(),
        initRequestFixtureModels(),
        ExtraHoursRequest.init(),
        WalletTransaction.init(),
        UniversityInstallment.init(),
        DeferredCharge.init(),
      ]);

      const year = 2800 + Math.floor(Math.random() * 500);
      const term = await termService.createTerm({
        name: "Winter",
        academicYear: `${year}/${year + 1}`,
        season: "winter",
        startsAt: "2026-01-01T00:00:00Z",
        endsAt: "2026-04-30T00:00:00Z",
        teachingStartsAt: "2026-01-10T00:00:00Z",
        teachingEndsAt: "2026-04-20T00:00:00Z",
        advisingDeadline: "2026-01-05T00:00:00Z",
        swapDeadline: "2026-01-20T00:00:00Z",
      });
      academicTermId = term.id;
      advisorUserId = await createAdvisorFixture("Advisor");
      otherAdvisorUserId = await createAdvisorFixture("Other Advisor");
      studentUserId = await createStudentFixture({
        name: "Student",
        assignedAdvisorId: advisorUserId,
        currentAcademicTermId: academicTermId,
      });
      otherStudentUserId = await createStudentFixture({
        name: "Other Student",
        assignedAdvisorId: otherAdvisorUserId,
        currentAcademicTermId: academicTermId,
      });
      probationStudentUserId = await createStudentFixture({
        name: "Probation Student",
        assignedAdvisorId: advisorUserId,
        currentAcademicTermId: academicTermId,
        academicStanding: "probation",
      });

      const suffix = randomUUID().slice(0, 6).toUpperCase();
      scheduledCode = `SCH-${suffix}`;
      repeatedCode = `REP-${suffix}`;
      newCode = `NEW-${suffix}`;
      for (const [code, creditHours] of [
        [scheduledCode, 2],
        [repeatedCode, 2],
        [newCode, 3],
      ] as const) {
        await courseService.createCourse({
          code,
          name: `${code} integration course`,
          creditHours,
          courseType: "elective",
          faculty: "MET",
          majors: ["CS"],
          recommendedSemesters: [5],
          offeringSeasons: ["winter"],
          prerequisites: [],
          requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
        });
      }

      const offering = await createOffering({
        academicTermId,
        courseCode: scheduledCode,
        instructors: ["Dr. Example"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        published: true,
        slots: [
          {
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "08:30",
            endTime: "10:00",
            room: "TEST83",
            maximumCapacity: 30,
          },
        ],
      });
      const slotId = offering.slots[0]!.id;
      await createExistingStudentScheduleFixture({
        studentUserId,
        academicTermId,
        courses: [{ courseCode: scheduledCode, slotIds: [slotId] }],
      });
      await createExistingStudentScheduleFixture({
        studentUserId: probationStudentUserId,
        academicTermId,
        courses: [{ courseCode: scheduledCode, slotIds: [slotId] }],
      });
      await createExistingStudentScheduleFixture({
        studentUserId: otherStudentUserId,
        academicTermId,
        courses: [{ courseCode: scheduledCode, slotIds: [slotId] }],
      });
      await createStandardTemplateFixture({ academicTermId, courseCode: scheduledCode, slotId });
      await createAcademicCourseRecordFixture({
        studentUserId,
        courseCode: repeatedCode.toLowerCase(),
        status: "failed",
      });
      await createTermRequestFixtures({ academicTermId, courseCode: scheduledCode, slotId });
      await WalletTransaction.create({
        userId: studentUserId,
        type: "refund-credit",
        amount: 500,
        occurredAt: new Date("2026-01-01T00:00:00Z"),
        related: { type: "payment", id: "fixture-payment", label: "Fixture credit" },
        resultingBalance: 500,
      });
      await UniversityInstallment.create({
        studentUserId,
        dueAt: new Date("2026-05-01T00:00:00Z"),
        status: "upcoming",
      });
      const unrelated = await ExtraHoursRequest.create({
        studentUserId,
        academicTermId,
        status: "awaiting-payment-choice",
        courses: [
          {
            courseCode: scheduledCode,
            courseName: "Unrelated approved request",
            creditHours: 2,
            classification: "new",
            pricePerHour: 800,
            subtotal: 1600,
          },
        ],
        requestedHours: 2,
        totalCost: 1600,
        approvedAt: new Date("2026-01-02T00:00:00Z"),
      });
      await DeferredCharge.create({
        studentUserId,
        requestId: unrelated._id,
        installmentId: (await UniversityInstallment.findOne({ studentUserId }).lean())!._id,
        amount: 1600,
        status: "outstanding",
        confirmedAt: new Date("2026-01-03T00:00:00Z"),
      });
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it83_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function sideEffectSnapshot() {
      const [schedules, offerings, requests, wallet, installments, charges] = await Promise.all([
        readTermScheduleReferences(academicTermId),
        getTermOfferings(academicTermId, [scheduledCode]),
        readTermRequestFixtures(academicTermId),
        WalletTransaction.find({ userId: studentUserId }).sort({ _id: 1 }).lean(),
        UniversityInstallment.find({ studentUserId }).sort({ _id: 1 }).lean(),
        DeferredCharge.find({ studentUserId }).sort({ _id: 1 }).lean(),
      ]);
      return { schedules, offerings, requests, wallet, installments, charges };
    }

    it("persists a mixed pending request without mutating schedule, offering, request, or finance state", async () => {
      const before = await sideEffectSnapshot();
      expect(before.wallet).toHaveLength(1);
      expect(before.installments).toHaveLength(1);
      expect(before.charges).toHaveLength(1);
      expect(before.schedules.students.length).toBeGreaterThan(0);
      expect(before.offerings.length).toBeGreaterThan(0);

      const created = await extraCreditHoursService.createRequest(
        { id: advisorUserId, role: "advisor" },
        {
          studentId: studentUserId,
          courseCodes: [repeatedCode.toLowerCase(), newCode.toLowerCase()],
          requestedHours: 5,
        },
      );

      const stored = await ExtraHoursRequest.findById(created.id).lean();
      expect(stored).toMatchObject({
        studentUserId,
        advisorUserId,
        academicTermId,
        status: "pending",
        requestedHours: 5,
        totalCost: 4400,
        courses: [
          {
            courseCode: repeatedCode,
            creditHours: 2,
            classification: "repeated",
            pricePerHour: 1000,
            subtotal: 2000,
          },
          {
            courseCode: newCode,
            creditHours: 3,
            classification: "new",
            pricePerHour: 800,
            subtotal: 2400,
          },
        ],
      });
      expect(await sideEffectSnapshot()).toEqual(before);
      expect(await ExtraHoursRequest.countDocuments({ studentUserId, status: "pending" })).toBe(1);
    });

    it("rejects probation without inserting a request or mutating related state", async () => {
      const before = await sideEffectSnapshot();
      const beforeCount = await ExtraHoursRequest.countDocuments();

      await expect(
        extraCreditHoursService.createRequest(
          { id: advisorUserId, role: "advisor" },
          {
            studentId: probationStudentUserId,
            courseCodes: [newCode],
            requestedHours: 3,
          },
        ),
      ).rejects.toThrow("Probation students cannot receive extra credit hours.");

      expect(await ExtraHoursRequest.countDocuments()).toBe(beforeCount);
      expect(await sideEffectSnapshot()).toEqual(before);
    });

    it("denies context and create for an Advising Student assigned to another Advisor", async () => {
      const before = await sideEffectSnapshot();
      const beforeCount = await ExtraHoursRequest.countDocuments();

      await expect(
        extraCreditHoursService.getContext(
          { id: advisorUserId, role: "advisor" },
          otherStudentUserId,
        ),
      ).rejects.toMatchObject({
        status: 403,
        message: "This advising student is outside your permitted scope.",
      });

      await expect(
        extraCreditHoursService.createRequest(
          { id: advisorUserId, role: "advisor" },
          {
            studentId: otherStudentUserId,
            courseCodes: [newCode],
            requestedHours: 3,
          },
        ),
      ).rejects.toMatchObject({
        status: 403,
        message: "This advising student is outside your permitted scope.",
      });

      expect(await ExtraHoursRequest.countDocuments()).toBe(beforeCount);
      expect(await sideEffectSnapshot()).toEqual(before);
    });

    it("allows context for the Advisor's own assigned Advising Student", async () => {
      const context = await extraCreditHoursService.getContext(
        { id: advisorUserId, role: "advisor" },
        studentUserId,
      );
      expect(context.studentId).toBe(studentUserId);
      expect(context.blockedReason).toBeNull();
    });
  },
);
