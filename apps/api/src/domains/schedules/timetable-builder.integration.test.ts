import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createStudentFixture } from "../accounts/test-support.js";
import { AcademicCourseRecord } from "../advising/model.js";
import { SchedulingPreferences } from "../advising/preferences-model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { AcademicTerm } from "../terms/model.js";
import type { CurrentAccount } from "../accounts/service.js";
import { calendarService } from "./calendar-service.js";
import { assignAdvisingDraftCourseSlots } from "./draft-course-assignment.js";
import { StudentSchedule } from "./model.js";
import { markAdvisingScheduleReady } from "./review-ready.js";
import { initScheduleFixtureModels } from "./test-support.js";
import { applyAdvisingTimetable, previewAdvisingTimetable } from "./timetable-builder-service.js";

const advisor: CurrentAccount = {
  id: "advisor",
  role: "advisor",
  name: "Fictional Advisor",
  email: "advisor@chronos.example",
};
const coordinator: CurrentAccount = { ...advisor, role: "coordinator" };
const dbName = `chronos_builder_test_${randomUUID().replaceAll("-", "")}`;

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "automatic timetable builder in a replica set",
  () => {
    let termId: string;
    let courseNumber = 850;
    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName });
      await initScheduleFixtureModels();
      termId = (
        await AcademicTerm.create({
          name: "Fictional Winter",
          academicYear: "2876/2877",
          season: "winter",
          startsAt: new Date("2876-01-01"),
          endsAt: new Date("2876-05-01"),
          teachingStartsAt: new Date("2876-01-10"),
          teachingEndsAt: new Date("2876-04-20"),
          advisingDeadline: new Date("2876-01-05"),
          swapDeadline: new Date("2876-01-20"),
        })
      ).id;
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    });

    async function fixture() {
      const codes = [`CSEN ${++courseNumber}`, `CSEN ${++courseNumber}`];
      const [networks, database] = await Promise.all(
        codes.map(async (code, index) => {
          const component = index === 0 ? "tutorial" : "lab";
          await Course.create({
            code,
            name: index === 0 ? "Fictional Networks" : "Fictional Databases",
            courseType: "core",
            faculty: "MET",
            majors: ["CS"],
            recommendedSemesters: [5],
            offeringSeasons: ["winter"],
            creditHours: 4,
            requiredSessions: {
              lecture: 0,
              tutorial: Number(index === 0),
              lab: Number(index === 1),
            },
          });
          return CourseOffering.create({
            academicTermId: termId,
            courseCode: code,
            published: true,
            revision: 1,
            eligibleGroups: [{ major: "CS", semester: 5 }],
            slots: (index === 0 ? [2, 3, 4] : [2]).map((day, groupIndex) => ({
              id: `slot-${day}`,
              component,
              groupNumber: String(groupIndex + 1),
              sessionNumber: 1,
              day,
              startTime: "10:00",
              endTime: "12:00",
              room: index === 0 ? "Network Lab" : "Database Lab",
              maximumCapacity: 1,
              assignedStudentCount: 0,
            })),
          });
        }),
      );
      async function student() {
        const id = await createStudentFixture({
          name: "Fictional Advisee",
          major: "CS",
          currentAcademicTermId: termId,
        });
        await StudentSchedule.create({
          studentUserId: id,
          academicTermId: termId,
          kind: "advising",
          revision: 1,
          assignments: codes.map((courseCode) => ({
            courseCode,
            offeringRevision: 1,
            slotIds: [],
          })),
        });
        return id;
      }
      return { networks: networks!, database: database!, student };
    }

    async function preview(id: string) {
      const result = await previewAdvisingTimetable(advisor, id);
      expect(result.status).toBe("ready");
      if (result.status !== "ready") throw new Error(result.issues.join(" "));
      return result;
    }

    it("previews without writes, repairs a clash, reallocates seats and supports release", async () => {
      const f = await fixture();
      const id = await f.student();
      await assignAdvisingDraftCourseSlots(advisor, id, f.networks.courseCode, {
        expectedRevision: 1,
        offeringRevision: 1,
        slotIds: ["slot-2"],
      });
      await SchedulingPreferences.create({
        studentUserId: id,
        academicTermId: termId,
        revision: 1,
        preferences: [{ kind: "day-off", day: 4 }],
      });
      const { apply, sessions, movedSessions, preferences } = await preview(id);
      expect(sessions.map(({ day }) => day)).toEqual([2, 3]);
      expect(movedSessions).toMatchObject([{ day: 2, courseCode: f.networks.courseCode }]);
      expect(preferences).toEqual([{ label: "Thursday off", met: true }]);
      expect(await StudentSchedule.findOne({ studentUserId: id })).toMatchObject({ revision: 2 });
      expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
        0,
      );

      const updated = await applyAdvisingTimetable(coordinator, id, apply);
      expect(updated.schedule).toMatchObject({
        revision: 3,
        stage: "draft",
        blockingIssues: [],
        sessions,
      });
      expect(
        (await CourseOffering.findById(f.networks.id))!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual([0, 1, 0]);
      expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
        1,
      );
      const student = {
        id,
        name: "Fictional Advisee",
        email: "student@student.chronos.example",
        role: "advising-student" as const,
      };
      expect((await calendarService.getWeeklySchedule(student, id)).availability).toBe(
        "not-released",
      );
      await markAdvisingScheduleReady(advisor, id, 3);
      expect((await calendarService.getWeeklySchedule(student, id)).schedule?.stage).toBe(
        "review-ready",
      );
      await expect(applyAdvisingTimetable(advisor, id, apply)).rejects.toMatchObject({
        status: 409,
      });
    });

    it("rejects concurrent final-seat applies and preserves the losing draft and all counters", async () => {
      const f = await fixture();
      const students = [await f.student(), await f.student()];
      const previews = await Promise.all(students.map(preview));
      const results = await Promise.allSettled(
        students.map((id, index) => applyAdvisingTimetable(advisor, id, previews[index]!.apply)),
      );
      expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
      const losingId = students[results.findIndex((result) => result.status === "rejected")]!;
      expect(await StudentSchedule.findOne({ studentUserId: losingId })).toMatchObject({
        revision: 1,
        assignments: [{ slotIds: [] }, { slotIds: [] }],
      });
      expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
        1,
      );
      expect(
        (await CourseOffering.findById(f.networks.id))!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual([0, 1, 0]);
    });

    it("rolls back seat changes if the conditional draft write fails", async () => {
      const f = await fixture();
      const id = await f.student();
      const { apply } = await preview(id);
      const update = vi
        .spyOn(StudentSchedule, "updateOne")
        .mockRejectedValueOnce(new Error("fixture write failed"));
      try {
        await expect(applyAdvisingTimetable(advisor, id, apply)).rejects.toThrow(
          "fixture write failed",
        );
      } finally {
        update.mockRestore();
      }
      expect(await StudentSchedule.findOne({ studentUserId: id })).toMatchObject({ revision: 1 });
      expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
        0,
      );
      expect(
        (await CourseOffering.findById(f.networks.id))!.slots.every(
          ({ assignedStudentCount }) => assignedStudentCount === 0,
        ),
      ).toBe(true);
    });

    it("rejects changed draft, offering and course selection before claiming seats", async () => {
      const f = await fixture();
      const id = await f.student();
      const { apply } = await preview(id);
      await expect(
        applyAdvisingTimetable(advisor, id, { ...apply, expectedRevision: 5 }),
      ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("draft changed") });
      await expect(
        applyAdvisingTimetable(advisor, id, { ...apply, assignments: apply.assignments.slice(1) }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("exactly the courses"),
      });
      await CourseOffering.updateOne({ _id: f.database._id }, { $inc: { revision: 1 } });
      await expect(applyAdvisingTimetable(advisor, id, apply)).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("offering has changed"),
      });
      expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
        0,
      );
    });

    it("keeps mandatory courses, prerequisites and credit limits as hard rules", async () => {
      const f = await fixture();
      const id = await f.student();
      const { apply } = await preview(id);
      await AcademicCourseRecord.create({
        studentUserId: id,
        courseCode: "CSEN 999",
        status: "failed",
      });
      await Course.updateOne(
        { code: f.networks.courseCode },
        { $set: { prerequisites: ["CSEN 199"], creditHours: 40 } },
      );
      const blocked = await previewAdvisingTimetable(advisor, id);
      expect(blocked).toMatchObject({
        status: "blocked",
        issues: expect.arrayContaining([
          expect.stringContaining("mandatory course"),
          expect.stringContaining("prerequisite CSEN 199"),
          expect.stringContaining("credit hours"),
        ]),
      });
      await expect(applyAdvisingTimetable(advisor, id, apply)).rejects.toMatchObject({
        status: 409,
      });
      expect(await StudentSchedule.findOne({ studentUserId: id })).toMatchObject({ revision: 1 });
    });

    it("checks the term and deadline again when applying a preview", async () => {
      const f = await fixture();
      const id = await f.student();
      const { apply } = await preview(id);
      await expect(
        applyAdvisingTimetable(advisor, id, {
          ...apply,
          academicTermId: new mongoose.Types.ObjectId().toString(),
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("current term changed"),
      });
      const term = await AcademicTerm.findById(termId).orFail();
      try {
        await AcademicTerm.updateOne({ _id: termId }, { $set: { advisingDeadline: new Date(0) } });
        await expect(previewAdvisingTimetable(advisor, id)).rejects.toMatchObject({
          status: 409,
          message: "The advising deadline has passed.",
        });
        await expect(applyAdvisingTimetable(advisor, id, apply)).rejects.toMatchObject({
          status: 409,
          message: "The advising deadline has passed.",
        });
        expect((await CourseOffering.findById(f.database.id))?.slots[0]?.assignedStudentCount).toBe(
          0,
        );
      } finally {
        await AcademicTerm.updateOne(
          { _id: termId },
          { $set: { advisingDeadline: term.advisingDeadline } },
        );
      }
    });
  },
);
