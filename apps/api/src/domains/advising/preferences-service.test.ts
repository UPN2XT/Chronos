import { describe, expect, it, vi } from "vitest";
import {
  createSchedulingPreferencesService,
  SchedulingPreferencesError,
} from "./preferences-service.js";
import {
  schedulingPreferencesInputSchema,
  type SchedulingPreferencesInput,
} from "./preferences-contract.js";
import { SchedulingPreferences } from "./preferences-model.js";
import type { ScheduleStudent } from "../accounts/schedule-context.js";

const termId = "111111111111111111111111";
const offeringId = "222222222222222222222222";
const actor = { id: "student", role: "advising-student" };
const deadline = new Date("2026-10-10T20:59:59.000Z"); // 23:59:59 Africa/Cairo during DST
const input: SchedulingPreferencesInput = {
  academicTermId: termId,
  revision: 0,
  preferences: [
    { kind: "day", direction: "preferred", day: 0 },
    { kind: "day", direction: "avoided", day: 1 },
    { kind: "time", direction: "preferred", day: null, startTime: "08:30", endTime: "10:00" },
    { kind: "time", direction: "avoided", day: 4, startTime: "15:00", endTime: "17:00" },
    { kind: "group", offeringId, component: "lab", groupNumber: "G1" },
    { kind: "day-off", day: 5 },
  ],
  note: "  Prefer compact days.  ",
};
function fixture(now = new Date(deadline)) {
  let currentTermId: string | null = termId;
  const records = new Map<string, Record<string, unknown>>();
  const key = (filter: Record<string, unknown>) =>
    `${filter.studentUserId}:${filter.academicTermId}`;
  const findOne = vi.fn(
    async (filter: Record<string, unknown>) => records.get(key(filter)) ?? null,
  );
  const create = vi.fn(async (record: Record<string, unknown>) => {
    if (records.has(key(record))) throw Object.assign(new Error("duplicate"), { code: 11000 });
    const stored = { ...record, updatedAt: new Date(now) };
    records.set(key(record), stored);
    return stored;
  });
  const findOneAndUpdate = vi.fn(
    async (filter: Record<string, unknown>, update: { $set: object }) => {
      const current = records.get(key(filter));
      if (!current || current.revision !== filter.revision) return null;
      const stored = {
        ...current,
        ...update.$set,
        revision: Number(current.revision) + 1,
        updatedAt: new Date(now),
      };
      records.set(key(filter), stored);
      return stored;
    },
  );
  const getStudent = vi.fn(async (): Promise<ScheduleStudent | null> => ({
    id: "student",
    fullName: "Student",
    studentId: "64-10001",
    studentType: "advising-student" as const,
    major: "CS",
    currentSemester: 5,
    currentAcademicTermId: currentTermId,
  }));
  const getTerm = vi.fn(async (id: string) => ({
    _id: { toString: () => id },
    name: id === termId ? "Winter 2026" : "Spring 2027",
    advisingDeadline: deadline,
    swapDeadline: deadline,
  }));
  const getGroups = vi.fn(async () => [
    { offeringId, courseCode: "CSEN 501", component: "lab" as const, groupNumber: "G1" },
  ]);
  const service = createSchedulingPreferencesService({
    getStudent,
    getTerm: getTerm as unknown as NonNullable<
      Parameters<typeof createSchedulingPreferencesService>[0]
    >["getTerm"],
    getGroups,
    model: { findOne, create, findOneAndUpdate } as unknown as typeof SchedulingPreferences,
    now: () => now,
  });
  return {
    service,
    records,
    create,
    findOneAndUpdate,
    getStudent,
    getGroups,
    now,
    setCurrentTerm: (value: string | null) => {
      currentTermId = value;
    },
  };
}

describe("Scheduling preference rules", () => {
  it("submits every preference variant, preserves ranking, trims notes, and reads saved preferences", async () => {
    const { service, records, getGroups } = fixture();
    expect(await service.get(actor)).toMatchObject({
      revision: 0,
      preferences: [],
      updatedAt: null,
      canEdit: true,
    });
    const saved = await service.save(actor, input);
    expect(saved).toMatchObject({
      revision: 1,
      preferences: input.preferences,
      note: "Prefer compact days.",
      updatedAt: deadline.toISOString(),
    });
    expect(await service.get(actor)).toEqual(saved);
    expect(records.size).toBe(1);
    expect(getGroups).toHaveBeenCalledWith(termId, "CS", 5);
  });
  it("updates the whole preference list atomically using the expected revision and accepts clearing preferences", async () => {
    const { service, findOneAndUpdate } = fixture();
    await service.save(actor, input);
    const next = await service.save(actor, { ...input, revision: 1, preferences: [], note: "" });
    expect(next).toMatchObject({ revision: 2, preferences: [], note: "" });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { studentUserId: actor.id, academicTermId: termId, revision: 1 },
      { $set: { preferences: [], note: "" }, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true },
    );
  });
  it.each([0, 1])(
    "prevents lost updates from concurrent writers at revision %s",
    async (revision) => {
      const { service } = fixture();
      if (revision) await service.save(actor, input);
      const results = await Promise.allSettled([
        service.save(actor, { ...input, revision, note: "First" }),
        service.save(actor, { ...input, revision, note: "Second" }),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find(
        (result) => result.status === "rejected",
      ) as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ status: 409 });
      expect((await service.get(actor)).revision).toBe(revision + 1);
    },
  );
  it("allows the exact deadline and refuses one millisecond after it without writing", async () => {
    const { service } = fixture();
    await service.save(actor, input);
    const closed = fixture(new Date(deadline.getTime() + 1));
    await expect(closed.service.save(actor, input)).rejects.toMatchObject({ status: 403 });
    expect(closed.create).not.toHaveBeenCalled();
    expect((await closed.service.get(actor)).canEdit).toBe(false);
  });
  it("keeps persisted preferences readable after the deadline", async () => {
    const now = new Date(deadline);
    const { service } = fixture(now);
    await service.save(actor, input);
    now.setTime(deadline.getTime() + 1);
    expect(await service.get(actor)).toMatchObject({
      preferences: input.preferences,
      canEdit: false,
    });
    await expect(service.save(actor, { ...input, revision: 1 })).rejects.toMatchObject({
      status: 403,
    });
  });
  it.each(["normal-student", "advisor", "coordinator", "administrator"])(
    "rejects %s before looking up student data",
    async (role) => {
      const { service, getStudent } = fixture();
      await expect(service.get({ ...actor, role })).rejects.toBeInstanceOf(
        SchedulingPreferencesError,
      );
      await expect(service.save({ ...actor, role }, input)).rejects.toMatchObject({ status: 403 });
      expect(getStudent).not.toHaveBeenCalled();
    },
  );
  it("rejects stale terms and unavailable or unpublished group references without writing", async () => {
    const { service, create } = fixture();
    await expect(
      service.save(actor, { ...input, academicTermId: offeringId }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.save(actor, {
        ...input,
        preferences: [{ kind: "group", offeringId, component: "lab", groupNumber: "missing" }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(create).not.toHaveBeenCalled();
  });
  it("persists trimmed group numbers from the validated input", async () => {
    const { service } = fixture();
    const saved = await service.save(actor, {
      ...input,
      preferences: [{ kind: "group", offeringId, component: "lab", groupNumber: " G1 " }],
    });
    expect(saved.preferences).toEqual([
      { kind: "group", offeringId, component: "lab", groupNumber: "G1" },
    ]);
  });
  it("does not reserve capacity or modify any academic state when saving advisory preferences", async () => {
    const { service, records } = fixture();
    await service.save(actor, input);
    const record = [...records.values()][0]!;
    expect(Object.keys(record).sort()).toEqual([
      "academicTermId",
      "note",
      "preferences",
      "revision",
      "studentUserId",
      "updatedAt",
    ]);
  });
});

describe("scheduling preference contract", () => {
  it.each([
    { preferences: [{ kind: "day", direction: "preferred", day: 7 }] },
    {
      preferences: [
        { kind: "time", direction: "avoided", day: null, startTime: "10:00", endTime: "10:00" },
      ],
    },
    {
      preferences: [
        { kind: "time", direction: "preferred", day: null, startTime: "25:00", endTime: "26:00" },
      ],
    },
    { preferences: [input.preferences[0], input.preferences[0]] },
    { note: "a".repeat(1001) },
    { preferences: Array.from({ length: 31 }, () => input.preferences[0]) },
    { studentUserId: "another-student" },
    { bypassAcademicRules: true },
    { revision: -1 },
  ])("rejects malformed or unauthorized fields: %j", (invalid) => {
    expect(schedulingPreferencesInputSchema.safeParse({ ...input, ...invalid }).success).toBe(
      false,
    );
  });
});

describe("Staff view student scheduling preferences", () => {
  it("allows an advisor to view a student's submitted preferences and priority ranking", async () => {
    const { service } = fixture();
    await service.save(actor, input);

    const advisor = { id: "advisor-1", role: "advisor" };
    const result = await service.getForStudent(advisor, "student");

    expect(result).toMatchObject({
      revision: 1,
      preferences: input.preferences,
      note: "Prefer compact days.",
      updatedAt: deadline.toISOString(),
      academicTerm: { id: termId, name: "Winter 2026" },
    });
    expect(result.groups).toHaveLength(1);
  });

  it("allows a coordinator to view a student's submitted preferences", async () => {
    const { service } = fixture();
    await service.save(actor, input);

    const coordinator = { id: "coord-1", role: "coordinator" };
    const result = await service.getForStudent(coordinator, "student");

    expect(result.preferences).toHaveLength(input.preferences.length);
    expect(result.note).toBe("Prefer compact days.");
  });

  it("returns empty preferences when student has submitted none, not blocking draft creation", async () => {
    const { service } = fixture();
    const advisor = { id: "advisor-1", role: "advisor" };
    const result = await service.getForStudent(advisor, "student");

    expect(result).toMatchObject({
      revision: 0,
      preferences: [],
      note: "",
      updatedAt: null,
      academicTerm: { id: termId, name: "Winter 2026" },
    });
  });

  it("returns the latest ordered list, note, revision, and update time to staff", async () => {
    const { service, now } = fixture(new Date(deadline.getTime() - 120_000));
    await service.save(actor, input);
    now.setTime(now.getTime() + 60_000);
    const updatedPreferences = [input.preferences[4]!, input.preferences[0]!];
    await service.save(actor, {
      ...input,
      revision: 1,
      preferences: updatedPreferences,
      note: "Prefer the lab, then Sunday.",
    });

    const result = await service.getForStudent({ id: "advisor-1", role: "advisor" }, actor.id);

    expect(result).toMatchObject({
      revision: 2,
      preferences: updatedPreferences,
      note: "Prefer the lab, then Sunday.",
      updatedAt: now.toISOString(),
    });
  });

  it("isolates staff reads to the student's current academic term", async () => {
    const { service, setCurrentTerm } = fixture();
    await service.save(actor, input);
    const springTermId = "333333333333333333333333";
    setCurrentTerm(springTermId);

    const spring = await service.getForStudent({ id: "advisor-1", role: "advisor" }, actor.id);

    expect(spring).toMatchObject({
      academicTerm: { id: springTermId, name: "Spring 2027" },
      revision: 0,
      preferences: [],
      note: "",
      updatedAt: null,
    });

    setCurrentTerm(termId);
    const winter = await service.getForStudent({ id: "coord-1", role: "coordinator" }, actor.id);
    expect(winter).toMatchObject({
      academicTerm: { id: termId, name: "Winter 2026" },
      revision: 1,
      preferences: input.preferences,
      note: input.note.trim(),
    });
  });

  it("keeps staff reads available after the advising deadline", async () => {
    const { service, now } = fixture();
    await service.save(actor, input);
    now.setTime(deadline.getTime() + 1);

    const result = await service.getForStudent({ id: "advisor-1", role: "advisor" }, actor.id);

    expect(result).toMatchObject({
      preferences: input.preferences,
      note: input.note.trim(),
      canEdit: false,
    });
  });

  it("reads preferences without changing stored preference state", async () => {
    const { service, records, create, findOneAndUpdate } = fixture();
    await service.save(actor, input);
    const beforeRead = structuredClone([...records.entries()]);
    create.mockClear();
    findOneAndUpdate.mockClear();

    const result = await service.getForStudent({ id: "advisor-1", role: "advisor" }, actor.id);

    expect(result.preferences).toEqual(input.preferences);
    expect(create).not.toHaveBeenCalled();
    expect(findOneAndUpdate).not.toHaveBeenCalled();
    expect([...records.entries()]).toEqual(beforeRead);
  });

  it.each(["advising-student", "normal-student", "administrator"])(
    "forbids %s role from accessing another student's preferences",
    async (role) => {
      const { service } = fixture();
      await expect(service.getForStudent({ id: "user-1", role }, "student")).rejects.toThrow(
        SchedulingPreferencesError,
      );
    },
  );

  it("throws 404 when target student is not found or not an advising student", async () => {
    const { service, getStudent } = fixture();
    const advisor = { id: "advisor-1", role: "advisor" };

    getStudent.mockResolvedValueOnce(null);
    await expect(service.getForStudent(advisor, "non-existent")).rejects.toMatchObject({
      status: 404,
      message: "Advising student not found.",
    });

    getStudent.mockResolvedValueOnce({
      id: "norm",
      fullName: "Normal",
      studentId: "64-20002",
      studentType: "normal-student" as const,
      major: "CS",
      currentSemester: 3,
      currentAcademicTermId: termId,
    });
    await expect(service.getForStudent(advisor, "norm")).rejects.toMatchObject({
      status: 404,
      message: "Advising student not found.",
    });
  });

  it("throws 404 when target student current academic term is unavailable", async () => {
    const { service, getStudent } = fixture();
    const advisor = { id: "advisor-1", role: "advisor" };

    getStudent.mockResolvedValueOnce({
      id: "student",
      fullName: "Student",
      studentId: "64-10001",
      studentType: "advising-student" as const,
      major: "CS",
      currentSemester: 5,
      currentAcademicTermId: null,
    });
    await expect(service.getForStudent(advisor, "student")).rejects.toMatchObject({
      status: 404,
      message: "Student current academic term is unavailable.",
    });
  });
});
