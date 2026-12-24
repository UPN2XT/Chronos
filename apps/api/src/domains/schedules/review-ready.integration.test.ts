import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { termService } from "../terms/service.js";
import { ScheduleWorkflow, StudentSchedule } from "./model.js";
import { calendarService } from "./calendar-service.js";
import { markAdvisingScheduleReady } from "./review-ready.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Mark a completed advising schedule Ready for Student Review",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it80_test_${randomUUID().replaceAll("-", "")}`;
    let academicTermId = "";
    let advisorId = "";
    let courseCode = "";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        AccountIdentity.init(),
        StudentProfile.init(),
        Course.init(),
        CourseOffering.init(),
        StudentSchedule.init(),
        ScheduleWorkflow.init(),
        Notification.init(),
      ]);
      const year = 2900 + Math.floor(Math.random() * 100);
      academicTermId = (
        await termService.createTerm({
          name: "Winter",
          academicYear: `${year}/${year + 1}`,
          season: "winter",
          startsAt: "2026-01-01T00:00:00Z",
          endsAt: "2026-04-30T00:00:00Z",
          teachingStartsAt: "2026-01-10T00:00:00Z",
          teachingEndsAt: "2026-04-20T00:00:00Z",
          advisingDeadline: "2026-01-05T00:00:00Z",
          swapDeadline: "2026-01-20T00:00:00Z",
        })
      ).id;
      advisorId = await createAdvisorFixture("Test Advisor");
      courseCode = `TEST80-${randomUUID().slice(0, 8)}`;
      await Course.create({
        code: courseCode,
        name: "Review-ready integration course",
        creditHours: 4,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
      });
      await CourseOffering.create({
        academicTermId,
        courseCode,
        revision: 1,
        published: true,
        instructors: ["Fictional instructor"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        slots: [
          {
            id: "lecture-1",
            component: "lecture",
            groupNumber: "1",
            sessionNumber: 1,
            day: 0,
            startTime: "08:30",
            endTime: "10:00",
            room: "C1.101",
            maximumCapacity: 30,
            assignedStudentCount: 0,
          },
          {
            id: "tutorial-1",
            component: "tutorial",
            groupNumber: "1",
            sessionNumber: 1,
            day: 1,
            startTime: "10:30",
            endTime: "12:00",
            room: "C1.102",
            maximumCapacity: 30,
            assignedStudentCount: 0,
          },
          {
            id: "lab-1",
            component: "lab",
            groupNumber: "1",
            sessionNumber: 1,
            day: 2,
            startTime: "12:30",
            endTime: "14:00",
            room: "C1.103",
            maximumCapacity: 30,
            assignedStudentCount: 0,
          },
        ],
      });
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it80_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.restoreAllMocks();
      }
    });

    async function createSchedule(
      options: { complete?: boolean; validationIssues?: string[] } = {},
    ) {
      const studentId = await createStudentFixture({
        name: "Test Fictional Advising Student",
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: academicTermId,
        assignedAdvisorId: advisorId,
      });
      const complete = options.complete ?? true;
      const schedule = await StudentSchedule.create({
        studentUserId: studentId,
        academicTermId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: [courseCode],
        assignments: [
          {
            courseCode,
            offeringRevision: 1,
            slotIds: complete ? ["lecture-1", "tutorial-1", "lab-1"] : ["lecture-1"],
          },
        ],
        validation: {
          revision: 1,
          checkedAt: new Date(),
          checkedBy: advisorId,
          blockingIssues: options.validationIssues ?? [],
        },
      });
      await ScheduleWorkflow.create({
        studentUserId: studentId,
        academicTermId,
        actions: [
          {
            action: "draft",
            occurredAt: new Date(),
            actorUserId: advisorId,
            actorRole: "advisor",
            sourceId: schedule._id.toString(),
            revision: 1,
          },
        ],
      });
      return { studentId, schedule };
    }

    it.each(["advisor", "coordinator"])(
      "releases a complete, validated schedule for %s and notifies only the student",
      async (role) => {
        const { studentId, schedule } = await createSchedule();
        const result = await markAdvisingScheduleReady(
          {
            id: role === "advisor" ? advisorId : `${role}-1`,
            name: `Test ${role}`,
            email: `${role}@chronos.example`,
            role,
          },
          studentId,
          1,
        );

        expect(result.schedule?.stage).toBe("review-ready");
        expect(result.schedule?.workflow.status).toBe("ready-for-student-review");
        await expect(
          markAdvisingScheduleReady(
            {
              id: role === "advisor" ? advisorId : `${role}-1`,
              name: `Test ${role}`,
              email: `${role}@chronos.example`,
              role,
            },
            studentId,
            1,
          ),
        ).rejects.toMatchObject({ status: 409 });
        expect(
          (await ScheduleWorkflow.findOne({ studentUserId: studentId }).lean())?.actions,
        ).toHaveLength(2);
        expect(
          (await ScheduleWorkflow.findOne({ studentUserId: studentId }).lean())?.actions,
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              action: "ready-for-student-review",
              sourceId: schedule._id.toString(),
              revision: 1,
              actorUserId: role === "advisor" ? advisorId : `${role}-1`,
            }),
          ]),
        );
        expect(
          await Notification.find({
            recipientUserId: studentId,
            type: "schedules.ready-for-review",
            eventId: `schedules:${schedule._id}:ready-for-review:1`,
          }).countDocuments(),
        ).toBe(1);
        const studentView = await calendarService.getWeeklySchedule(
          { id: studentId, role: "advising-student", name: "Student", email: "" },
          studentId,
        );
        expect(studentView.schedule?.stage).toBe("review-ready");
      },
    );

    it("does not release incomplete, blocked or stale drafts", async () => {
      const incomplete = await createSchedule({ complete: false });
      const blocked = await createSchedule({ validationIssues: ["Academic hold."] });
      const valid = await createSchedule();

      for (const fixture of [incomplete, blocked]) {
        await expect(
          markAdvisingScheduleReady(
            { id: advisorId, name: "Advisor", email: "advisor@chronos.example", role: "advisor" },
            fixture.studentId,
            1,
          ),
        ).rejects.toMatchObject({ status: 409 });
      }
      await expect(
        markAdvisingScheduleReady(
          { id: advisorId, name: "Advisor", email: "advisor@chronos.example", role: "advisor" },
          valid.studentId,
          2,
        ),
      ).rejects.toMatchObject({ status: 409 });

      for (const fixture of [incomplete, blocked, valid]) {
        expect(
          (await ScheduleWorkflow.findOne({ studentUserId: fixture.studentId }).lean())?.actions,
        ).toHaveLength(1);
        expect(
          await Notification.countDocuments({
            recipientUserId: fixture.studentId,
            type: "schedules.ready-for-review",
          }),
        ).toBe(0);
      }
    });

    it("rolls back the workflow transition when notification publication fails", async () => {
      const { studentId } = await createSchedule();
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(
        new Error("Test notification storage failure."),
      );
      await expect(
        markAdvisingScheduleReady(
          { id: advisorId, name: "Advisor", email: "advisor@chronos.example", role: "advisor" },
          studentId,
          1,
        ),
      ).rejects.toThrow("Test notification storage failure.");
      expect(
        (await ScheduleWorkflow.findOne({ studentUserId: studentId }).lean())?.actions,
      ).toHaveLength(1);
      expect(
        await Notification.countDocuments({
          recipientUserId: studentId,
          type: "schedules.ready-for-review",
        }),
      ).toBe(0);
      vi.restoreAllMocks();
    });
  },
);
