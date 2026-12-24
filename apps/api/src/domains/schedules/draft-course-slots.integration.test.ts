import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { termService } from "../terms/service.js";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { ScheduleWorkflow, StudentSchedule } from "./model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Published slots for a chosen advising course",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it75_test_${randomUUID().replaceAll("-", "")}`;
    let server: Server | undefined;
    let advisorId = "";
    let studentId = "";
    let termId = "";
    let otherTermId = "";
    let offeringId = "";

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
      ]);
      const year = 2500 + Math.floor(Math.random() * 400);
      const termInput = {
        name: "Winter",
        academicYear: `${year}/${year + 1}`,
        season: "winter" as const,
        startsAt: "2026-01-01T00:00:00Z",
        endsAt: "2026-04-30T00:00:00Z",
        teachingStartsAt: "2026-01-10T00:00:00Z",
        teachingEndsAt: "2026-04-20T00:00:00Z",
        advisingDeadline: "2026-01-05T00:00:00Z",
        swapDeadline: "2026-01-20T00:00:00Z",
      };
      termId = (await termService.createTerm(termInput)).id;
      otherTermId = (
        await termService.createTerm({
          ...termInput,
          name: "Winter other term",
          academicYear: `${year + 1}/${year + 2}`,
        })
      ).id;
      advisorId = await createAdvisorFixture("Test Advisor");
      studentId = await createStudentFixture({
        name: "Test Advising Student",
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: termId,
      });
      await Course.create({
        code: "CSEN 501",
        name: "Computer Networks",
        creditHours: 4,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
      });
      const schedule = await StudentSchedule.create({
        studentUserId: studentId,
        academicTermId: termId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: ["CSEN 501"],
        assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: [] }],
      });
      await ScheduleWorkflow.create({
        studentUserId: studentId,
        academicTermId: termId,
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
      const offering = await CourseOffering.create({
        academicTermId: termId,
        courseCode: "CSEN 501",
        revision: 1,
        published: false,
        instructors: ["Dr. Networks"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        slots: [
          {
            id: "lecture-1-1",
            component: "lecture",
            groupNumber: "1",
            sessionNumber: 1,
            day: 0,
            startTime: "08:30",
            endTime: "10:30",
            room: "C1.101",
            instructor: "Dr. Networks",
            maximumCapacity: 30,
            assignedStudentCount: 26,
          },
          {
            id: "tutorial-1-1",
            component: "tutorial",
            groupNumber: "1",
            sessionNumber: 1,
            day: 2,
            startTime: "10:30",
            endTime: "12:30",
            room: "C1.102",
            instructor: "Ms. Lee",
            maximumCapacity: 24,
            assignedStudentCount: 24,
          },
        ],
      });
      offeringId = offering._id.toString();

      const auth = {
        api: {
          getSession: async () => ({
            user: {
              id: advisorId,
              name: "Test Advisor",
              email: "advisor@chronos.example",
              role: "advisor",
              active: true,
            },
          }),
        },
      } as unknown as Auth;
      server = createApp(auth).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
    });

    afterAll(async () => {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it75_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function request(courseCode = "CSEN%20501") {
      return fetch(
        `http://127.0.0.1:${(server!.address() as { port: number }).port}/api/schedules/students/${studentId}/draft-courses/${courseCode}/slots`,
      );
    }

    it("requires the chosen offering to be published in the student's selected term", async () => {
      // An offering in a different term does not satisfy the student's current-term selection.
      await CourseOffering.create({
        academicTermId: otherTermId,
        courseCode: "CSEN 501",
        published: true,
        instructors: ["Dr. Networks"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        slots: [],
      });
      expect((await request()).status).toBe(404);

      await CourseOffering.findByIdAndUpdate(offeringId, { $set: { published: true } });
      const response = await request();
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result.academicTermId).toBe(termId);
      expect(result.slots).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ component: "lecture", remainingCapacity: 4 }),
          expect.objectContaining({ component: "tutorial", remainingCapacity: 0 }),
        ]),
      );
    });

    it("normalizes a chosen code and leaves assignments and seat counts unchanged", async () => {
      const before = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
      const offeringBefore = await CourseOffering.findById(offeringId).lean();
      const response = await request("csen%20%20501");
      expect(response.status).toBe(200);
      expect((await response.json()).course.code).toBe("CSEN 501");
      expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(before);
      expect(await CourseOffering.findById(offeringId).lean()).toEqual(offeringBefore);
    });

    it("rejects review-ready schedules and normal-student context", async () => {
      const schedule = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
      await ScheduleWorkflow.updateOne(
        { studentUserId: studentId },
        {
          $push: {
            actions: {
              action: "ready-for-student-review",
              occurredAt: new Date(),
              actorUserId: advisorId,
              actorRole: "advisor",
              sourceId: schedule!._id.toString(),
              revision: schedule!.revision,
            },
          },
        },
      );
      try {
        expect((await request()).status).toBe(409);
      } finally {
        await ScheduleWorkflow.updateOne({ studentUserId: studentId }, { $pop: { actions: 1 } });
      }
      const normalId = await createStudentFixture({
        name: "Test Normal Student",
        role: "normal-student",
        currentAcademicTermId: termId,
      });
      const response = await fetch(
        `http://127.0.0.1:${(server!.address() as { port: number }).port}/api/schedules/students/${normalId}/draft-courses/CSEN%20501/slots`,
      );
      expect(response.status).toBe(400);
    });

    it("does not disclose slots for a course that is not chosen on the draft", async () => {
      expect((await request("CSEN%20502")).status).toBe(409);
    });
  },
);
