import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { courseService, getCoursesByCodes } from "../courses/service.js";
import type { ScheduleAction } from "../schedules/contract.js";
import { createStudentScheduleFixture } from "../schedules/test-support.js";
import { inspectAssignments } from "../schedules/validation.js";
import { termService } from "../terms/service.js";
import { CourseOffering } from "./model.js";
import {
  OfferingPublicationBlockedError,
  createOffering,
  getTermOfferings,
  setOfferingPublication,
} from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "course offering publication with MongoDB",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_offering_test_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await CourseOffering.init();
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_offering_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    let nextAcademicYear = 2100;
    async function createTerm() {
      const startYear = nextAcademicYear++;
      const term = await termService.createTerm({
        name: "Winter 2026",
        academicYear: `${startYear}/${startYear + 1}`,
        season: "winter",
        startsAt: "2026-01-01T00:00:00Z",
        endsAt: "2026-04-30T00:00:00Z",
        teachingStartsAt: "2026-01-10T00:00:00Z",
        teachingEndsAt: "2026-04-20T00:00:00Z",
        advisingDeadline: "2026-01-05T00:00:00Z",
        swapDeadline: "2026-01-20T00:00:00Z",
      });
      return term.id;
    }

    async function createCourse() {
      const code = `PUB-${randomUUID().slice(0, 8)}`;
      await courseService.createCourse({
        code,
        name: `Course ${code}`,
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
      });
      return code;
    }

    async function createDraftOffering(academicTermId: string, courseCode: string) {
      return createOffering({
        academicTermId,
        courseCode,
        instructors: ["Dr. Publication"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        published: false,
        slots: [
          {
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "08:30",
            endTime: "10:00",
            room: "H1",
            maximumCapacity: 30,
          },
        ],
      });
    }

    async function createStudentSchedule(
      academicTermId: string,
      courseCode: string,
      actions: readonly ScheduleAction[],
      kind: "advising" | "standard" = "advising",
    ) {
      await createStudentScheduleFixture({ academicTermId, courseCode, actions, kind });
    }

    async function publishedOffering() {
      const academicTermId = await createTerm();
      const courseCode = await createCourse();
      const draft = await createDraftOffering(academicTermId, courseCode);
      await setOfferingPublication(draft.id, true);
      return { academicTermId, courseCode, offeringId: draft.id };
    }

    it("publishes and unpublishes the same offering without touching its content", async () => {
      const academicTermId = await createTerm();
      const courseCode = await createCourse();
      const draft = await createDraftOffering(academicTermId, courseCode);
      const before = await CourseOffering.findById(draft.id).lean();

      const published = await setOfferingPublication(draft.id, true);
      expect(published).toMatchObject({ id: draft.id, published: true, revision: 1 });
      const afterPublish = await CourseOffering.findById(draft.id).lean();
      const content = (offering: typeof before) => ({
        _id: offering?._id.toString(),
        academicTermId: offering?.academicTermId,
        courseCode: offering?.courseCode,
        revision: offering?.revision,
        instructors: offering?.instructors,
        eligibleGroups: offering?.eligibleGroups,
        slots: offering?.slots,
        seedTag: offering?.seedTag,
        createdAt: offering?.createdAt,
      });
      expect(afterPublish?.published).toBe(true);
      expect(content(afterPublish)).toEqual(content(before));

      const unpublished = await setOfferingPublication(draft.id, false);
      expect(unpublished).toMatchObject({ id: draft.id, published: false, revision: 1 });
      const afterUnpublish = await CourseOffering.findById(draft.id).lean();
      expect(afterUnpublish?.published).toBe(false);
      expect(content(afterUnpublish)).toEqual(content(before));
      expect(await CourseOffering.countDocuments({ academicTermId })).toBe(1);
    });

    it.each([
      ["processed advising", ["draft", "ready-for-student-review", "processed"], "advising"],
      ["review-ready advising", ["draft", "ready-for-student-review"], "advising"],
      ["assigned standard (processed)", ["schedule-assigned"], "standard"],
    ] as const)("blocks unpublishing used by a %s schedule", async (_label, actions, kind) => {
      const { academicTermId, courseCode, offeringId } = await publishedOffering();
      await createStudentSchedule(academicTermId, courseCode, actions, kind);
      const before = await CourseOffering.findById(offeringId).lean();

      await expect(setOfferingPublication(offeringId, false)).rejects.toBeInstanceOf(
        OfferingPublicationBlockedError,
      );
      const after = await CourseOffering.findById(offeringId).lean();
      expect(after?.published).toBe(true);
      expect(after?.updatedAt).toEqual(before?.updatedAt);
      expect(after?.revision).toBe(before?.revision);
    });

    it("allows unpublishing when only unreleased or reopened schedules use the course", async () => {
      const { academicTermId, courseCode, offeringId } = await publishedOffering();
      await createStudentSchedule(academicTermId, courseCode, ["draft"]);
      await createStudentSchedule(academicTermId, courseCode, ["processed", "reopened"]);
      await expect(setOfferingPublication(offeringId, false)).resolves.toMatchObject({
        published: false,
      });
    });

    it("ignores processed schedules for another course or another term", async () => {
      const { academicTermId, courseCode, offeringId } = await publishedOffering();
      const otherCourse = await createCourse();
      await createStudentSchedule(academicTermId, otherCourse, ["processed"]);
      await createStudentSchedule(await createTerm(), courseCode, ["processed"]);
      await expect(setOfferingPublication(offeringId, false)).resolves.toMatchObject({
        published: false,
      });
    });

    it("keeps the other term's offering of the same course unchanged", async () => {
      const first = await publishedOffering();
      const otherTerm = await createTerm();
      const other = await createDraftOffering(otherTerm, first.courseCode);
      await setOfferingPublication(other.id, true);

      await setOfferingPublication(first.offeringId, false);
      expect((await CourseOffering.findById(first.offeringId).lean())?.published).toBe(false);
      expect((await CourseOffering.findById(other.id).lean())?.published).toBe(true);
    });

    it("makes only published offerings usable by schedule validation", async () => {
      const { academicTermId, courseCode, offeringId } = await publishedOffering();
      const courses = await getCoursesByCodes([courseCode]);
      expect(courses).toHaveLength(1);
      const assignment = { courseCode, offeringRevision: 1, slotIds: ["lecture-1-1"] };
      const inspect = async () =>
        inspectAssignments(
          academicTermId,
          [courseCode],
          [assignment],
          courses,
          await getTermOfferings(academicTermId, [courseCode]),
        ).issues;

      expect(await inspect()).toEqual([]);
      await setOfferingPublication(offeringId, false);
      expect(await inspect()).toContain(`${courseCode}: offering is unpublished.`);
      await setOfferingPublication(offeringId, true);
      expect(await inspect()).toEqual([]);
    });
  },
);
