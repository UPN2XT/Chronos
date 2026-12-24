import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudentFixture } from "../accounts/test-support.js";
import {
  countMandatoryCourseRemovalRequests,
  createAcademicCourseRecordFixture,
  createApprovedMandatoryRemovalFixture,
} from "../advising/test-support.js";
import { courseService } from "../courses/service.js";
import {
  createOffering,
  getTermOfferings,
  moveScheduleGroupSeats,
  withOfferingMutation,
} from "../offerings/service.js";
import { termService } from "../terms/service.js";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { DraftCourseRemovalError, removeAdvisingDraftCourse } from "./draft-course-removal.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "./model.js";
import { createStandardTemplateFixture, initScheduleFixtureModels } from "./test-support.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Remove a non-mandatory course from an advising draft",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it72_test_${randomUUID().replaceAll("-", "")}`;
    let academicTermId = "";
    let server: Server | undefined;
    let role = "advisor";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await initScheduleFixtureModels();
      const year = 2400 + Math.floor(Math.random() * 500);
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
      const auth = {
        api: {
          getSession: async () =>
            role === "anonymous"
              ? null
              : {
                  user: {
                    id: "staff-http",
                    name: "Staff",
                    email: role.endsWith("student")
                      ? `${role}@student.chronos.example`
                      : `${role}@chronos.example`,
                    role,
                    active: true,
                  },
                },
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
            !/^chronos_it72_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function course(code: string, courseType: "core" | "elective") {
      await courseService.createCourse({
        code,
        name: `${code} fixture`,
        creditHours: 2,
        courseType,
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
      });
      const offering = await createOffering({
        academicTermId,
        courseCode: code,
        instructors: [`Dr. ${code}`],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        published: true,
        slots: [
          {
            component: "lecture",
            groupNumber: "1",
            day: courseType === "core" ? 1 : 2,
            startTime: "08:30",
            endTime: "10:00",
            room: `Room ${code}`,
            maximumCapacity: 30,
          },
        ],
      });
      return offering.slots[0]!.id;
    }

    async function student(
      studentRole: "advising-student" | "normal-student",
      codes: { courseCode: string; slotId: string }[],
      action: "draft" | "ready-for-student-review" | "processed" | "reopened" = "draft",
      kind: "advising" | "standard" = "advising",
    ) {
      const studentUserId = await createStudentFixture({
        name: `Student ${randomUUID().slice(0, 8)}`,
        role: studentRole,
        major: "CS",
        currentAcademicTermId: academicTermId,
      });
      const schedule = await StudentSchedule.create({
        studentUserId,
        academicTermId,
        kind,
        revision: 1,
        requiredCourseCodes: codes.map((item) => item.courseCode),
        assignments: codes.map((item) => ({
          courseCode: item.courseCode,
          offeringRevision: 1,
          slotIds: [item.slotId],
        })),
        validation: {
          revision: 1,
          checkedAt: new Date("2026-02-01T00:00:00.000Z"),
          checkedBy: "staff",
          blockingIssues: [],
        },
      });
      await ScheduleWorkflow.create({
        studentUserId,
        academicTermId,
        actions: [
          {
            action: kind === "standard" ? "schedule-assigned" : action,
            occurredAt: new Date("2026-02-01T00:00:00.000Z"),
            actorUserId: "staff",
            sourceId: schedule._id.toString(),
            revision: 1,
            actorRole: "coordinator",
          },
        ],
      });
      if (codes.length)
        await withOfferingMutation(academicTermId, (session) =>
          moveScheduleGroupSeats({
            academicTermId,
            from: [],
            to: schedule.assignments,
            session,
          }),
        );
      return studentUserId;
    }

    function actor(actorRole: "advisor" | "coordinator" | "administrator" | "advising-student") {
      return { id: `${actorRole}-actor`, role: actorRole };
    }

    async function snapshot(studentUserId: string) {
      const schedule = await StudentSchedule.findOne({ studentUserId }).lean();
      return {
        revision: schedule?.revision,
        requiredCourseCodes: schedule?.requiredCourseCodes,
        assignments: schedule?.assignments.map((assignment) => ({
          courseCode: assignment.courseCode,
          offeringRevision: assignment.offeringRevision,
          slotIds: [...assignment.slotIds],
        })),
      };
    }

    async function counts(code: string) {
      const [offering] = await getTermOfferings(academicTermId, [code]);
      return {
        id: offering?._id.toString() ?? null,
        revision: offering?.revision ?? null,
        published: offering?.published ?? null,
        slotIds: offering?.slots.map((slot) => slot.id) ?? [],
        assigned: offering?.slots.map((slot) => slot.assignedStudentCount) ?? [],
      };
    }

    it("removes one non-mandatory course and leaves everything else in place", async () => {
      const suffix = randomUUID().slice(0, 8);
      const mandatory = `MAND-${suffix}`;
      const elective = `ELEC-${suffix}`;
      const listedOnly = `LIST-${suffix}`;
      const mandatorySlot = await course(mandatory, "core");
      const electiveSlot = await course(elective, "elective");
      const primary = await student("advising-student", [
        { courseCode: mandatory, slotId: mandatorySlot },
        { courseCode: elective, slotId: electiveSlot },
      ]);
      await StudentSchedule.updateOne(
        { studentUserId: primary },
        { $push: { requiredCourseCodes: listedOnly } },
      );
      const other = await student("advising-student", [
        { courseCode: elective, slotId: electiveSlot },
      ]);
      await createAcademicCourseRecordFixture({
        studentUserId: primary,
        courseCode: mandatory.toLowerCase(),
        status: "failed",
        courseName: "Mandatory fixture",
      });
      await createAcademicCourseRecordFixture({
        studentUserId: primary,
        courseCode: elective,
        status: "passed",
        courseName: "Elective fixture",
      });
      const templateId = await createStandardTemplateFixture({
        academicTermId,
        courseCode: mandatory,
        slotId: mandatorySlot,
      });
      const beforeOther = await snapshot(other);
      const beforeTemplate = await StandardScheduleTemplate.findById(templateId).lean();
      const beforeRequests = await countMandatoryCourseRemovalRequests();
      const beforeMandatoryOffering = await counts(mandatory);
      const beforeElectiveOffering = await counts(elective);
      const beforePrimary = await snapshot(primary);

      await expect(
        removeAdvisingDraftCourse(actor("advisor"), primary, mandatory, 1),
      ).rejects.toMatchObject({
        status: 409,
        message: "Mandatory courses cannot be removed from the draft schedule.",
      });
      expect(await snapshot(primary)).toEqual(beforePrimary);

      await expect(
        removeAdvisingDraftCourse(actor("advisor"), primary, "MATH 999", 1),
      ).rejects.toMatchObject({
        status: 404,
        message: "This course is not on the student's draft schedule.",
      });
      await expect(
        removeAdvisingDraftCourse(actor("advisor"), primary, elective, 9),
      ).rejects.toMatchObject({ status: 409 });
      expect(await snapshot(primary)).toEqual(beforePrimary);
      expect(await counts(elective)).toEqual(beforeElectiveOffering);

      const withoutListed = await removeAdvisingDraftCourse(
        actor("advisor"),
        primary,
        listedOnly,
        1,
      );
      expect(withoutListed.schedule?.revision).toBe(2);
      expect(withoutListed.schedule?.courses?.map((item) => item.courseCode)).toEqual([
        mandatory,
        elective,
      ]);
      expect(
        withoutListed.schedule?.courses?.find((item) => item.courseCode === mandatory)?.mandatory,
      ).toBe(true);
      expect(
        withoutListed.schedule?.courses?.find((item) => item.courseCode === elective)?.mandatory,
      ).toBe(false);

      const removed = await removeAdvisingDraftCourse(actor("coordinator"), primary, elective, 2);
      expect(removed.schedule?.courses?.map((item) => item.courseCode)).toEqual([mandatory]);
      const afterPrimary = await snapshot(primary);
      expect(afterPrimary.revision).toBe(3);
      expect(afterPrimary.requiredCourseCodes).toEqual([mandatory]);
      expect(afterPrimary.assignments).toEqual([
        { courseCode: mandatory, offeringRevision: 1, slotIds: [mandatorySlot] },
      ]);
      expect(await snapshot(other)).toEqual(beforeOther);
      expect(await StandardScheduleTemplate.findById(templateId).lean()).toMatchObject({
        assignments: beforeTemplate?.assignments,
        published: beforeTemplate?.published,
      });
      expect(await countMandatoryCourseRemovalRequests()).toBe(beforeRequests);
      expect(await counts(mandatory)).toEqual(beforeMandatoryOffering);
      const electiveOffering = await counts(elective);
      expect(electiveOffering.id).toBe(beforeElectiveOffering.id);
      expect(electiveOffering.revision).toBe(beforeElectiveOffering.revision);
      expect(electiveOffering.published).toBe(true);
      expect(electiveOffering.slotIds).toEqual(beforeElectiveOffering.slotIds);
      expect(electiveOffering.assigned).toEqual([1]);
      const [catalogueMandatory, catalogueElective] = await Promise.all([
        courseService.getCoursesByCodes([mandatory]),
        courseService.getCoursesByCodes([elective]),
      ]);
      expect(catalogueMandatory).toHaveLength(1);
      expect(catalogueElective).toHaveLength(1);
      const workflow = await ScheduleWorkflow.findOne({ studentUserId: primary }).lean();
      expect(workflow?.actions).toHaveLength(1);

      await expect(
        removeAdvisingDraftCourse(actor("advisor"), primary, elective, 2),
      ).rejects.toBeInstanceOf(DraftCourseRemovalError);
      expect(await snapshot(primary)).toEqual(afterPrimary);
    });

    it("rejects non-draft schedules, missing records, and roles that cannot edit", async () => {
      const suffix = randomUUID().slice(0, 8);
      const elective = `KEEP-${suffix}`;
      const slotId = await course(elective, "elective");
      const reviewReady = await student(
        "advising-student",
        [{ courseCode: elective, slotId }],
        "ready-for-student-review",
      );
      const processed = await student(
        "advising-student",
        [{ courseCode: elective, slotId }],
        "processed",
      );
      const reopened = await student(
        "advising-student",
        [{ courseCode: elective, slotId }],
        "reopened",
      );
      const missingSchedule = await createStudentFixture({
        name: "No schedule",
        currentAcademicTermId: academicTermId,
      });
      const normal = await student(
        "normal-student",
        [{ courseCode: elective, slotId }],
        "draft",
        "standard",
      );
      const beforeReview = await snapshot(reviewReady);
      const beforeProcessed = await snapshot(processed);

      await expect(
        removeAdvisingDraftCourse(actor("advisor"), reviewReady, elective, 1),
      ).rejects.toMatchObject({
        status: 409,
        message: "Only a draft advising schedule can be changed.",
      });
      await expect(
        removeAdvisingDraftCourse(actor("coordinator"), processed, elective, 1),
      ).rejects.toMatchObject({ status: 409 });
      expect(await snapshot(reviewReady)).toEqual(beforeReview);
      expect(await snapshot(processed)).toEqual(beforeProcessed);
      await expect(
        removeAdvisingDraftCourse(actor("advisor"), missingSchedule, elective, 1),
      ).rejects.toMatchObject({
        status: 404,
        message: "No draft schedule exists for this advising student.",
      });
      await expect(
        removeAdvisingDraftCourse(actor("advisor"), "507f1f77bcf86cd799439099", elective, 1),
      ).rejects.toMatchObject({ status: 404, message: "Advising student not found." });
      await expect(
        removeAdvisingDraftCourse(actor("coordinator"), normal, elective, 1),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        removeAdvisingDraftCourse(actor("administrator"), reopened, elective, 1),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        removeAdvisingDraftCourse(actor("advising-student"), reopened, elective, 1),
      ).rejects.toMatchObject({ status: 403 });

      const removed = await removeAdvisingDraftCourse(actor("advisor"), reopened, elective, 1);
      expect(removed.schedule?.stage).toBe("draft");
      expect(removed.schedule?.courses).toEqual([]);
      expect((await snapshot(reopened)).assignments).toEqual([]);
    });

    it("treats a failed course with an approved removal as non-mandatory", async () => {
      const suffix = randomUUID().slice(0, 8);
      const code = `APPR-${suffix}`;
      const slotId = await course(code, "core");
      const studentUserId = await student("advising-student", [{ courseCode: code, slotId }]);
      await createAcademicCourseRecordFixture({
        studentUserId,
        courseCode: code,
        status: "failed",
      });
      await createApprovedMandatoryRemovalFixture({ studentUserId, courseCode: code });
      const beforeRequests = await countMandatoryCourseRemovalRequests();
      const removed = await removeAdvisingDraftCourse(actor("coordinator"), studentUserId, code, 1);
      expect(removed.schedule?.courses).toEqual([]);
      expect(await countMandatoryCourseRemovalRequests()).toBe(beforeRequests);
    });

    it("exposes advisor and coordinator removal over HTTP and rejects everyone else", async () => {
      const suffix = randomUUID().slice(0, 8);
      const code = `HTTP-${suffix}`;
      const slotId = await course(code, "elective");
      const advisorStudent = await student("advising-student", [{ courseCode: code, slotId }]);
      const coordinatorStudent = await student("advising-student", [{ courseCode: code, slotId }]);
      const base = `http://127.0.0.1:${(server!.address() as { port: number }).port}/api/schedules/students`;
      async function call(nextRole: string, studentUserId: string, courseCode = code) {
        role = nextRole;
        return fetch(`${base}/${studentUserId}/draft-courses/${encodeURIComponent(courseCode)}`, {
          method: "DELETE",
          headers: { origin: "http://localhost:5173", "content-type": "application/json" },
          body: JSON.stringify({ expectedRevision: 1 }),
        });
      }

      role = "advisor";
      expect((await call("administrator", advisorStudent)).status).toBe(403);
      expect((await call("normal-student", advisorStudent)).status).toBe(403);
      expect((await call("advising-student", advisorStudent)).status).toBe(403);
      expect((await call("advisor", "not-an-id")).status).toBe(400);
      expect((await call("coordinator", advisorStudent, "bad code!")).status).toBe(400);
      role = "anonymous";
      const unauthenticated = await fetch(
        `${base}/${advisorStudent}/draft-courses/${encodeURIComponent(code)}`,
        {
          method: "DELETE",
          headers: { origin: "http://localhost:5173", "content-type": "application/json" },
        },
      );
      expect(unauthenticated.status).toBe(401);

      const advisorResponse = await call("advisor", advisorStudent);
      expect(advisorResponse.status).toBe(200);
      expect((await advisorResponse.json()).schedule.courses).toEqual([]);
      const coordinatorResponse = await call("coordinator", coordinatorStudent);
      expect(coordinatorResponse.status).toBe(200);
      expect((await coordinatorResponse.json()).schedule.revision).toBe(2);
      expect(await snapshot(advisorStudent)).toMatchObject({ assignments: [] });
      expect(await snapshot(coordinatorStudent)).toMatchObject({ assignments: [] });
    });
  },
);
