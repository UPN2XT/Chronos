import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { courseService, getCoursesByCodes } from "../courses/service.js";
import {
  createTermRequestFixtures,
  initRequestFixtureModels,
  readTermRequestFixtures,
} from "../requests/test-support.js";
import { inspectAssignments } from "../schedules/validation.js";
import {
  createStandardTemplateFixture,
  createStudentScheduleFixture,
  initScheduleFixtureModels,
  readTermScheduleReferences,
} from "../schedules/test-support.js";
import { termService } from "../terms/service.js";
import type { CreateTermInput } from "../terms/contract.js";
import { CourseOffering } from "./model.js";
import {
  InvalidOfferingError,
  OfferingReferenceError,
  createOffering,
  deleteOffering,
  duplicateOfferings,
  getOfferingById,
  getTermOfferings,
  setOfferingPublication,
  updateOffering,
} from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "duplicate course offerings from a previous term",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_offering_test_${randomUUID().replaceAll("-", "")}`;
    let academicYearStart = 5200;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        CourseOffering.init(),
        initScheduleFixtureModels(),
        initRequestFixtureModels(),
      ]);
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

    function dates(
      startsAt: string,
    ): Pick<
      CreateTermInput,
      | "startsAt"
      | "endsAt"
      | "teachingStartsAt"
      | "teachingEndsAt"
      | "advisingDeadline"
      | "swapDeadline"
    > {
      const start = new Date(startsAt);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 4);
      const teachingStartsAt = new Date(start);
      teachingStartsAt.setUTCDate(teachingStartsAt.getUTCDate() + 7);
      const teachingEndsAt = new Date(end);
      teachingEndsAt.setUTCDate(teachingEndsAt.getUTCDate() - 7);
      const swapDeadline = new Date(teachingStartsAt);
      swapDeadline.setUTCDate(swapDeadline.getUTCDate() + 7);
      return {
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        teachingStartsAt: teachingStartsAt.toISOString(),
        teachingEndsAt: teachingEndsAt.toISOString(),
        advisingDeadline: teachingStartsAt.toISOString(),
        swapDeadline: swapDeadline.toISOString(),
      };
    }

    async function createTerm(season: CreateTermInput["season"], startsAt: string) {
      const startYear = academicYearStart++;
      return termService.createTerm({
        name: `${season} ${startYear}`,
        academicYear: `${startYear}/${startYear + 1}`,
        season,
        ...dates(startsAt),
      });
    }

    async function createCourse(
      requiredSessions: { lecture: number; tutorial: number; lab: number } = {
        lecture: 1,
        tutorial: 1,
        lab: 1,
      },
    ) {
      const code = `D${randomUUID().slice(0, 8)}`;
      await courseService.createCourse({
        code,
        name: `Course ${code}`,
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter", "spring", "summer"],
        prerequisites: [],
        requiredSessions,
      });
      return code;
    }

    function slot(input: {
      id: string;
      component: "lecture" | "tutorial" | "lab";
      groupNumber: string;
      sessionNumber?: number;
      day: number;
      startTime: string;
      endTime: string;
      room: string;
      instructor?: string | null;
      maximumCapacity: number;
      assignedStudentCount?: number;
    }) {
      return {
        instructor: null,
        sessionNumber: 1,
        assignedStudentCount: 0,
        ...input,
      };
    }

    async function insertOffering(input: {
      academicTermId: string;
      courseCode: string;
      published?: boolean;
      revision?: number;
      instructors?: string[];
      eligibleGroups?: { major: string; semester: number }[];
      slots: ReturnType<typeof slot>[];
      seedTag?: string | null;
    }) {
      return CourseOffering.create({
        academicTermId: input.academicTermId,
        courseCode: input.courseCode,
        revision: input.revision ?? 1,
        published: input.published ?? false,
        instructors: input.instructors ?? ["Dr. Source"],
        eligibleGroups: input.eligibleGroups ?? [
          { major: "CS", semester: 5 },
          { major: "DMET", semester: 6 },
        ],
        slots: input.slots,
        seedTag: input.seedTag ?? null,
      });
    }

    function duplicate(
      source: { academicYear: string; season: CreateTermInput["season"] },
      targetId: string,
    ) {
      return duplicateOfferings({
        sourceAcademicYear: source.academicYear,
        sourceSeason: source.season,
        targetAcademicTermId: targetId,
      });
    }

    async function previousPair() {
      const source = await createTerm("winter", "2024-09-01T00:00:00Z");
      const target = await createTerm("spring", "2025-02-01T00:00:00Z");
      return { source, target };
    }

    it("copies multiple offerings as new unpublished drafts with recalculated capacity", async () => {
      const { source, target } = await previousPair();
      const networks = await createCourse();
      const databases = await createCourse();
      const networkSlots = [
        slot({
          id: "src-lecture",
          component: "lecture",
          groupNumber: "2",
          day: 1,
          startTime: "09:00",
          endTime: "10:30",
          room: "H12",
          instructor: "Dr. Lecture",
          maximumCapacity: 40,
          assignedStudentCount: 12,
        }),
        slot({
          id: "src-tutorial",
          component: "tutorial",
          groupNumber: "3",
          day: 2,
          startTime: "11:00",
          endTime: "12:00",
          room: "T4",
          maximumCapacity: 25,
          assignedStudentCount: 7,
        }),
        slot({
          id: "src-lab",
          component: "lab",
          groupNumber: "1",
          sessionNumber: 2,
          day: 4,
          startTime: "13:00",
          endTime: "15:00",
          room: "L9",
          instructor: "Dr. Lab",
          maximumCapacity: 15,
          assignedStudentCount: 4,
        }),
      ];
      const sourceNetworks = await insertOffering({
        academicTermId: source.id,
        courseCode: networks,
        published: true,
        revision: 6,
        instructors: ["Dr. Networks", "Dr. Lecture"],
        slots: networkSlots,
        seedTag: "source-history",
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: databases,
        published: true,
        revision: 3,
        instructors: ["Dr. Data"],
        slots: [
          slot({
            id: "src-db-lecture",
            component: "lecture",
            groupNumber: "1",
            day: 3,
            startTime: "08:30",
            endTime: "10:00",
            room: "C3",
            maximumCapacity: 30,
            assignedStudentCount: 9,
          }),
        ],
      });
      const before = await CourseOffering.find({ academicTermId: source.id })
        .sort({ courseCode: 1 })
        .lean();

      const result = await duplicate(source, target.id);

      expect(result.copied.map((item) => item.courseCode).sort()).toEqual(
        [databases, networks].sort(),
      );
      expect(result.skipped).toEqual([]);
      expect(result.sourceTerm).toMatchObject({
        id: source.id,
        academicYear: source.academicYear,
        season: "winter",
      });
      expect(result.targetTerm.id).toBe(target.id);
      const after = await CourseOffering.find({ academicTermId: source.id })
        .sort({ courseCode: 1 })
        .lean();
      expect(after).toEqual(before);

      const copies = await CourseOffering.find({ academicTermId: target.id })
        .sort({ courseCode: 1 })
        .lean();
      expect(copies).toHaveLength(2);
      const copiedNetworks = copies.find((offering) => offering.courseCode === networks);
      expect(copiedNetworks?._id.toString()).not.toBe(sourceNetworks._id.toString());
      expect(copiedNetworks).toMatchObject({
        academicTermId: target.id,
        courseCode: networks,
        revision: 1,
        published: false,
        instructors: ["Dr. Networks", "Dr. Lecture"],
        eligibleGroups: [
          { major: "CS", semester: 5 },
          { major: "DMET", semester: 6 },
        ],
        seedTag: null,
      });
      expect(copiedNetworks?.slots.map((item) => item.id)).not.toEqual(
        expect.arrayContaining(["src-lecture", "src-tutorial", "src-lab"]),
      );
      expect(copiedNetworks?.slots).toEqual([
        expect.objectContaining({
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 1,
          startTime: "09:00",
          endTime: "10:30",
          room: "H12",
          instructor: "Dr. Lecture",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        }),
        expect.objectContaining({
          component: "tutorial",
          groupNumber: "3",
          sessionNumber: 1,
          day: 2,
          startTime: "11:00",
          endTime: "12:00",
          room: "T4",
          instructor: null,
          maximumCapacity: 25,
          assignedStudentCount: 0,
        }),
        expect.objectContaining({
          component: "lab",
          groupNumber: "1",
          sessionNumber: 2,
          day: 4,
          startTime: "13:00",
          endTime: "15:00",
          room: "L9",
          instructor: "Dr. Lab",
          maximumCapacity: 15,
          assignedStudentCount: 0,
        }),
      ]);
      const detail = await getOfferingById(copiedNetworks!._id.toString());
      expect(detail?.published).toBe(false);
      expect(detail?.slots.map((item) => item.remainingCapacity)).toEqual([40, 25, 15]);
      expect(detail?.remainingCapacity).toBe(80);
      expect(detail?.assignedStudentCount).toBe(0);
    });

    it("does not copy schedules, swap requests, slot-change requests or source revision history", async () => {
      const { source, target } = await previousPair();
      const courseCode = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const sourceOffering = await insertOffering({
        academicTermId: source.id,
        courseCode,
        published: true,
        revision: 8,
        slots: [
          slot({
            id: "history-slot",
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "09:00",
            endTime: "10:30",
            room: "H1",
            maximumCapacity: 20,
            assignedStudentCount: 5,
          }),
        ],
        seedTag: "do-not-copy",
      });
      await createStudentScheduleFixture({
        academicTermId: source.id,
        courseCode,
        actions: ["processed"],
      });
      await createStandardTemplateFixture({
        academicTermId: source.id,
        courseCode,
        slotId: "history-slot",
      });
      await createTermRequestFixtures({
        academicTermId: source.id,
        courseCode,
        slotId: "history-slot",
      });
      const schedulesBefore = await readTermScheduleReferences(source.id);
      const requestsBefore = await readTermRequestFixtures(source.id);

      const result = await duplicate(source, target.id);

      expect(result.copied).toHaveLength(1);
      expect(await readTermScheduleReferences(source.id)).toEqual(schedulesBefore);
      expect(await readTermScheduleReferences(target.id)).toEqual({
        students: [],
        templates: [],
        workflows: [],
      });
      expect(await readTermRequestFixtures(source.id)).toEqual(requestsBefore);
      expect(await readTermRequestFixtures(target.id)).toEqual({ swaps: [], changes: [] });
      const copy = await CourseOffering.findById(result.copied[0]!.offeringId).lean();
      expect(copy?.revision).toBe(1);
      expect(copy?.seedTag).toBeNull();
      expect(copy?.published).toBe(false);
      expect((await CourseOffering.findById(sourceOffering._id).lean())?.revision).toBe(8);
    });

    it("skips an existing target course without changing it and still copies the others", async () => {
      const { source, target } = await previousPair();
      const kept = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const added = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const existing = await insertOffering({
        academicTermId: target.id,
        courseCode: kept,
        published: true,
        revision: 4,
        instructors: ["Dr. Keep"],
        eligibleGroups: [{ major: "CS", semester: 7 }],
        slots: [
          slot({
            id: "target-slot",
            component: "lecture",
            groupNumber: "9",
            day: 0,
            startTime: "08:00",
            endTime: "09:00",
            room: "KEEP",
            maximumCapacity: 18,
            assignedStudentCount: 8,
          }),
        ],
        seedTag: "target-original",
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: kept,
        published: true,
        instructors: ["Dr. Replace"],
        slots: [
          slot({
            id: "source-kept",
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "10:00",
            endTime: "11:00",
            room: "NEW",
            maximumCapacity: 50,
          }),
        ],
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: added,
        instructors: ["Dr. Added"],
        slots: [
          slot({
            id: "source-added",
            component: "lecture",
            groupNumber: "1",
            day: 2,
            startTime: "10:00",
            endTime: "11:00",
            room: "B2",
            maximumCapacity: 22,
          }),
        ],
      });
      const before = await CourseOffering.findById(existing._id).lean();

      const result = await duplicate(source, target.id);

      expect(result.skipped).toEqual([{ courseCode: kept, reason: "already-exists" }]);
      expect(result.copied.map((item) => item.courseCode)).toEqual([added]);
      expect(await CourseOffering.findById(existing._id).lean()).toEqual(before);
      expect(
        await CourseOffering.countDocuments({ academicTermId: target.id, courseCode: kept }),
      ).toBe(1);
      expect(
        await CourseOffering.countDocuments({ academicTermId: target.id, courseCode: added }),
      ).toBe(1);
    });

    it("flags a room conflict in the target term without changing the copied room or time", async () => {
      const { source, target } = await previousPair();
      const occupied = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const incoming = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      await insertOffering({
        academicTermId: target.id,
        courseCode: occupied,
        instructors: ["Dr. Other"],
        slots: [
          slot({
            id: "occupied",
            component: "lecture",
            groupNumber: "1",
            day: 2,
            startTime: "09:00",
            endTime: "10:00",
            room: "H1",
            maximumCapacity: 20,
          }),
        ],
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: incoming,
        instructors: ["Dr. Incoming"],
        slots: [
          slot({
            id: "incoming",
            component: "lecture",
            groupNumber: "4",
            day: 2,
            startTime: "09:15",
            endTime: "10:15",
            room: "h1",
            maximumCapacity: 16,
          }),
        ],
      });

      const result = await duplicate(source, target.id);
      const copy = result.copied.find((item) => item.courseCode === incoming);
      expect(copy?.conflicts.some((conflict) => conflict.kind === "room")).toBe(true);
      expect(copy?.conflicts.some((conflict) => conflict.conflictingCourseCode === occupied)).toBe(
        true,
      );
      const stored = await CourseOffering.findOne({
        academicTermId: target.id,
        courseCode: incoming,
      }).lean();
      expect(stored?.slots[0]).toMatchObject({
        day: 2,
        startTime: "09:15",
        endTime: "10:15",
        room: "h1",
        maximumCapacity: 16,
      });
    });

    it("flags an instructor conflict without changing the copied instructor", async () => {
      const { source, target } = await previousPair();
      const occupied = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const incoming = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      await insertOffering({
        academicTermId: target.id,
        courseCode: occupied,
        instructors: ["Dr. Shared"],
        slots: [
          slot({
            id: "occupied-instructor",
            component: "lecture",
            groupNumber: "1",
            day: 3,
            startTime: "12:00",
            endTime: "13:00",
            room: "A1",
            maximumCapacity: 20,
          }),
        ],
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: incoming,
        instructors: ["Dr. Shared"],
        slots: [
          slot({
            id: "incoming-instructor",
            component: "lecture",
            groupNumber: "1",
            day: 3,
            startTime: "12:30",
            endTime: "13:30",
            room: "B2",
            maximumCapacity: 20,
          }),
        ],
      });

      const result = await duplicate(source, target.id);
      const copy = result.copied[0];
      expect(copy?.conflicts.some((conflict) => conflict.kind === "instructor")).toBe(true);
      expect(copy?.conflicts.some((conflict) => conflict.kind === "room")).toBe(false);
      const stored = await CourseOffering.findById(copy!.offeringId).lean();
      expect(stored?.instructors).toEqual(["Dr. Shared"]);
      expect(stored?.slots[0]?.room).toBe("B2");
    });

    it("flags a room conflict between offerings copied in the same operation", async () => {
      const { source, target } = await previousPair();
      const first = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const second = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const shared = {
        component: "lecture" as const,
        groupNumber: "1",
        day: 1,
        startTime: "10:00",
        endTime: "11:00",
        room: "SHARED",
        maximumCapacity: 10,
      };
      await insertOffering({
        academicTermId: source.id,
        courseCode: first,
        instructors: ["Dr. One"],
        slots: [slot({ ...shared, id: "first-shared" })],
      });
      await insertOffering({
        academicTermId: source.id,
        courseCode: second,
        instructors: ["Dr. Two"],
        slots: [slot({ ...shared, id: "second-shared" })],
      });

      const result = await duplicate(source, target.id);
      expect(result.copied).toHaveLength(2);
      for (const copy of result.copied) {
        const other = copy.courseCode === first ? second : first;
        expect(copy.conflicts.some((conflict) => conflict.kind === "room")).toBe(true);
        expect(copy.conflicts.some((conflict) => conflict.conflictingCourseCode === other)).toBe(
          true,
        );
      }
      const stored = await CourseOffering.find({ academicTermId: target.id }).lean();
      expect(stored).toHaveLength(2);
      expect(
        stored.every((offering) => offering.slots.every((item) => item.room === "SHARED")),
      ).toBe(true);
    });

    it("rejects the same term, a non-previous source, and missing terms", async () => {
      const source = await createTerm("summer", "2026-06-01T00:00:00Z");
      const target = await createTerm("winter", "2026-01-01T00:00:00Z");
      const courseCode = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      await insertOffering({
        academicTermId: source.id,
        courseCode,
        slots: [
          slot({
            id: "same-term",
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "09:00",
            endTime: "10:00",
            room: "Z1",
            maximumCapacity: 10,
          }),
        ],
      });

      await expect(duplicate(target, target.id)).rejects.toBeInstanceOf(InvalidOfferingError);
      await expect(duplicate(source, target.id)).rejects.toThrow(
        "Choose a previous term. The source term must start before the target term.",
      );
      await expect(
        duplicateOfferings({
          sourceAcademicYear: "1999/2000",
          sourceSeason: "winter",
          targetAcademicTermId: target.id,
        }),
      ).rejects.toThrow("The selected source term does not exist.");
      await expect(
        duplicateOfferings({
          sourceAcademicYear: source.academicYear,
          sourceSeason: source.season,
          targetAcademicTermId: "64b6f0c0f0c0f0c0f0c0f0c0",
        }),
      ).rejects.toThrow("The selected target term does not exist.");
      await expect(
        duplicateOfferings({
          sourceAcademicYear: source.academicYear,
          sourceSeason: source.season,
          targetAcademicTermId: "not-an-id",
        }),
      ).rejects.toBeInstanceOf(OfferingReferenceError);
      expect(await CourseOffering.countDocuments({ academicTermId: target.id })).toBe(0);
      expect(await CourseOffering.countDocuments({ academicTermId: source.id })).toBe(1);
    });

    it("returns an empty success result when the source term has no offerings", async () => {
      const { source, target } = await previousPair();
      await expect(duplicate(source, target.id)).resolves.toMatchObject({
        copied: [],
        skipped: [],
        sourceTerm: { id: source.id },
        targetTerm: { id: target.id },
      });
      expect(await CourseOffering.countDocuments({ academicTermId: target.id })).toBe(0);
    });

    it("does not create a second target offering when duplication is repeated or concurrent", async () => {
      const { source, target } = await previousPair();
      const first = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const second = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      for (const courseCode of [first, second]) {
        await insertOffering({
          academicTermId: source.id,
          courseCode,
          published: true,
          slots: [
            slot({
              id: `slot-${courseCode}`,
              component: "lecture",
              groupNumber: "1",
              day: courseCode === first ? 1 : 2,
              startTime: "09:00",
              endTime: "10:00",
              room: courseCode === first ? "R1" : "R2",
              maximumCapacity: 12,
              assignedStudentCount: 3,
            }),
          ],
        });
      }
      const sourceBefore = await CourseOffering.find({ academicTermId: source.id }).lean();

      const [left, right] = await Promise.all([
        duplicate(source, target.id),
        duplicate(source, target.id),
      ]);
      const again = await duplicate(source, target.id);

      const stored = await CourseOffering.find({ academicTermId: target.id }).lean();
      expect(stored).toHaveLength(2);
      expect(new Set(stored.map((offering) => offering.courseCode))).toEqual(
        new Set([first, second]),
      );
      const copiedCodes = [...left.copied, ...right.copied].map((item) => item.courseCode);
      expect(new Set(copiedCodes)).toEqual(new Set([first, second]));
      expect(copiedCodes).toHaveLength(2);
      expect(again.copied).toEqual([]);
      expect(again.skipped.map((item) => item.courseCode).sort()).toEqual([first, second].sort());
      expect(stored.every((offering) => offering.published === false)).toBe(true);
      expect(await CourseOffering.find({ academicTermId: source.id }).lean()).toEqual(sourceBefore);
    });

    it("keeps a copied draft out of scheduling until the existing publication action publishes it", async () => {
      const { source, target } = await previousPair();
      const courseCode = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      await insertOffering({
        academicTermId: source.id,
        courseCode,
        published: true,
        revision: 2,
        slots: [
          slot({
            id: "publish-source",
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "08:00",
            endTime: "09:30",
            room: "P1",
            maximumCapacity: 24,
          }),
        ],
      });
      const result = await duplicate(source, target.id);
      const offeringId = result.copied[0]!.offeringId;
      const courses = await getCoursesByCodes([courseCode]);
      const copied = await CourseOffering.findById(offeringId).lean();
      const assignment = {
        courseCode,
        offeringRevision: 1,
        slotIds: [copied!.slots[0]!.id],
      };
      const unpublished = inspectAssignments(
        target.id,
        [courseCode],
        [assignment],
        courses,
        await getTermOfferings(target.id, [courseCode]),
      ).issues;
      expect(unpublished).toContain(`${courseCode}: offering is unpublished.`);

      const published = await setOfferingPublication(offeringId, true);
      expect(published).toMatchObject({ id: offeringId, published: true, revision: 1 });
      const afterPublish = inspectAssignments(
        target.id,
        [courseCode],
        [assignment],
        courses,
        await getTermOfferings(target.id, [courseCode]),
      ).issues;
      expect(afterPublish).not.toContain(`${courseCode}: offering is unpublished.`);
    });

    it("rolls back earlier inserts when a later create fails inside the duplication transaction", async () => {
      const { source, target } = await previousPair();
      const first = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const second = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const third = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const unrelated = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      for (const [courseCode, day] of [
        [first, 1],
        [second, 2],
        [third, 3],
      ] as const) {
        await insertOffering({
          academicTermId: source.id,
          courseCode,
          published: true,
          slots: [
            slot({
              id: `rollback-${courseCode}`,
              component: "lecture",
              groupNumber: "1",
              day,
              startTime: "09:00",
              endTime: "10:00",
              room: `R${day}`,
              maximumCapacity: 10,
              assignedStudentCount: 2,
            }),
          ],
        });
      }
      const preexisting = await insertOffering({
        academicTermId: target.id,
        courseCode: unrelated,
        published: false,
        slots: [
          slot({
            id: "preexisting-target",
            component: "lecture",
            groupNumber: "1",
            day: 4,
            startTime: "11:00",
            endTime: "12:00",
            room: "KEEP",
            maximumCapacity: 8,
          }),
        ],
      });
      const sourceBefore = await CourseOffering.find({ academicTermId: source.id })
        .sort({ courseCode: 1 })
        .lean();
      const preexistingBefore = await CourseOffering.findById(preexisting.id).lean();

      let createdCount = 0;
      await expect(
        duplicateOfferings(
          {
            sourceAcademicYear: source.academicYear,
            sourceSeason: source.season,
            targetAcademicTermId: target.id,
          },
          {
            createOne: async (document, session) => {
              createdCount += 1;
              if (createdCount === 3) {
                throw new Error("Forced duplication failure after earlier inserts.");
              }
              const [created] = await CourseOffering.create([document], { session });
              return created!;
            },
          },
        ),
      ).rejects.toThrow("Forced duplication failure after earlier inserts.");

      expect(await CourseOffering.countDocuments({ academicTermId: target.id })).toBe(1);
      expect(await CourseOffering.findById(preexisting.id).lean()).toEqual(preexistingBefore);
      expect(
        await CourseOffering.find({ academicTermId: source.id }).sort({ courseCode: 1 }).lean(),
      ).toEqual(sourceBefore);

      const retry = await duplicate(source, target.id);
      expect(retry.copied.map((item) => item.courseCode).sort()).toEqual(
        [first, second, third].sort(),
      );
      expect(retry.skipped).toEqual([]);
      expect(await CourseOffering.countDocuments({ academicTermId: target.id })).toBe(4);
      expect(
        (await CourseOffering.find({ academicTermId: target.id }).lean()).every(
          (offering) =>
            offering.courseCode === unrelated ||
            (offering.published === false &&
              offering.slots.every((item) => item.assignedStudentCount === 0)),
        ),
      ).toBe(true);
    });

    it("still creates, reviews, updates and deletes offerings through the existing paths", async () => {
      const target = await createTerm("spring", "2026-02-01T00:00:00Z");
      const courseCode = await createCourse({ lecture: 1, tutorial: 0, lab: 0 });
      const created = await createOffering({
        academicTermId: target.id,
        courseCode,
        instructors: ["Dr. Create"],
        eligibleGroups: [{ major: "CS", semester: 5 }],
        published: false,
        slots: [
          {
            component: "lecture",
            groupNumber: "1",
            day: 1,
            startTime: "09:00",
            endTime: "10:00",
            room: "C1",
            maximumCapacity: 20,
          },
        ],
      });
      expect(created).toMatchObject({
        published: false,
        revision: 1,
        course: { code: courseCode },
        slots: [
          expect.objectContaining({
            id: "lecture-1-1",
            assignedStudentCount: 0,
            remainingCapacity: 20,
          }),
        ],
      });
      expect(await getOfferingById(created.id)).toMatchObject({
        id: created.id,
        instructors: ["Dr. Create"],
        slots: [expect.objectContaining({ room: "C1" })],
      });
      const updated = await updateOffering(created.id, {
        expectedRevision: 1,
        slots: [
          {
            id: "lecture-1-1",
            component: "lecture",
            groupNumber: "1",
            sessionNumber: 1,
            day: 1,
            startTime: "09:00",
            endTime: "10:00",
            room: "C2",
            maximumCapacity: 20,
          },
        ],
      });
      expect(updated).toMatchObject({ revision: 2, published: false, slots: [{ room: "C2" }] });
      await expect(deleteOffering(created.id)).resolves.toBe(true);
      expect(await CourseOffering.findById(created.id).lean()).toBeNull();
    });
  },
);
