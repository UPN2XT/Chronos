import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { courseService } from "../courses/service.js";
import { CourseOffering } from "../offerings/model.js";
import { createOffering, getTermOfferings } from "../offerings/service.js";
import { termService } from "../terms/service.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "./model.js";
import { calendarService } from "./calendar-service.js";
import { assignStandardScheduleGroup, ScheduleAssignmentError } from "./service.js";
import { createStandardScheduleTemplate } from "./standard-template-creation.js";
import { updateStandardScheduleTemplate } from "./standard-template-service.js";
import { initializeScheduleSeatAccounting } from "../offerings/initialize-seat-accounting.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Standard group assignment transactions",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_assignment_test_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        CourseOffering.init(),
        ScheduleWorkflow.init(),
        StandardScheduleTemplate.init(),
        StudentSchedule.init(),
        StudentProfile.init(),
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_assignment_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    afterEach(() => vi.restoreAllMocks());

    let nextYear = 2200;
    let nextStudent = 30000;
    async function createStudent(academicTermId: string) {
      const user = await AccountIdentity.create({
        name: "Normal Student",
        email: `student-${nextStudent}@student.chronos.example`,
        role: "normal-student",
        active: true,
      });
      await StudentProfile.create({
        userId: user._id.toString(),
        studentId: `64-${nextStudent++}`,
        faculty: "MET",
        major: "CS",
        currentSemester: 6,
        academicStanding: "good-academic-standing",
        currentAcademicTermId: academicTermId,
      });
      return user._id.toString();
    }
    async function fixture(maximumCapacity = 1) {
      const year = nextYear++;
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
      const courseCode = `ASSIGN-${randomUUID().slice(0, 8)}`;
      await courseService.createCourse({
        code: courseCode,
        name: "Assignment integration course",
        creditHours: 2,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [6],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
      });
      await createOffering({
        academicTermId: term.id,
        courseCode,
        instructors: ["Dr. Seat"],
        eligibleGroups: [{ major: "CS", semester: 6 }],
        published: true,
        slots: [
          {
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "08:30",
            endTime: "10:00",
            room: "C1",
            maximumCapacity,
          },
        ],
      });
      const assignments = [{ courseCode, offeringRevision: 1, slotIds: ["lecture-1-1"] }];
      await createStandardScheduleTemplate({
        academicTermId: term.id,
        major: "CS",
        semester: 6,
        groupNumber: "1",
        assignments,
      });
      return { academicTermId: term.id, courseCode, assignments };
    }

    it("assigns validation evidence and makes the processed schedule readable", async () => {
      const data = await fixture();
      const studentUserId = await createStudent(data.academicTermId);

      const assigned = await assignStandardScheduleGroup(
        studentUserId,
        data.academicTermId,
        "1",
        "coordinator-1",
      );
      expect(assigned?.validation).toMatchObject({
        revision: 1,
        checkedBy: "coordinator-1",
        blockingIssues: [],
      });
      expect(assigned?.validation?.checkedAt).toBeInstanceOf(Date);
      const retried = await assignStandardScheduleGroup(
        studentUserId,
        data.academicTermId,
        "1",
        "coordinator-1",
      );
      expect(retried?.revision).toBe(1);
      expect(
        (
          await ScheduleWorkflow.findOne({
            studentUserId,
            academicTermId: data.academicTermId,
          }).lean()
        )?.actions,
      ).toHaveLength(1);

      const weekly = await calendarService.getWeeklySchedule(
        {
          id: studentUserId,
          name: "Normal Student",
          email: "student@student.chronos.example",
          role: "normal-student",
        },
        studentUserId,
      );
      expect(weekly.availability).toBe("available");
      expect(weekly.schedule).toMatchObject({
        stage: "processed",
        sessions: [{ courseCode: data.courseCode }],
      });
      await expect(
        updateStandardScheduleTemplate({
          academicTermId: data.academicTermId,
          major: "CS",
          semester: 6,
          groupNumber: "1",
          assignments: data.assignments,
        }),
      ).rejects.toMatchObject({ status: 409 });
      const afterRejectedEdit = await calendarService.getWeeklySchedule(
        {
          id: studentUserId,
          name: "Normal Student",
          email: "student@student.chronos.example",
          role: "normal-student",
        },
        studentUserId,
      );
      expect(afterRejectedEdit.availability).toBe("available");
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]?.slots[0]
          ?.assignedStudentCount,
      ).toBe(1);
    });

    it("reserves the last seat for only one concurrent assignment", async () => {
      const data = await fixture(1);
      const studentIds = [
        await createStudent(data.academicTermId),
        await createStudent(data.academicTermId),
      ];

      const results = await Promise.allSettled(
        studentIds.map((id) =>
          assignStandardScheduleGroup(id, data.academicTermId, "1", "coordinator-1"),
        ),
      );
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((result) => result.status === "rejected");
      expect(rejected).toMatchObject({
        status: "rejected",
        reason: expect.any(ScheduleAssignmentError),
      });
      expect((rejected as PromiseRejectedResult).reason.status).toBe(409);
      expect(await StudentSchedule.countDocuments({ academicTermId: data.academicTermId })).toBe(1);
      expect(await ScheduleWorkflow.countDocuments({ academicTermId: data.academicTermId })).toBe(
        1,
      );
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]?.slots[0]
          ?.assignedStudentCount,
      ).toBe(1);
    });

    it("rolls back the reserved seat if schedule persistence fails", async () => {
      const data = await fixture(1);
      const studentUserId = await createStudent(data.academicTermId);
      vi.spyOn(StudentSchedule, "findOneAndUpdate").mockRejectedValue(
        new Error("injected schedule failure"),
      );

      await expect(
        assignStandardScheduleGroup(studentUserId, data.academicTermId, "1", "coordinator-1"),
      ).rejects.toThrow("injected schedule failure");
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]?.slots[0]
          ?.assignedStudentCount,
      ).toBe(0);
      expect(await StudentSchedule.countDocuments({ academicTermId: data.academicTermId })).toBe(0);
      expect(await ScheduleWorkflow.countDocuments({ academicTermId: data.academicTermId })).toBe(
        0,
      );
    });

    it("backfills legacy counters before reads and permits reassignment without losing seats", async () => {
      const data = await fixture(2);
      const studentUserId = await createStudent(data.academicTermId);
      const offering = await CourseOffering.findOne({
        academicTermId: data.academicTermId,
        courseCode: data.courseCode,
      });
      const oldSlot = offering!.slots[0]!;
      offering!.slots.push({
        ...oldSlot.toObject(),
        id: "lecture-2-1",
        groupNumber: "2",
        day: 2,
        room: "C2",
      });
      await offering!.save();
      const nextAssignments = [
        { courseCode: data.courseCode, offeringRevision: 1, slotIds: ["lecture-2-1"] },
      ];
      await createStandardScheduleTemplate({
        academicTermId: data.academicTermId,
        major: "CS",
        semester: 6,
        groupNumber: "2",
        assignments: nextAssignments,
      });
      const template = await StandardScheduleTemplate.findOne({
        academicTermId: data.academicTermId,
        groupNumber: "1",
      });
      await StudentSchedule.create({
        studentUserId,
        academicTermId: data.academicTermId,
        kind: "standard",
        revision: 1,
        standardTemplateId: template!._id.toString(),
        groupNumber: "1",
        requiredCourseCodes: [data.courseCode],
        assignments: data.assignments,
      });
      // Simulate a pre-upgrade term lock and the old writer's zero-count record.
      await mongoose
        .model("OfferingTermMutation")
        .updateOne({ _id: data.academicTermId }, { $unset: { seatAccountingVersion: 1 } });
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]?.slots[0]
          ?.assignedStudentCount,
      ).toBe(0);
      await initializeScheduleSeatAccounting();
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]?.slots[0]
          ?.assignedStudentCount,
      ).toBe(1);
      const reassigned = await assignStandardScheduleGroup(
        studentUserId,
        data.academicTermId,
        "2",
        "coordinator-1",
      );
      expect(reassigned?.revision).toBe(2);
      const slots = (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]!.slots;
      expect(slots.map((slot) => slot.assignedStudentCount)).toEqual([0, 1]);
      await initializeScheduleSeatAccounting();
      expect(
        (await getTermOfferings(data.academicTermId, [data.courseCode]))[0]!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual([0, 1]);
    });
  },
);
