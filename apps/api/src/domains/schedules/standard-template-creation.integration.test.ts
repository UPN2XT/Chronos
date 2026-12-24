import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { courseService } from "../courses/service.js";
import { termService } from "../terms/service.js";
import { createOffering, getTermOfferings } from "../offerings/service.js";
import { StandardScheduleTemplate, StudentSchedule } from "./model.js";
import { createStandardScheduleTemplate } from "./standard-template-creation.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Template creation MongoDB transactions",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_creation_test_${randomUUID().replaceAll("-", "")}`;
    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await StandardScheduleTemplate.init();
      await StudentSchedule.init();
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_creation_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });
    let nextYear = 2100;
    async function fixture() {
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
      const code = `CREATE-${randomUUID().slice(0, 8)}`;
      await courseService.createCourse({
        code,
        name: "Template course",
        creditHours: 3,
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
        courseCode: code,
        instructors: ["Dr. Template"],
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
            maximumCapacity: 100,
          },
        ],
      });
      return {
        academicTermId: term.id,
        major: "CS" as const,
        semester: 6,
        groupNumber: "2",
        assignments: [{ courseCode: code, offeringRevision: 1, slotIds: ["lecture-1-1"] }],
      };
    }
    it("allows only one of two concurrent creations for the same compound key", async () => {
      const input = await fixture();
      const results = await Promise.allSettled([
        createStandardScheduleTemplate(input),
        createStandardScheduleTemplate(input),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.find((result) => result.status === "rejected")).toMatchObject({
        status: "rejected",
        reason: { status: 409 },
      });
      expect(
        await StandardScheduleTemplate.countDocuments({
          academicTermId: input.academicTermId,
          major: "CS",
          semester: 6,
          groupNumber: "2",
        }),
      ).toBe(1);
    });
    it("does not leave a template behind when academic validation fails", async () => {
      const input = await fixture();
      await expect(
        createStandardScheduleTemplate({
          ...input,
          assignments: [{ ...input.assignments[0]!, slotIds: ["missing"] }],
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        await StandardScheduleTemplate.countDocuments({ academicTermId: input.academicTermId }),
      ).toBe(0);
    });
    it("creates a published template while retaining available seats and student schedules", async () => {
      const input = await fixture();
      const before = await getTermOfferings(input.academicTermId, [
        input.assignments[0]!.courseCode,
      ]);
      const result = await createStandardScheduleTemplate(input);
      expect(result).toMatchObject({ ...input, published: true });
      expect(
        await getTermOfferings(input.academicTermId, [input.assignments[0]!.courseCode]),
      ).toEqual(before);
      expect(await StudentSchedule.countDocuments({ academicTermId: input.academicTermId })).toBe(
        0,
      );
      const stored = await StandardScheduleTemplate.findById(result.id).lean();
      expect(stored?.createdAt).toBeInstanceOf(Date);
    });
  },
);
