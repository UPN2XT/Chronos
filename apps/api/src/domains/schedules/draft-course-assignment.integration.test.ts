import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createStudentFixture } from "../accounts/test-support.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { termService } from "../terms/service.js";
import { assignAdvisingDraftCourseSlots } from "./draft-course-assignment.js";
import {
  changeAdvisingDraftCourseSlots,
  removeAdvisingDraftCourseSlot,
} from "./draft-course-assignment.js";
import { ScheduleWorkflow, StudentSchedule } from "./model.js";
import { initScheduleFixtureModels } from "./test-support.js";

const actor = { id: "staff", role: "advisor" };
describe.skipIf(!process.env.MONGODB_TEST_URI)("Atomic draft slot assignment", () => {
  const dbName = `chronos_it76_test_${randomUUID().replaceAll("-", "")}`;
  let termId: string;
  let counter = 100;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName });
    await initScheduleFixtureModels();
    termId = (
      await termService.createTerm({
        name: "Winter",
        academicYear: "2876/2877",
        season: "winter",
        startsAt: "2876-01-01T00:00:00Z",
        endsAt: "2876-05-01T00:00:00Z",
        teachingStartsAt: "2876-01-10T00:00:00Z",
        teachingEndsAt: "2876-04-20T00:00:00Z",
        advisingDeadline: "2876-01-05T00:00:00Z",
        swapDeadline: "2876-01-20T00:00:00Z",
      })
    ).id;
  });
  afterAll(async () => {
    try {
      if (mongoose.connection.name === dbName && /^chronos_it76_test_[a-f\d]{32}$/.test(dbName))
        await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  async function fixture(capacity = 2) {
    const code = `CSEN ${++counter}`;
    await Course.create({
      code,
      name: "Fictional scheduling course",
      creditHours: 4,
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter"],
      prerequisites: [],
      requiredSessions: { lecture: 1, tutorial: 2, lab: 1 },
    });
    const slots = ["lecture", "tutorial", "tutorial", "lab"].map((component, index) => ({
      id: `slot-${index}`,
      component,
      groupNumber: "1",
      sessionNumber: index === 2 ? 2 : 1,
      day: index,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1",
      maximumCapacity: capacity,
      assignedStudentCount: 0,
    }));
    const offering = await CourseOffering.create({
      academicTermId: termId,
      courseCode: code,
      published: true,
      revision: 1,
      instructors: ["Fictional instructor"],
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots,
    });
    async function student() {
      const id = await createStudentFixture({
        name: "Test Fictional Student",
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: termId,
      });
      const schedule = await StudentSchedule.create({
        studentUserId: id,
        academicTermId: termId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: [code],
        assignments: [{ courseCode: code, offeringRevision: 1, slotIds: [] }],
      });
      return { id, schedule };
    }
    return {
      code,
      offering,
      student,
      input: { expectedRevision: 1, offeringRevision: 1, slotIds: slots.map((slot) => slot.id) },
    };
  }
  it.each(["advisor", "coordinator"])(
    "assigns all meetings as %s, increments counts once and rejects replay",
    async (role) => {
      const f = await fixture();
      const s = await f.student();
      const result = await assignAdvisingDraftCourseSlots(
        { ...actor, role },
        s.id,
        f.code,
        f.input,
      );
      expect(result.schedule?.sessions).toHaveLength(4);
      expect(result.schedule?.revision).toBe(2);
      expect(
        (await CourseOffering.findById(f.offering._id))!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual([1, 1, 1, 1]);
      await expect(
        assignAdvisingDraftCourseSlots(actor, s.id, f.code, f.input),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        assignAdvisingDraftCourseSlots(actor, s.id, f.code, { ...f.input, expectedRevision: 2 }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await CourseOffering.findById(f.offering._id))!.slots[0]!.assignedStudentCount).toBe(
        1,
      );
    },
  );
  it("lets exactly one of two concurrent students take the final seat", async () => {
    const f = await fixture(1);
    const a = await f.student();
    const b = await f.student();
    const results = await Promise.allSettled(
      [a, b].map((s) => assignAdvisingDraftCourseSlots(actor, s.id, f.code, f.input)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toMatchObject([
      { reason: { status: 409 } },
    ]);
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([1, 1, 1, 1]);
    const schedules = await StudentSchedule.find({ studentUserId: { $in: [a.id, b.id] } });
    expect(schedules.map((s) => s.revision).sort()).toEqual([1, 2]);
    expect(schedules.filter((s) => s.assignments[0]!.slotIds.length === 0)).toHaveLength(1);
  });
  it("serializes concurrent edits of the same draft without double-counting seats", async () => {
    const f = await fixture();
    const student = await f.student();
    const results = await Promise.allSettled(
      [actor, { ...actor, role: "coordinator" }].map((staff) =>
        assignAdvisingDraftCourseSlots(staff, student.id, f.code, f.input),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: { status: 409 } },
    ]);
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([1, 1, 1, 1]);
  });
  it("allows adjacent meetings that touch without overlapping", async () => {
    const f = await fixture();
    const student = await f.student();
    await CourseOffering.updateOne(
      { _id: f.offering._id },
      { $set: { "slots.1.day": 0, "slots.1.startTime": "10:30", "slots.1.endTime": "12:30" } },
    );
    expect(
      (await assignAdvisingDraftCourseSlots(actor, student.id, f.code, f.input)).schedule?.sessions,
    ).toHaveLength(4);
  });
  it("rejects a Normal Student and missing students without writes", async () => {
    const f = await fixture();
    const normal = await createStudentFixture({
      name: "Test Normal",
      role: "normal-student",
      currentAcademicTermId: termId,
    });
    await expect(
      assignAdvisingDraftCourseSlots(actor, normal, f.code, f.input),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      assignAdvisingDraftCourseSlots(
        actor,
        new mongoose.Types.ObjectId().toString(),
        f.code,
        f.input,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([0, 0, 0, 0]);
  });
  it.each([
    "missing",
    "unknown",
    "duplicate",
    "stale-offering",
    "unpublished",
    "internal-overlap",
    "retained-overlap",
    "full-later-meeting",
    "review-ready",
    "unchosen",
  ])("rejects %s without partial assignments or seat writes", async (problem) => {
    const f = await fixture();
    const s = await f.student();
    const input = { ...f.input, slotIds: [...f.input.slotIds] };
    if (problem === "missing") input.slotIds.pop();
    if (problem === "unknown") input.slotIds[0] = "missing";
    if (problem === "duplicate") input.slotIds.push(input.slotIds[0]!);
    if (problem === "stale-offering") input.offeringRevision = 99;
    if (problem === "unpublished")
      await CourseOffering.updateOne({ _id: f.offering._id }, { $set: { published: false } });
    if (problem === "internal-overlap")
      await CourseOffering.updateOne({ _id: f.offering._id }, { $set: { "slots.1.day": 0 } });
    if (problem === "retained-overlap") {
      const other = await fixture();
      await StudentSchedule.updateOne(
        { _id: s.schedule._id },
        {
          $push: {
            assignments: { courseCode: other.code, offeringRevision: 1, slotIds: ["slot-0"] },
          },
        },
      );
    }
    if (problem === "full-later-meeting") {
      // Real schedule usage makes the final meeting full even after legacy counter reconciliation.
      await CourseOffering.updateOne(
        { _id: f.offering._id },
        { $set: { "slots.3.maximumCapacity": 1 } },
      );
      const other = await f.student();
      await StudentSchedule.updateOne(
        { _id: other.schedule._id },
        { $set: { "assignments.0.slotIds": ["slot-3"] } },
      );
      await CourseOffering.updateOne(
        { _id: f.offering._id },
        { $set: { "slots.3.assignedStudentCount": 1 } },
      );
    }
    if (problem === "review-ready")
      await ScheduleWorkflow.create({
        studentUserId: s.id,
        academicTermId: termId,
        actions: [
          {
            action: "ready-for-student-review",
            occurredAt: new Date(),
            actorUserId: actor.id,
            actorRole: actor.role,
            sourceId: s.schedule._id.toString(),
            revision: 1,
          },
        ],
      });
    const before = await StudentSchedule.findById(s.schedule._id).lean();
    const seatsBefore = await CourseOffering.findById(f.offering._id).lean();
    await expect(
      assignAdvisingDraftCourseSlots(
        actor,
        s.id,
        problem === "unchosen" ? "CSEN 999" : f.code,
        input,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await StudentSchedule.findById(s.schedule._id).lean()).toEqual(before);
    expect(await CourseOffering.findById(f.offering._id).lean()).toEqual(seatsBefore);
  });
});

describe.skipIf(!process.env.MONGODB_TEST_URI)("Advising draft slot mutations", () => {
  const dbName = `chronos_it77_test_${randomUUID().replaceAll("-", "")}`;
  let termId: string;
  let counter = 300;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName });
    await initScheduleFixtureModels();
    termId = (
      await termService.createTerm({
        name: "Winter",
        academicYear: "2877/2878",
        season: "winter",
        startsAt: "2877-01-01T00:00:00Z",
        endsAt: "2877-05-01T00:00:00Z",
        teachingStartsAt: "2877-01-10T00:00:00Z",
        teachingEndsAt: "2877-04-20T00:00:00Z",
        advisingDeadline: "2877-01-05T00:00:00Z",
        swapDeadline: "2877-01-20T00:00:00Z",
      })
    ).id;
  });
  afterAll(async () => {
    try {
      if (mongoose.connection.name === dbName && /^chronos_it77_test_[a-f\d]{32}$/.test(dbName))
        await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  async function fixture(capacity = 2) {
    const code = `CSEN ${++counter}`;
    await Course.create({
      code,
      name: "Fictional replacement course",
      creditHours: 4,
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter"],
      prerequisites: [],
      requiredSessions: { lecture: 1, tutorial: 2, lab: 1 },
    });
    const slots = ["lecture", "tutorial", "tutorial", "lab"].map((component, index) => ({
      id: `old-${index}`,
      component,
      groupNumber: "1",
      sessionNumber: index === 2 ? 2 : 1,
      day: index,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1",
      maximumCapacity: capacity,
      assignedStudentCount: 0,
    }));
    const alternateSlots = ["lecture", "tutorial", "tutorial", "lab"].map((_component, index) => ({
      ...slots[index]!,
      id: `new-${index}`,
      groupNumber: "2",
      day: index + 3,
      maximumCapacity: 1,
    }));
    const offering = await CourseOffering.create({
      academicTermId: termId,
      courseCode: code,
      published: true,
      revision: 1,
      instructors: ["Fictional instructor"],
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots: [...slots, ...alternateSlots],
    });
    async function student() {
      const id = await createStudentFixture({
        name: "Test Fictional Student",
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: termId,
      });
      await StudentSchedule.create({
        studentUserId: id,
        academicTermId: termId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: [code],
        assignments: [{ courseCode: code, offeringRevision: 1, slotIds: [] }],
      });
      return id;
    }
    return {
      code,
      offering,
      student,
      initial: { expectedRevision: 1, offeringRevision: 1, slotIds: slots.map((slot) => slot.id) },
      replacement: {
        expectedRevision: 2,
        offeringRevision: 1,
        slotIds: alternateSlots.map((slot) => slot.id),
      },
    };
  }
  async function assignedPair() {
    const selected = await fixture();
    const retained = await fixture();
    const studentId = await selected.student();
    await CourseOffering.updateOne(
      { _id: retained.offering._id },
      {
        $set: {
          "slots.$[slot].startTime": "12:00",
          "slots.$[slot].endTime": "14:00",
        },
        $inc: { revision: 1 },
      },
      { arrayFilters: [{ "slot.id": { $in: retained.initial.slotIds } }] },
    );
    await StudentSchedule.updateOne(
      { studentUserId: studentId },
      {
        $addToSet: { requiredCourseCodes: retained.code },
        $push: {
          assignments: { courseCode: retained.code, offeringRevision: 1, slotIds: [] },
        },
      },
    );
    await assignAdvisingDraftCourseSlots(actor, studentId, selected.code, selected.initial);
    await assignAdvisingDraftCourseSlots(actor, studentId, retained.code, {
      ...retained.initial,
      expectedRevision: 2,
      offeringRevision: 2,
    });
    return { selected, retained, studentId };
  }
  it("refreshes a harmless retained offering revision while restoring a removed component", async () => {
    const { selected, retained, studentId } = await assignedPair();
    await removeAdvisingDraftCourseSlot(actor, studentId, selected.code, "tutorial", {
      expectedRevision: 3,
      offeringRevision: 1,
    });
    await removeAdvisingDraftCourseSlot(actor, studentId, retained.code, "tutorial", {
      expectedRevision: 4,
      offeringRevision: 2,
    });
    // A harmless published edit increments the offering revision without changing the retained groups.
    await CourseOffering.updateOne({ _id: retained.offering._id }, { $inc: { revision: 1 } });
    const retainedBefore = await CourseOffering.findById(retained.offering._id).lean();
    const changed = await changeAdvisingDraftCourseSlots(actor, studentId, selected.code, {
      expectedRevision: 5,
      offeringRevision: 1,
      slotIds: selected.initial.slotIds,
    });
    expect(changed.schedule?.revision).toBe(6);
    const persisted = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    expect(persisted?.assignments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          courseCode: retained.code,
          offeringRevision: 3,
          slotIds: ["old-0", "old-3"],
        }),
      ]),
    );
    const retainedAfter = await CourseOffering.findById(retained.offering._id).lean();
    expect(retainedAfter?.slots.map((slot) => slot.assignedStudentCount)).toEqual(
      retainedBefore?.slots.map((slot) => slot.assignedStudentCount),
    );
  });
  it.each(["unpublished", "missing-slot", "incomplete-group", "clash"] as const)(
    "rejects a retained course with %s state without changing assignments or capacity",
    async (problem) => {
      const { selected, retained, studentId } = await assignedPair();
      if (problem === "unpublished") {
        await CourseOffering.updateOne(
          { _id: retained.offering._id },
          { $set: { published: false }, $inc: { revision: 1 } },
        );
      } else if (problem === "missing-slot") {
        await CourseOffering.updateOne(
          { _id: retained.offering._id },
          { $pull: { slots: { id: "old-1" } }, $inc: { revision: 1 } },
        );
      } else if (problem === "incomplete-group") {
        await StudentSchedule.updateOne(
          { studentUserId: studentId, "assignments.courseCode": retained.code },
          { $set: { "assignments.$.slotIds": ["old-0", "old-1", "old-3"] } },
        );
        await CourseOffering.updateOne({ _id: retained.offering._id }, { $inc: { revision: 1 } });
      } else {
        await CourseOffering.updateOne(
          { _id: retained.offering._id, "slots.id": "old-0" },
          {
            $set: { "slots.$.day": 3, "slots.$.startTime": "09:00", "slots.$.endTime": "10:00" },
            $inc: { revision: 1 },
          },
        );
      }
      const scheduleBefore = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
      const selectedBefore = await CourseOffering.findById(selected.offering._id).lean();
      const retainedBefore = await CourseOffering.findById(retained.offering._id).lean();
      await expect(
        changeAdvisingDraftCourseSlots(actor, studentId, selected.code, {
          expectedRevision: 3,
          offeringRevision: 1,
          slotIds: selected.replacement.slotIds,
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining(retained.code),
      });
      expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(
        scheduleBefore,
      );
      expect(await CourseOffering.findById(selected.offering._id).lean()).toEqual(selectedBefore);
      expect(await CourseOffering.findById(retained.offering._id).lean()).toEqual(retainedBefore);
    },
  );
  it("rejects a timetable clash between two retained courses before refreshing revisions", async () => {
    const { selected, retained, studentId } = await assignedPair();
    const retainedOther = await fixture();
    await CourseOffering.updateOne(
      { _id: retainedOther.offering._id },
      {
        $set: {
          "slots.$[slot].startTime": "15:00",
          "slots.$[slot].endTime": "17:00",
        },
        $inc: { revision: 1 },
      },
      { arrayFilters: [{ "slot.id": { $in: retainedOther.initial.slotIds } }] },
    );
    await StudentSchedule.updateOne(
      { studentUserId: studentId },
      {
        $addToSet: { requiredCourseCodes: retainedOther.code },
        $push: {
          assignments: { courseCode: retainedOther.code, offeringRevision: 2, slotIds: [] },
        },
      },
    );
    await assignAdvisingDraftCourseSlots(actor, studentId, retainedOther.code, {
      ...retainedOther.initial,
      expectedRevision: 3,
      offeringRevision: 2,
    });
    await CourseOffering.updateOne(
      { _id: selected.offering._id, "slots.id": "old-0" },
      { $set: { "slots.$.day": 0, "slots.$.startTime": "18:30", "slots.$.endTime": "20:30" } },
    );
    await CourseOffering.updateOne(
      { _id: retained.offering._id, "slots.id": "old-0" },
      {
        $set: { "slots.$.day": 0, "slots.$.startTime": "19:00", "slots.$.endTime": "21:00" },
        $inc: { revision: 1 },
      },
    );
    await CourseOffering.updateOne(
      { _id: retainedOther.offering._id, "slots.id": "old-0" },
      {
        $set: { "slots.$.day": 0, "slots.$.startTime": "20:00", "slots.$.endTime": "22:00" },
        $inc: { revision: 1 },
      },
    );
    const before = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    const offeringBefore = await CourseOffering.findById(retained.offering._id).lean();
    await expect(
      changeAdvisingDraftCourseSlots(actor, studentId, selected.code, {
        expectedRevision: 4,
        offeringRevision: 1,
        slotIds: selected.replacement.slotIds,
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("timetable clash") });
    expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(before);
    expect(await CourseOffering.findById(retained.offering._id).lean()).toEqual(offeringBefore);
  });
  it("releases the old groups and reserves replacements in one revision; rejects no-op and stale edits", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    const changed = await changeAdvisingDraftCourseSlots(
      { ...actor, role: "coordinator" },
      studentId,
      f.code,
      f.replacement,
    );
    expect(changed.schedule?.revision).toBe(3);
    expect(changed.schedule?.sessions.map((slot) => slot.id)).toEqual(
      f.replacement.slotIds.map((id) => `${f.code}:${id}`),
    );
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    await expect(
      changeAdvisingDraftCourseSlots(actor, studentId, f.code, {
        ...f.replacement,
        expectedRevision: 3,
        slotIds: f.replacement.slotIds,
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Choose a different slot group for this course.",
    });
    await expect(
      changeAdvisingDraftCourseSlots(actor, studentId, f.code, f.replacement),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("removes every meeting in one component, releases seats, and permits later change or reassignment", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    await StudentSchedule.updateOne(
      { studentUserId: studentId },
      {
        $set: {
          validation: {
            revision: 2,
            checkedAt: new Date(),
            checkedBy: actor.id,
            blockingIssues: ["stale issue"],
          },
        },
      },
    );
    const removed = await removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", {
      expectedRevision: 2,
      offeringRevision: 1,
    });
    expect(removed.schedule?.revision).toBe(3);
    expect(
      (await StudentSchedule.findOne({ studentUserId: studentId }).lean())?.validation,
    ).toBeUndefined();
    expect(removed.schedule?.sessions.map((slot) => slot.id)).toEqual([
      f.code + ":old-0",
      f.code + ":old-3",
    ]);
    expect(
      (await StudentSchedule.findOne({ studentUserId: studentId }).lean())?.assignments[0]?.slotIds,
    ).toEqual(["old-0", "old-3"]);
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([1, 0, 0, 1, 0, 0, 0, 0]);

    const restored = await changeAdvisingDraftCourseSlots(actor, studentId, f.code, {
      expectedRevision: 3,
      offeringRevision: 1,
      slotIds: ["old-0", "old-1", "old-2", "old-3"],
    });
    expect(restored.schedule?.revision).toBe(4);
    expect(restored.schedule?.sessions.map((slot) => slot.id)).toHaveLength(4);

    const removedLecture = await removeAdvisingDraftCourseSlot(
      actor,
      studentId,
      f.code,
      "lecture",
      {
        expectedRevision: 4,
        offeringRevision: 1,
      },
    );
    expect(removedLecture.schedule?.revision).toBe(5);
    const removedTutorial = await removeAdvisingDraftCourseSlot(
      actor,
      studentId,
      f.code,
      "tutorial",
      {
        expectedRevision: 5,
        offeringRevision: 1,
      },
    );
    expect(removedTutorial.schedule?.sessions).toHaveLength(1);
    const removedLab = await removeAdvisingDraftCourseSlot(actor, studentId, f.code, "lab", {
      expectedRevision: 6,
      offeringRevision: 1,
    });
    expect(removedLab.schedule?.sessions).toEqual([]);
    const reassigned = await assignAdvisingDraftCourseSlots(actor, studentId, f.code, {
      expectedRevision: 7,
      offeringRevision: 1,
      slotIds: f.initial.slotIds,
    });
    expect(reassigned.schedule?.sessions).toHaveLength(4);
  });
  it("allows only one concurrent removal at a draft revision and releases each seat once", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    const input = { expectedRevision: 2, offeringRevision: 1 };
    const results = await Promise.allSettled([
      removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", input),
      removeAdvisingDraftCourseSlot(
        { ...actor, role: "coordinator" },
        studentId,
        f.code,
        "tutorial",
        input,
      ),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: { status: 409 } },
    ]);
    expect((await StudentSchedule.findOne({ studentUserId: studentId }).lean())?.revision).toBe(3);
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([1, 0, 0, 1, 0, 0, 0, 0]);
  });
  it("allows only one student to take seats released by a completed removal", async () => {
    const f = await fixture(1);
    const holder = await f.student();
    const contenders = [await f.student(), await f.student()];
    await assignAdvisingDraftCourseSlots(actor, holder, f.code, f.initial);
    let revision = 2;
    for (const component of ["lecture", "tutorial", "lab"] as const) {
      await removeAdvisingDraftCourseSlot(actor, holder, f.code, component, {
        expectedRevision: revision++,
        offeringRevision: 1,
      });
    }
    const results = await Promise.allSettled(
      contenders.map((studentId) =>
        assignAdvisingDraftCourseSlots(actor, studentId, f.code, {
          expectedRevision: 1,
          offeringRevision: 1,
          slotIds: f.initial.slotIds,
        }),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: { status: 409 } },
    ]);
    const schedule = await StudentSchedule.find({ studentUserId: { $in: contenders } }).lean();
    expect(schedule.map((item) => item.assignments[0]!.slotIds.length).sort()).toEqual([0, 4]);
    const offering = await CourseOffering.findById(f.offering._id).lean();
    expect(offering!.slots.map((slot) => slot.assignedStudentCount)).toEqual([
      1, 1, 1, 1, 0, 0, 0, 0,
    ]);
  });
  it("rejects an unassigned component and stale offering without changing the draft", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    await expect(
      removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", {
        expectedRevision: 2,
        offeringRevision: 99,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", {
      expectedRevision: 2,
      offeringRevision: 1,
    });
    const scheduleBefore = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    await expect(
      removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", {
        expectedRevision: 3,
        offeringRevision: 1,
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("No tutorial group") });
    expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(
      scheduleBefore,
    );
  });
  it("rolls released seats back when the conditional draft write loses", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    const scheduleBefore = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    const offeringBefore = await CourseOffering.findById(f.offering._id).lean();
    const update = vi.spyOn(StudentSchedule, "updateOne").mockResolvedValueOnce({
      acknowledged: true,
      matchedCount: 0,
      modifiedCount: 0,
      upsertedCount: 0,
      upsertedId: null,
    } as never);
    try {
      await expect(
        removeAdvisingDraftCourseSlot(actor, studentId, f.code, "tutorial", {
          expectedRevision: 2,
          offeringRevision: 1,
        }),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      update.mockRestore();
    }
    expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(
      scheduleBefore,
    );
    expect(await CourseOffering.findById(f.offering._id).lean()).toEqual(offeringBefore);
  });
  it("allows only one concurrent replacement to take the final seat and preserves the loser's old groups", async () => {
    const f = await fixture(2);
    const students = [await f.student(), await f.student()];
    for (const studentId of students)
      await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    const results = await Promise.allSettled(
      students.map((studentId) =>
        changeAdvisingDraftCourseSlots(actor, studentId, f.code, f.replacement),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: { status: 409 } },
    ]);
    const counts = (await CourseOffering.findById(f.offering._id))!.slots.map(
      (slot) => slot.assignedStudentCount,
    );
    expect(counts).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    const schedules = await StudentSchedule.find({ studentUserId: { $in: students } }).lean();
    expect(schedules.map((schedule) => schedule.revision).sort()).toEqual([2, 3]);
    expect(
      schedules.filter((schedule) => schedule.assignments[0]!.slotIds[0]!.startsWith("old-")),
    ).toHaveLength(1);
  });
  it("rolls seat release and reservation back when the conditional schedule write loses", async () => {
    const f = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    const update = vi.spyOn(StudentSchedule, "updateOne").mockResolvedValueOnce({
      acknowledged: true,
      matchedCount: 0,
      modifiedCount: 0,
      upsertedCount: 0,
      upsertedId: null,
    } as never);
    try {
      await expect(
        changeAdvisingDraftCourseSlots(actor, studentId, f.code, f.replacement),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      update.mockRestore();
    }
    const schedule = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    expect(schedule?.revision).toBe(2);
    expect(schedule?.assignments[0]?.slotIds).toEqual(["old-0", "old-1", "old-2", "old-3"]);
    expect(
      (await CourseOffering.findById(f.offering._id))!.slots.map(
        (slot) => slot.assignedStudentCount,
      ),
    ).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
  });
  it("rejects a replacement that overlaps another assigned course and leaves every seat unchanged", async () => {
    const f = await fixture();
    const other = await fixture();
    const studentId = await f.student();
    await assignAdvisingDraftCourseSlots(actor, studentId, f.code, f.initial);
    await CourseOffering.updateOne(
      { _id: f.offering._id, "slots.id": "new-0" },
      { $set: { "slots.$.day": 0 } },
    );
    await CourseOffering.updateOne(
      { _id: other.offering._id, "slots.id": "old-0" },
      { $set: { "slots.$.assignedStudentCount": 1 } },
    );
    await StudentSchedule.updateOne(
      { studentUserId: studentId },
      {
        $addToSet: { requiredCourseCodes: other.code },
        $push: {
          assignments: {
            courseCode: other.code,
            offeringRevision: 1,
            slotIds: ["old-0"],
          },
        },
      },
    );
    const before = await StudentSchedule.findOne({ studentUserId: studentId }).lean();
    const oldOfferingBefore = await CourseOffering.findById(f.offering._id).lean();
    await expect(
      changeAdvisingDraftCourseSlots(actor, studentId, f.code, f.replacement),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("timetable clash") });
    expect(await StudentSchedule.findOne({ studentUserId: studentId }).lean()).toEqual(before);
    expect(await CourseOffering.findById(f.offering._id).lean()).toEqual(oldOfferingBefore);
  });
  it("rejects an unassigned course and a schedule already released for student review", async () => {
    const unassignedFixture = await fixture();
    const unassignedStudent = await unassignedFixture.student();
    const emptyBefore = await CourseOffering.findById(unassignedFixture.offering._id).lean();
    await expect(
      changeAdvisingDraftCourseSlots(
        actor,
        unassignedStudent,
        unassignedFixture.code,
        unassignedFixture.replacement,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await CourseOffering.findById(unassignedFixture.offering._id).lean()).toEqual(
      emptyBefore,
    );

    const reviewedFixture = await fixture();
    const reviewedStudent = await reviewedFixture.student();
    await assignAdvisingDraftCourseSlots(
      actor,
      reviewedStudent,
      reviewedFixture.code,
      reviewedFixture.initial,
    );
    const schedule = await StudentSchedule.findOne({ studentUserId: reviewedStudent }).lean();
    await ScheduleWorkflow.create({
      studentUserId: reviewedStudent,
      academicTermId: termId,
      actions: [
        {
          action: "ready-for-student-review",
          occurredAt: new Date(),
          actorUserId: actor.id,
          actorRole: actor.role,
          sourceId: schedule!._id.toString(),
          revision: schedule!.revision,
        },
      ],
    });
    const before = await CourseOffering.findById(reviewedFixture.offering._id).lean();
    await expect(
      changeAdvisingDraftCourseSlots(
        actor,
        reviewedStudent,
        reviewedFixture.code,
        reviewedFixture.replacement,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await CourseOffering.findById(reviewedFixture.offering._id).lean()).toEqual(before);
  });
});
