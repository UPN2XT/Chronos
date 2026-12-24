import type { ClientSession } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StandardScheduleTemplate, StudentSchedule } from "./model.js";
import {
  createStandardTemplateCreator,
  createStandardScheduleTemplate,
  getTemplateCreationOptions,
  type StandardTemplateCreation,
} from "./standard-template-creation.js";
import type { StandardScheduleTemplateView } from "./standard-template-service.js";
import { getAcademicTerm, termService } from "../terms/service.js";
import { getCoursesByCodes } from "../courses/service.js";
import { getPublishedScheduleOfferings, getTermOfferings } from "../offerings/service.js";

const { session } = vi.hoisted(() => ({ session: {} as ClientSession }));
vi.mock("../terms/service.js", () => ({
  getAcademicTerm: vi.fn(),
  termService: { listTerms: vi.fn() },
}));
vi.mock("../courses/service.js", () => ({ getCoursesByCodes: vi.fn() }));
vi.mock("../offerings/service.js", () => ({
  getTermOfferings: vi.fn(),
  getPublishedScheduleOfferings: vi.fn(),
  withOfferingMutation: async (_term: string, operation: (s: ClientSession) => Promise<unknown>) =>
    operation(session),
}));
afterEach(() => vi.restoreAllMocks());

const key = {
  academicTermId: "c31000000000000000000001",
  major: "CS" as const,
  semester: 6,
  groupNumber: "2",
};
const assignment = {
  courseCode: "CSEN 601",
  offeringRevision: 3,
  slotIds: ["lecture-1-1", "lecture-1-2", "tutorial-1-1"],
};
const input: StandardTemplateCreation = { ...key, assignments: [assignment] };
const course = {
  code: assignment.courseCode,
  name: "Architecture",
  requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
};
const slot = {
  id: "lecture-1-1",
  component: "lecture",
  groupNumber: "1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1",
  maximumCapacity: 100,
  assignedStudentCount: 20,
};
const offering = {
  academicTermId: key.academicTermId,
  courseCode: assignment.courseCode,
  published: true,
  revision: 3,
  eligibleGroups: [{ major: "CS", semester: 6 }],
  slots: [
    slot,
    { ...slot, id: "lecture-1-2", sessionNumber: 2, day: 1 },
    { ...slot, id: "tutorial-1-1", component: "tutorial", day: 2 },
  ],
};
const created: StandardScheduleTemplateView = { ...input, id: "template-1", published: true };
function harness() {
  const deps = {
    transaction: vi.fn(
      async (
        _term: string,
        operation: (s: ClientSession) => Promise<StandardScheduleTemplateView>,
      ) => operation(session),
    ),
    term: vi.fn(async () => ({}) as unknown | null),
    exists: vi.fn(async () => false),
    courses: vi.fn(async () => [course]),
    offerings: vi.fn(async () => [structuredClone(offering)]),
    insert: vi.fn(async () => created),
  };
  return { deps, run: createStandardTemplateCreator(deps) };
}

describe("Standard template creation", () => {
  it("validates term/course/offering snapshots and inserts inside the offering transaction", async () => {
    const { deps, run } = harness();
    expect(await run(input)).toEqual(created);
    expect(deps.transaction).toHaveBeenCalledWith(key.academicTermId, expect.any(Function));
    expect(deps.term).toHaveBeenCalledWith(key.academicTermId, session);
    expect(deps.exists).toHaveBeenCalledWith(key, session);
    expect(deps.courses).toHaveBeenCalledWith([assignment.courseCode], session);
    expect(deps.offerings).toHaveBeenCalledWith(
      key.academicTermId,
      [assignment.courseCode],
      session,
    );
    expect(deps.insert).toHaveBeenCalledWith(input, session);
  });
  it("rejects a missing academic term before academic reads and inserts", async () => {
    const { deps, run } = harness();
    deps.term.mockResolvedValue(null);
    await expect(run(input)).rejects.toMatchObject({ status: 400 });
    expect(deps.courses).not.toHaveBeenCalled();
    expect(deps.insert).not.toHaveBeenCalled();
  });
  it("rejects an existing compound key without overwriting it", async () => {
    const { deps, run } = harness();
    deps.exists.mockResolvedValue(true);
    await expect(run(input)).rejects.toMatchObject({ status: 409 });
    expect(deps.courses).not.toHaveBeenCalled();
    expect(deps.insert).not.toHaveBeenCalled();
  });
  it("maps a raced database unique-key insert to a conflict", async () => {
    const { deps, run } = harness();
    deps.insert.mockRejectedValue({ code: 11000 });
    await expect(run(input)).rejects.toMatchObject({ status: 409 });
  });
  it("propagates transaction failure rather than claiming creation succeeded", async () => {
    const { deps, run } = harness();
    deps.transaction.mockRejectedValue(new Error("Transaction aborted"));
    await expect(run(input)).rejects.toThrow("Transaction aborted");
    expect(deps.insert).not.toHaveBeenCalled();
  });
  it.each([
    ["empty courses", []],
    ["duplicate course", [assignment, assignment]],
    ["missing required session", [{ ...assignment, slotIds: ["lecture-1-1", "tutorial-1-1"] }]],
    ["unknown slot", [{ ...assignment, slotIds: [...assignment.slotIds, "unknown"] }]],
    ["duplicate slot", [{ ...assignment, slotIds: [...assignment.slotIds, "lecture-1-1"] }]],
    ["stale revision", [{ ...assignment, offeringRevision: 2 }]],
  ])("rejects %s without inserting a template", async (_case, assignments) => {
    const { deps, run } = harness();
    await expect(
      run({ ...input, assignments: assignments as typeof input.assignments }),
    ).rejects.toMatchObject({ status: 400 });
    expect(deps.insert).not.toHaveBeenCalled();
  });
  it.each([
    "unpublished",
    "wrong term",
    "wrong major",
    "wrong semester",
    "clash",
    "mixed groups",
    "missing offering",
    "missing catalogue course",
    "over capacity",
    "missing requirements",
  ])("rejects %s", async (kind) => {
    const { deps, run } = harness();
    const changed = structuredClone(offering);
    if (kind === "unpublished") changed.published = false;
    if (kind === "wrong term") changed.academicTermId = "another-term";
    if (kind === "wrong major") changed.eligibleGroups = [{ major: "DMET", semester: 6 }];
    if (kind === "wrong semester") changed.eligibleGroups = [{ major: "CS", semester: 5 }];
    if (kind === "clash") changed.slots[1]!.day = changed.slots[0]!.day;
    if (kind === "mixed groups") changed.slots[1]!.groupNumber = "2";
    if (kind === "over capacity") changed.slots[0]!.assignedStudentCount = 101;
    deps.offerings.mockResolvedValue(kind === "missing offering" ? [] : [changed]);
    if (kind === "missing catalogue course") deps.courses.mockResolvedValue([]);
    if (kind === "missing requirements")
      deps.courses.mockResolvedValue([
        { ...course, requiredSessions: undefined } as unknown as typeof course,
      ]);
    await expect(run(input)).rejects.toMatchObject({ status: 400 });
    expect(deps.insert).not.toHaveBeenCalled();
  });
  it("the production insert creates a published template without assigning students or reserving seats", async () => {
    vi.mocked(getAcademicTerm).mockResolvedValue({} as never);
    vi.mocked(getCoursesByCodes).mockResolvedValue([course] as never);
    vi.mocked(getTermOfferings).mockResolvedValue([offering] as never);
    const exists = vi
      .spyOn(StandardScheduleTemplate, "exists")
      .mockReturnValue({ session: async () => null } as never);
    const insert = vi
      .spyOn(StandardScheduleTemplate, "create")
      .mockResolvedValue([
        { toObject: () => ({ ...created, _id: { toString: () => created.id } }) },
      ] as never);
    const studentWrite = vi.spyOn(StudentSchedule, "findOneAndUpdate");
    expect(await createStandardScheduleTemplate(input)).toEqual(created);
    expect(exists).toHaveBeenCalledWith(key);
    expect(insert).toHaveBeenCalledWith([{ ...input, published: true }], { session });
    expect(studentWrite).not.toHaveBeenCalled();
  });
});

describe("Coordinator template creation choices", () => {
  it("returns readable term choices before scope selection without loading all offerings", async () => {
    vi.mocked(termService.listTerms).mockResolvedValue([
      { id: key.academicTermId, name: "Winter 2026", academicYear: "2026/2027" },
    ] as never);
    vi.mocked(getPublishedScheduleOfferings).mockClear();
    expect(await getTemplateCreationOptions({})).toMatchObject({
      terms: [{ name: "Winter 2026" }],
      offerings: [],
    });
    expect(getPublishedScheduleOfferings).not.toHaveBeenCalled();
  });
  it("reads published offerings for only the selected term, major and semester", async () => {
    vi.mocked(termService.listTerms).mockResolvedValue([{ id: key.academicTermId }] as never);
    vi.mocked(getPublishedScheduleOfferings).mockResolvedValue([]);
    await getTemplateCreationOptions({
      academicTermId: key.academicTermId,
      major: "CS",
      semester: 6,
    });
    expect(getPublishedScheduleOfferings).toHaveBeenCalledWith(key.academicTermId, "CS", 6);
    await expect(
      getTemplateCreationOptions({
        academicTermId: "c31000000000000000000002",
        major: "CS",
        semester: 6,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
