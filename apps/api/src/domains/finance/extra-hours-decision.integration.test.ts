import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStudentDetails } from "../accounts/service.js";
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
  "Extra-hours decision persistence",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it87_test_${randomUUID().replaceAll("-", "")}`;
    let academicTermId = "";
    let advisorUserId = "";
    let coordinatorUserId = "";
    let studentUserId = "";
    let studentId = "";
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
      coordinatorUserId = await createAdvisorFixture("Coordinator", { role: "coordinator" });
      studentUserId = await createStudentFixture({
        name: "Student",
        assignedAdvisorId: advisorUserId,
        currentAcademicTermId: academicTermId,
      });
      studentId = (await getStudentDetails(studentUserId))?.studentId ?? "";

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
            room: "TEST87",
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
        confirmedAt: new Date("2026-01-03T00:00:00.000Z"),
      });
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it87_test_[a-f\d]{32}$/.test(mongoose.connection.name)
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

    function coordinator() {
      return { id: coordinatorUserId, role: "coordinator" };
    }

    async function createPending(courseCode: string, requestedHours: number) {
      return extraCreditHoursService.createRequest(
        { id: advisorUserId, role: "advisor" },
        { studentId: studentUserId, courseCodes: [courseCode], requestedHours },
      );
    }

    it("persists one approval or rejection and does not settle, charge, or schedule it", async () => {
      expect(studentId).toMatch(/^\d{2}-\d{4,5}$/);
      const before = await sideEffectSnapshot();
      expect(before.charges).toHaveLength(1);
      expect(before.wallet).toHaveLength(1);

      const approved = await createPending(newCode, 3);
      const approval = await extraCreditHoursService.decideRequest(coordinator(), approved.id, {
        decision: "approved",
        responseNote: "  Eligibility and cost confirmed.  ",
      });
      const approvedDoc = await ExtraHoursRequest.findById(approved.id).lean();
      expect(approval).toMatchObject({
        status: "awaiting-payment-choice",
        decision: "approved",
        responseNote: "Eligibility and cost confirmed.",
        settlementOption: null,
        settlementStatus: null,
      });
      expect(approvedDoc).toMatchObject({
        status: "awaiting-payment-choice",
        responseNote: "Eligibility and cost confirmed.",
        totalCost: 2400,
        deferredChargeId: null,
      });
      expect(approvedDoc?.approvedAt).toBeInstanceOf(Date);
      expect(approvedDoc?.decidedAt).toBeInstanceOf(Date);
      expect(approvedDoc?.activatedAt ?? null).toBeNull();
      expect(approvedDoc?.activeCourseCodes ?? []).toEqual([]);

      const rejected = await createPending(repeatedCode, 2);
      await extraCreditHoursService.decideRequest(coordinator(), rejected.id, {
        decision: "rejected",
        responseNote: "The request is not approved.",
      });
      const rejectedDoc = await ExtraHoursRequest.findById(rejected.id).lean();
      expect(rejectedDoc).toMatchObject({
        status: "rejected",
        responseNote: "The request is not approved.",
        deferredChargeId: null,
      });
      expect(rejectedDoc?.approvedAt ?? null).toBeNull();

      await expect(
        extraCreditHoursService.decideRequest(coordinator(), approved.id, {
          decision: "rejected",
          responseNote: "Change the approval.",
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await ExtraHoursRequest.findById(approved.id).lean())?.status).toBe(
        "awaiting-payment-choice",
      );

      const raced = await createPending(newCode, 3);
      const racedResults = await Promise.allSettled([
        extraCreditHoursService.decideRequest(coordinator(), raced.id, {
          decision: "approved",
          responseNote: "Approve once.",
        }),
        extraCreditHoursService.decideRequest(coordinator(), raced.id, {
          decision: "rejected",
          responseNote: "Reject once.",
        }),
      ]);
      expect(racedResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const loser = racedResults.find((result) => result.status === "rejected");
      expect(loser?.status === "rejected" && loser.reason).toMatchObject({ status: 409 });
      const racedDoc = await ExtraHoursRequest.findById(raced.id).lean();
      expect(["awaiting-payment-choice", "rejected"]).toContain(racedDoc?.status);
      expect(["Approve once.", "Reject once."]).toContain(racedDoc?.responseNote);

      const withdrawRace = await createPending(newCode, 3);
      const withdrawRaceResults = await Promise.allSettled([
        extraCreditHoursService.decideRequest(coordinator(), withdrawRace.id, {
          decision: "approved",
          responseNote: "Coordinator approval race.",
        }),
        extraCreditHoursService.withdrawRequest(
          { id: advisorUserId, role: "advisor" },
          withdrawRace.id,
        ),
      ]);
      expect(withdrawRaceResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const withdrawRaceDoc = await ExtraHoursRequest.findById(withdrawRace.id).lean();
      expect(["withdrawn", "awaiting-payment-choice"]).toContain(withdrawRaceDoc?.status);
      if (withdrawRaceDoc?.status === "withdrawn") {
        expect(withdrawRaceDoc.withdrawnByUserId).toBe(advisorUserId);
        expect(withdrawRaceDoc.approvedAt ?? null).toBeNull();
      } else {
        expect(withdrawRaceDoc?.approvedAt).toBeInstanceOf(Date);
        expect(withdrawRaceDoc?.withdrawnAt ?? null).toBeNull();
      }

      const stale = await createPending(newCode, 3);
      await createAcademicCourseRecordFixture({
        studentUserId,
        courseCode: newCode.toLowerCase(),
        status: "failed",
      });
      await expect(
        extraCreditHoursService.decideRequest(coordinator(), stale.id, {
          decision: "approved",
          responseNote: "The history changed.",
        }),
      ).rejects.toMatchObject({ status: 409, message: /itemized cost/ });
      expect((await ExtraHoursRequest.findById(stale.id).lean())?.status).toBe("pending");

      const approvedResults = await extraCreditHoursService.searchByStudentId(studentId, {
        decision: "approved",
      });
      const rejectedResults = await extraCreditHoursService.searchByStudentId(studentId, {
        decision: "rejected",
      });
      expect(approvedResults.some((result) => result.id === approved.id)).toBe(true);
      expect(
        approvedResults.find((result) => result.id === approved.id)?.settlementOption,
      ).toBeNull();
      expect(rejectedResults.map((result) => result.id)).toContain(rejected.id);
      expect(rejectedResults.every((result) => result.decision === "rejected")).toBe(true);
      expect(await sideEffectSnapshot()).toEqual(before);
    });
  },
);
