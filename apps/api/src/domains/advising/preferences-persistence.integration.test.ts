import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { AcademicTerm } from "../terms/model.js";
import { CourseOffering } from "../offerings/model.js";
import { StudentSchedule } from "../schedules/model.js";
import { SchedulingPreferences } from "./preferences-model.js";
import { createSchedulingPreferencesService } from "./preferences-service.js";
import type { SchedulingPreferencesInput } from "./preferences-contract.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("Preferences MongoDB persistence", () => {
  const databaseName = `chronos_preferences_test_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
    });
    await Promise.all([
      SchedulingPreferences.init(),
      StudentProfile.init(),
      AcademicTerm.init(),
      CourseOffering.init(),
    ]);
  });
  afterAll(async () => {
    try {
      if (mongoose.connection.readyState === 1) {
        if (
          mongoose.connection.name !== databaseName ||
          !/^chronos_preferences_test_[a-f\d]{32}$/.test(mongoose.connection.name)
        )
          throw new Error("Refusing to remove a non-test database.");
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
    }
  });
  it("persists ranked preferences, supports staff reads, isolates current terms, and never changes schedules or capacity", async () => {
    const term = await AcademicTerm.create({
      name: "Winter 2026",
      academicYear: "2026/2027",
      season: "winter",
      startsAt: new Date("2026-09-01T00:00:00Z"),
      endsAt: new Date("2027-01-01T00:00:00Z"),
      teachingStartsAt: new Date("2026-09-01T00:00:00Z"),
      teachingEndsAt: new Date("2026-12-01T00:00:00Z"),
      advisingDeadline: new Date("2026-10-10T20:59:59Z"),
      swapDeadline: new Date("2026-10-10T20:59:59Z"),
    });
    const student = await AccountIdentity.create({
      name: "Student",
      email: "student@student.chronos.example",
      role: "advising-student",
      active: true,
    });
    const other = await AccountIdentity.create({
      name: "Other",
      email: "other@student.chronos.example",
      role: "advising-student",
      active: true,
    });
    await StudentProfile.create([
      {
        userId: student._id.toString(),
        studentId: "64-10001",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        currentAcademicTermId: term._id.toString(),
      },
      {
        userId: other._id.toString(),
        studentId: "64-10002",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "good-academic-standing",
        currentAcademicTermId: term._id.toString(),
      },
    ]);
    const offering = await CourseOffering.create({
      academicTermId: term._id.toString(),
      courseCode: "CSEN 501",
      published: true,
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots: [
        {
          id: "slot",
          component: "lab",
          groupNumber: "G1",
          sessionNumber: 1,
          day: 0,
          startTime: "08:30",
          endTime: "10:00",
          room: "C1",
          maximumCapacity: 1,
          assignedStudentCount: 1,
        },
      ],
    });
    let now = new Date("2026-10-10T10:00:00Z");
    const service = createSchedulingPreferencesService({
      getStudent: (await import("../accounts/service.js")).getScheduleStudent,
      getTerm: (await import("../terms/service.js")).getAcademicTerm,
      getGroups: (await import("../offerings/service.js")).getPublishedPreferenceGroups,
      model: SchedulingPreferences,
      now: () => now,
    });
    const actor = { id: student._id.toString(), role: "advising-student" };
    const input: SchedulingPreferencesInput = {
      academicTermId: term._id.toString(),
      revision: 0,
      preferences: [
        { kind: "group", offeringId: offering._id.toString(), component: "lab", groupNumber: "G1" },
        { kind: "day-off", day: 5 },
        { kind: "time", direction: "avoided", day: null, startTime: "15:00", endTime: "17:00" },
      ],
      note: "Ranked priorities",
    };
    const saved = await service.save(actor, input);
    expect((await service.get(actor)).preferences).toEqual(input.preferences);
    expect(saved.updatedAt).toMatch(/Z$/);
    const results = await Promise.allSettled([
      service.save(actor, { ...input, revision: 1, note: "First update" }),
      service.save(actor, { ...input, revision: 1, note: "Second update" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await service.get(actor)).revision).toBe(2);
    expect(await SchedulingPreferences.countDocuments({ studentUserId: actor.id })).toBe(1);

    // A staff reader sees the latest persisted revision, preserving preference order and timestamp.
    now = new Date("2026-10-10T11:00:00Z");
    const latestPreferences: SchedulingPreferencesInput["preferences"] = [
      { kind: "day", direction: "preferred", day: 2 },
      { kind: "day-off", day: 5 },
    ];
    const previousSaved = await SchedulingPreferences.findOne({
      studentUserId: actor.id,
      academicTermId: term._id.toString(),
    }).lean();
    const latestSaved = await service.save(actor, {
      ...input,
      revision: 2,
      preferences: latestPreferences,
      note: "Latest submitted priorities",
    });
    expect(latestSaved.updatedAt).not.toBeNull();
    expect(new Date(latestSaved.updatedAt!).getTime()).toBeGreaterThanOrEqual(
      previousSaved!.updatedAt.getTime(),
    );
    const staffView = await service.getForStudent({ id: "advisor-1", role: "advisor" }, actor.id);
    expect(staffView).toMatchObject({
      academicTerm: { id: term._id.toString(), name: "Winter 2026" },
      revision: 3,
      preferences: latestPreferences,
      note: "Latest submitted priorities",
      updatedAt: latestSaved.updatedAt,
    });

    // Staff can still read after the deadline, and that read has no persistence side effects.
    now = new Date("2026-10-11T10:00:00Z");
    const persistedBeforeRead = await SchedulingPreferences.findOne({
      studentUserId: actor.id,
      academicTermId: term._id.toString(),
    }).lean();
    const recordsBeforeRead = await SchedulingPreferences.countDocuments();
    const postDeadlineView = await service.getForStudent(
      { id: "coord-1", role: "coordinator" },
      actor.id,
    );
    expect(postDeadlineView).toMatchObject({
      revision: 3,
      preferences: latestPreferences,
      note: "Latest submitted priorities",
      updatedAt: persistedBeforeRead?.updatedAt?.toISOString(),
      canEdit: false,
    });
    expect(await SchedulingPreferences.countDocuments()).toBe(recordsBeforeRead);
    expect(await StudentSchedule.countDocuments()).toBe(0);
    expect((await CourseOffering.findById(offering._id))?.slots[0]?.assignedStudentCount).toBe(1);

    // Moving the student's current term must not expose preferences stored for the prior term.
    const nextTerm = await AcademicTerm.create({
      name: "Spring 2027",
      academicYear: "2026/2027",
      season: "spring",
      startsAt: new Date("2027-01-02T00:00:00Z"),
      endsAt: new Date("2027-05-01T00:00:00Z"),
      teachingStartsAt: new Date("2027-01-02T00:00:00Z"),
      teachingEndsAt: new Date("2027-04-01T00:00:00Z"),
      advisingDeadline: new Date("2027-01-15T20:59:59Z"),
      swapDeadline: new Date("2027-01-15T20:59:59Z"),
    });
    await StudentProfile.updateOne(
      { userId: actor.id },
      { $set: { currentAcademicTermId: nextTerm._id.toString() } },
    );
    const currentTermView = await service.getForStudent(
      { id: "advisor-1", role: "advisor" },
      actor.id,
    );
    expect(currentTermView).toMatchObject({
      academicTerm: { id: nextTerm._id.toString(), name: "Spring 2027" },
      revision: 0,
      preferences: [],
      note: "",
      updatedAt: null,
    });
    expect(await SchedulingPreferences.countDocuments({ studentUserId: actor.id })).toBe(1);
    expect(
      (await service.get({ id: other._id.toString(), role: "advising-student" })).preferences,
    ).toEqual([]);
  });
});
