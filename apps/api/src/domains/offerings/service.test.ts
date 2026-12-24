import { Types } from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCoursesByCodes } from "../courses/service.js";
import { StandardScheduleTemplate } from "../schedules/model.js";
import {
  findOfferingScheduleReferences,
  findStudentScheduleReferencesForOffering,
} from "../schedules/offering-references.js";
import { findReleasedScheduleStageForCourse } from "../schedules/service.js";
import { getAcademicTerm } from "../terms/service.js";
import type { CreateOfferingInput } from "./contract.js";
import { CourseOffering } from "./model.js";
import {
  DuplicateOfferingError,
  InvalidOfferingError,
  OfferingChangedError,
  OfferingHasAssignmentsError,
  OfferingPublicationBlockedError,
  OfferingReferenceError,
  OfferingScheduleConflictError,
  buildOfferingSlots,
  createOffering,
  deleteOffering,
  deleteOfferingSlot,
  isCourseCodeOffered,
  listOfferingsForTerm,
  getOfferingById,
  getPublishedScheduleOfferings,
  setOfferingPublication,
  updateOffering,
} from "./service.js";

vi.mock("../terms/service.js", () => ({ getAcademicTerm: vi.fn() }));
vi.mock("../courses/service.js", () => ({ getCoursesByCodes: vi.fn() }));
vi.mock("../schedules/service.js", () => ({ findReleasedScheduleStageForCourse: vi.fn() }));
vi.mock("../schedules/offering-references.js", () => ({
  findOfferingScheduleReferences: vi.fn(),
  findStudentScheduleReferencesForOffering: vi.fn(),
}));
vi.mock("./mutation.js", () => ({
  withOfferingMutation: (_termId: string, mutate: (session: null) => Promise<unknown>) =>
    mutate(null),
}));

afterEach(() => vi.restoreAllMocks());

const persistedTermId = "c31000000000000000000001";
const persistedOfferingId = "c31000000000000000000023";

function query<T>(value: T) {
  return { lean: async () => value, session: () => query(value) };
}

function persistedOffering(
  overrides: Partial<ConstructorParameters<typeof CourseOffering>[0]> = {},
) {
  return new CourseOffering({
    _id: persistedOfferingId,
    academicTermId: persistedTermId,
    courseCode: "CSEN 501",
    revision: 2,
    published: true,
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
        maximumCapacity: 40,
        assignedStudentCount: 15,
      },
      {
        id: "tutorial-1-1",
        component: "tutorial",
        groupNumber: "1",
        sessionNumber: 1,
        day: 2,
        startTime: "10:45",
        endTime: "12:45",
        room: "C1.102",
        maximumCapacity: 40,
        assignedStudentCount: 20,
      },
    ],
    ...overrides,
  }).toObject();
}

function catalogueCourse(code = "CSEN 501") {
  return {
    code,
    name: code === "CSEN 501" ? "Computer Networks" : "Software Engineering",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
    requiredSessions:
      code === "CSEN 501"
        ? { lecture: 1, tutorial: 1, lab: 0 }
        : { lecture: 1, tutorial: 0, lab: 0 },
  };
}

function mockOfferingDependencies({
  studentSchedules = [],
  templates = [],
  offerings = [],
  updated,
}: {
  studentSchedules?: unknown[];
  templates?: unknown[];
  offerings?: unknown[];
  updated?: unknown;
} = {}) {
  vi.mocked(findOfferingScheduleReferences).mockResolvedValue({
    studentSchedules,
    standardTemplates: templates,
  } as never);
  vi.mocked(findStudentScheduleReferencesForOffering).mockResolvedValue(studentSchedules as never);
  vi.spyOn(StandardScheduleTemplate, "updateMany").mockResolvedValue({ modifiedCount: 0 } as never);
  vi.mocked(getCoursesByCodes).mockImplementation(
    async (codes) => [...codes].map((code) => catalogueCourse(code)) as never,
  );
  vi.mocked(getAcademicTerm).mockResolvedValue({
    _id: persistedTermId,
    name: "Winter 2026",
    academicYear: "2025/2026",
    season: "winter",
  } as never);
  vi.spyOn(CourseOffering, "find").mockReturnValue(query(offerings) as never);
  vi.spyOn(CourseOffering, "findOneAndUpdate").mockReturnValue(query(updated) as never);
  vi.spyOn(CourseOffering, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);
}

describe("course-code references", () => {
  it.each([
    [{ _id: "offering" }, true],
    [null, false],
  ])("answers from CourseOffering.courseCode (%o)", async (found, expected) => {
    const exists = vi.spyOn(CourseOffering, "exists").mockResolvedValue(found as never);
    expect(await isCourseCodeOffered("CSEN 102")).toBe(expected);
    expect(exists).toHaveBeenCalledWith({ courseCode: "CSEN 102" });
  });
});

describe("offering views", () => {
  it("returns only published choices for the selected template term and eligible major/semester", async () => {
    const current = persistedOffering();
    mockOfferingDependencies();
    const sort = vi.fn(() => query([current]));
    const find = vi.spyOn(CourseOffering, "find").mockReturnValue({ sort } as never);
    const choices = await getPublishedScheduleOfferings(persistedTermId, "CS", 5);
    expect(find).toHaveBeenCalledWith({
      academicTermId: persistedTermId,
      published: true,
      eligibleGroups: { $elemMatch: { major: "CS", semester: 5 } },
    });
    expect(sort).toHaveBeenCalledWith({ courseCode: 1 });
    expect(choices[0]).toMatchObject({
      course: { code: "CSEN 501", name: "Computer Networks" },
      published: true,
      revision: 2,
      eligibleGroups: [{ major: "CS", semester: 5 }],
    });
    expect(choices[0]?.slots).toHaveLength(2);
  });

  it("returns complete term details and calculated slot capacities", async () => {
    const current = persistedOffering();
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies();
    const view = await getOfferingById(persistedOfferingId);
    expect(view).toMatchObject({
      academicTerm: { name: "Winter 2026", academicYear: "2025/2026" },
      instructors: ["Dr. Networks"],
      eligibleGroups: [{ major: "CS", semester: 5 }],
      published: true,
      slots: [
        { id: "lecture-1-1", assignedStudentCount: 15, maximumCapacity: 40, remainingCapacity: 25 },
        { id: "tutorial-1-1", remainingCapacity: 20 },
      ],
    });
    expect(current.slots[0]).not.toHaveProperty("remainingCapacity");
  });

  it("scopes the offering list to the selected academic term", async () => {
    mockOfferingDependencies();
    vi.mocked(CourseOffering.find).mockReturnValue({
      sort: () => query([persistedOffering()]),
    } as never);
    const result = await listOfferingsForTerm(persistedTermId);
    expect(CourseOffering.find).toHaveBeenCalledWith({ academicTermId: persistedTermId });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ published: true, slotCount: 2, remainingCapacity: 45 });
  });
});

describe("course offering creation", () => {
  const termId = new Types.ObjectId();
  const course = {
    code: "CSEN 501",
    name: "Computer Networks",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
  };
  const input = (): CreateOfferingInput => ({
    academicTermId: termId.toString(),
    courseCode: "CSEN 501",
    instructors: ["Dr. Networks", "Dr. Networks", "Eng. Labs"],
    eligibleGroups: [
      { major: "CS", semester: 5 },
      { major: "CS", semester: 5 },
      { major: "DMET", semester: 5 },
    ],
    published: false,
    slots: [
      {
        component: "lecture",
        groupNumber: "1",
        day: 0,
        startTime: "08:30",
        endTime: "10:30",
        room: "C1.101",
        maximumCapacity: 120,
      },
      {
        component: "lecture",
        groupNumber: "1",
        day: 2,
        startTime: "08:30",
        endTime: "10:30",
        room: "C1.101",
        maximumCapacity: 120,
      },
      {
        component: "tutorial",
        groupNumber: "3",
        day: 1,
        startTime: "10:45",
        endTime: "12:15",
        room: "C3.204",
        maximumCapacity: 30,
      },
      {
        component: "lab",
        groupNumber: "2",
        day: 4,
        startTime: "13:00",
        endTime: "14:30",
        room: "C7.201",
        maximumCapacity: 20,
      },
    ],
  });

  let create: ReturnType<typeof vi.spyOn>;
  let exists: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.mocked(getAcademicTerm).mockResolvedValue({ _id: termId } as never);
    vi.mocked(getCoursesByCodes).mockResolvedValue([
      { ...course, requiredSessions: { lecture: 2, tutorial: 1, lab: 1 } },
    ] as never);
    exists = vi.spyOn(CourseOffering, "exists").mockResolvedValue(null as never);
    vi.spyOn(CourseOffering, "find").mockReturnValue(query([]) as never);
    create = vi.spyOn(CourseOffering, "create").mockImplementation((async (doc: unknown) => {
      const offering = new CourseOffering(doc);
      await offering.validate();
      return offering;
    }) as never);
  });

  it("persists the offering through the existing model and returns its detail view", async () => {
    const view = await createOffering(input());
    expect(getAcademicTerm).toHaveBeenCalledWith(termId.toString());
    expect(getCoursesByCodes).toHaveBeenCalledWith(["CSEN 501"]);
    expect(exists).toHaveBeenCalledWith({
      academicTermId: termId.toString(),
      courseCode: "CSEN 501",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(view).toMatchObject({
      academicTermId: termId.toString(),
      course: { code: "CSEN 501", name: "Computer Networks", creditHours: 4 },
      revision: 1,
      published: false,
      instructors: ["Dr. Networks", "Eng. Labs"],
      eligibleGroups: [
        { major: "CS", semester: 5 },
        { major: "DMET", semester: 5 },
      ],
      slotCount: 4,
      maximumCapacity: 290,
      assignedStudentCount: 0,
      remainingCapacity: 290,
    });
    expect(view.id).toMatch(/^[a-f\d]{24}$/);
  });

  it("records every group's type, number, day, times, room and capacity", async () => {
    const view = await createOffering(input());
    expect(view.slots).toEqual([
      {
        id: "lecture-1-1",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 0,
        startTime: "08:30",
        endTime: "10:30",
        room: "C1.101",
        instructor: null,
        maximumCapacity: 120,
        assignedStudentCount: 0,
        remainingCapacity: 120,
      },
      {
        id: "lecture-1-2",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 2,
        day: 2,
        startTime: "08:30",
        endTime: "10:30",
        room: "C1.101",
        instructor: null,
        maximumCapacity: 120,
        assignedStudentCount: 0,
        remainingCapacity: 120,
      },
      {
        id: "tutorial-3-1",
        component: "tutorial",
        groupNumber: "3",
        sessionNumber: 1,
        day: 1,
        startTime: "10:45",
        endTime: "12:15",
        room: "C3.204",
        instructor: null,
        maximumCapacity: 30,
        assignedStudentCount: 0,
        remainingCapacity: 30,
      },
      {
        id: "lab-2-1",
        component: "lab",
        groupNumber: "2",
        sessionNumber: 1,
        day: 4,
        startTime: "13:00",
        endTime: "14:30",
        room: "C7.201",
        instructor: null,
        maximumCapacity: 20,
        assignedStudentCount: 0,
        remainingCapacity: 20,
      },
    ]);
  });

  it("stores a zero assigned-student count and never stores remaining capacity", async () => {
    const tampered = input();
    tampered.slots = tampered.slots.map((slot) => ({
      ...slot,
      assignedStudentCount: 50,
      remainingCapacity: 999,
    })) as never;
    await createOffering(tampered);
    const stored = create.mock.calls[0]![0] as { slots: Record<string, unknown>[] };
    for (const slot of stored.slots) {
      expect(slot.assignedStudentCount).toBe(0);
      expect(slot).not.toHaveProperty("remainingCapacity");
    }
  });

  it("stores the published status chosen by the administrator", async () => {
    expect((await createOffering({ ...input(), published: true })).published).toBe(true);
    expect((await createOffering({ ...input(), published: false })).published).toBe(false);
  });

  it("rejects a term that does not exist without writing", async () => {
    vi.mocked(getAcademicTerm).mockResolvedValueOnce(null);
    await expect(createOffering(input())).rejects.toThrow(
      new OfferingReferenceError("The selected academic term does not exist."),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects publishing when the course-required meetings are incomplete", async () => {
    vi.mocked(getCoursesByCodes).mockResolvedValue([
      { ...course, requiredSessions: { lecture: 2, tutorial: 1, lab: 1 } },
    ] as never);
    await expect(
      createOffering({ ...input(), published: true, slots: input().slots.slice(0, 3) }),
    ).rejects.toThrow("Add at least one lab group");
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a term room conflict before inserting the offering", async () => {
    const other = persistedOffering({
      courseCode: "CSEN 502",
      slots: [
        {
          ...persistedOffering().slots[0]!,
          id: "lecture-4-1",
          room: input().slots[0]!.room,
          instructor: null,
        },
      ],
    });
    vi.spyOn(CourseOffering, "find").mockReturnValue(query([other]) as never);
    await expect(createOffering(input())).rejects.toBeInstanceOf(OfferingScheduleConflictError);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects an instructor assigned to an overlapping offering slot", async () => {
    const other = persistedOffering({
      courseCode: "CSEN 502",
      slots: [
        {
          ...persistedOffering().slots[0]!,
          id: "lecture-4-1",
          room: "A DIFFERENT ROOM",
          instructor: "Dr. Networks",
        },
      ],
    });
    vi.spyOn(CourseOffering, "find").mockReturnValue(query([other]) as never);
    await expect(createOffering(input())).rejects.toThrow("has instructor dr. networks");
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a course that is not in the catalogue without writing", async () => {
    vi.mocked(getCoursesByCodes).mockResolvedValueOnce([]);
    await expect(createOffering(input())).rejects.toThrow(
      new OfferingReferenceError("The selected course does not exist in the course catalogue."),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a second offering of the same course in the same term", async () => {
    exists.mockResolvedValueOnce({ _id: new Types.ObjectId() } as never);
    await expect(createOffering(input())).rejects.toBeInstanceOf(DuplicateOfferingError);
    expect(create).not.toHaveBeenCalled();
  });

  it("maps a concurrent unique-index violation to a duplicate offering", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("E11000 duplicate key"), { code: 11000 }));
    await expect(createOffering(input())).rejects.toBeInstanceOf(DuplicateOfferingError);
  });

  it("propagates unexpected persistence errors", async () => {
    create.mockRejectedValueOnce(new Error("connection lost"));
    await expect(createOffering(input())).rejects.toThrow("connection lost");
  });
});

describe("offering slot construction", () => {
  it("numbers sessions within each type and group in submission order", () => {
    const slot = { day: 0, startTime: "08:30", endTime: "10:00", room: "R", maximumCapacity: 5 };
    const built = buildOfferingSlots([
      { ...slot, component: "tutorial", groupNumber: "1" },
      { ...slot, component: "tutorial", groupNumber: "2" },
      { ...slot, component: "tutorial", groupNumber: "1" },
      { ...slot, component: "lab", groupNumber: "1" },
    ]);
    expect(built.map((s) => [s.id, s.sessionNumber])).toEqual([
      ["tutorial-1-1", 1],
      ["tutorial-2-1", 1],
      ["tutorial-1-2", 2],
      ["lab-1-1", 1],
    ]);
    expect(built.every((s) => s.assignedStudentCount === 0 && s.instructor === null)).toBe(true);
  });
});

describe("course offering updates", () => {
  it.each(["student", "template"])(
    "checks %s conflicts even when the offering revision is already stale",
    async (source) => {
      const current = persistedOffering();
      const assignments = [
        {
          courseCode: current.courseCode,
          offeringRevision: 1,
          slotIds: current.slots.map((slot) => slot.id),
        },
      ];
      vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
      mockOfferingDependencies({
        studentSchedules: source === "student" ? [{ assignments }] : [],
        templates: source === "template" ? [{ assignments }] : [],
        offerings: [current],
      });
      const slots = current.slots.map((slot) => ({
        ...slot,
        day: 0,
        startTime: "09:00",
        endTime: "10:00",
      }));
      await expect(updateOffering(persistedOfferingId, { slots })).rejects.toThrow(
        OfferingScheduleConflictError,
      );
      expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );
  it("does not invalidate schedules when saving unchanged data", async () => {
    const current = persistedOffering();
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies();
    await expect(
      updateOffering(persistedOfferingId, { instructors: current.instructors }),
    ).resolves.toMatchObject({ revision: 2 });
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it("rejects removing assigned slots through PATCH", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies();
    await expect(updateOffering(persistedOfferingId, { slots: [] })).rejects.toThrow(
      OfferingHasAssignmentsError,
    );
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects a stale edit form before saving", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies();
    await expect(
      updateOffering(persistedOfferingId, { expectedRevision: 1, instructors: ["Dr. New"] }),
    ).rejects.toThrow(OfferingChangedError);
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each(["room", "instructor"])(
    "rejects a new %s booking conflict without student schedules",
    async (resource) => {
      const current = persistedOffering();
      const other = persistedOffering({
        _id: "c31000000000000000000024",
        courseCode: "CSEN 502",
        slots: [
          {
            ...current.slots[0]!,
            id: "other",
            day: 1,
            room: resource === "room" ? "C1.101" : "Elsewhere",
            instructor: "Dr. Networks",
          },
        ],
      });
      vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
      mockOfferingDependencies({ offerings: [current, other] });
      await expect(
        updateOffering(persistedOfferingId, {
          slots: current.slots.map((slot, index) => ({
            ...slot,
            component: slot.component,
            day: index === 0 ? 1 : slot.day,
          })),
        }),
      ).rejects.toThrow(OfferingScheduleConflictError);
      expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );

  it("rejects an instructor-only edit that adds an instructor conflict in another room", async () => {
    const current = persistedOffering();
    const other = persistedOffering({
      _id: "c31000000000000000000024",
      courseCode: "CSEN 502",
      instructors: ["Dr. Routing"],
      slots: [
        {
          ...current.slots[0]!,
          id: "other",
          room: "C1.999",
          instructor: null,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ offerings: [current, other] });

    await expect(
      updateOffering(persistedOfferingId, {
        instructors: ["Dr. Networks", "Dr. Routing"],
      }),
    ).rejects.toThrow(OfferingScheduleConflictError);
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("allows an instructor-only edit that removes an existing instructor conflict", async () => {
    const current = persistedOffering({ instructors: ["Dr. Networks", "Dr. Routing"] });
    const other = persistedOffering({
      _id: "c31000000000000000000024",
      courseCode: "CSEN 502",
      instructors: ["Dr. Routing"],
      slots: [
        {
          ...current.slots[0]!,
          id: "other",
          room: "C1.999",
          instructor: null,
        },
      ],
    });
    const updated = persistedOffering({ revision: 3, instructors: ["Dr. Networks"] });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ offerings: [current, other], updated });

    await expect(
      updateOffering(persistedOfferingId, { instructors: ["Dr. Networks"] }),
    ).resolves.toMatchObject({ revision: 3, instructors: ["Dr. Networks"] });
  });

  it("checks older student assignments when deleting a slot", async () => {
    const current = persistedOffering();
    for (const slot of current.slots) slot.assignedStudentCount = 0;
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      studentSchedules: [
        {
          assignments: [
            {
              courseCode: current.courseCode,
              offeringRevision: 1,
              slotIds: [current.slots[0]!.id],
            },
          ],
        },
      ],
    });
    await expect(deleteOfferingSlot(persistedOfferingId, current.slots[0]!.id)).rejects.toThrow(
      OfferingHasAssignmentsError,
    );
    expect(findStudentScheduleReferencesForOffering).toHaveBeenCalledWith(
      persistedTermId,
      current.courseCode,
      null,
    );
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it("updates editable fields while preserving assigned counts and computing remaining capacity", async () => {
    const current = persistedOffering();
    current.slots.splice(1);
    const updated = persistedOffering({
      revision: 3,
      instructors: ["Dr. Routing"],
      slots: [
        {
          id: "lecture-1-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 1,
          startTime: "09:00",
          endTime: "11:00",
          room: "C1.201",
          instructor: "Dr. Routing",
          maximumCapacity: 30,
          assignedStudentCount: 15,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ updated });
    vi.mocked(getCoursesByCodes).mockResolvedValue([
      { ...catalogueCourse(), requiredSessions: { lecture: 1, tutorial: 0, lab: 0 } },
    ] as never);

    const result = await updateOffering(persistedOfferingId, {
      instructors: ["Dr. Routing"],
      slots: [
        {
          id: "lecture-1-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 1,
          startTime: "09:00",
          endTime: "11:00",
          room: "C1.201",
          instructor: "Dr. Routing",
          maximumCapacity: 30,
        },
      ],
    });

    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: persistedOfferingId, revision: 2, slots: current.slots },
      expect.objectContaining({
        $inc: { revision: 1 },
        $set: expect.objectContaining({
          instructors: ["Dr. Routing"],
          slots: [expect.objectContaining({ id: "lecture-1-1", assignedStudentCount: 15 })],
        }),
      }),
      { returnDocument: "after", runValidators: true, session: null },
    );
    expect(result).toMatchObject({
      academicTerm: { name: "Winter 2026", academicYear: "2025/2026", season: "winter" },
      revision: 3,
      maximumCapacity: 30,
      assignedStudentCount: 15,
      remainingCapacity: 15,
      slots: [{ id: "lecture-1-1", assignedStudentCount: 15, remainingCapacity: 15 }],
    });
  });

  it("rejects reducing slot capacity below assigned students before saving", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies();

    await expect(
      updateOffering(persistedOfferingId, {
        slots: [
          {
            id: "tutorial-1-1",
            component: "tutorial",
            groupNumber: "1",
            sessionNumber: 1,
            day: 2,
            startTime: "10:45",
            endTime: "12:45",
            room: "C1.102",
            maximumCapacity: 19,
          },
        ],
      }),
    ).rejects.toThrow(InvalidOfferingError);
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects slot updates that would create conflicts in current schedules", async () => {
    const current = persistedOffering();
    const otherOffering = persistedOffering({
      _id: "c31000000000000000000024",
      courseCode: "CSEN 502",
      revision: 1,
      slots: [
        {
          id: "lecture-2-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 1,
          startTime: "09:30",
          endTime: "11:30",
          room: "C1.301",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      studentSchedules: [
        {
          academicTermId: persistedTermId,
          requiredCourseCodes: [],
          assignments: [
            {
              courseCode: "CSEN 501",
              offeringRevision: 2,
              slotIds: ["lecture-1-1", "tutorial-1-1"],
            },
            { courseCode: "CSEN 502", offeringRevision: 1, slotIds: ["lecture-2-1"] },
          ],
        },
      ],
      offerings: [current, otherOffering],
    });

    await expect(
      updateOffering(persistedOfferingId, {
        slots: [
          {
            id: "lecture-1-1",
            component: "lecture",
            groupNumber: "1",
            sessionNumber: 1,
            day: 1,
            startTime: "09:00",
            endTime: "11:00",
            room: "C1.201",
            maximumCapacity: 40,
          },
          {
            id: "tutorial-1-1",
            component: "tutorial",
            groupNumber: "1",
            sessionNumber: 1,
            day: 2,
            startTime: "10:45",
            endTime: "12:45",
            room: "C1.102",
            maximumCapacity: 40,
          },
        ],
      }),
    ).rejects.toThrow(OfferingScheduleConflictError);
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("does not reject an update because another assigned offering was already stale", async () => {
    const current = persistedOffering();
    const updated = persistedOffering({
      revision: 3,
      instructors: ["Dr. Networks", "Dr. Routing"],
    });
    const staleOtherOffering = persistedOffering({
      _id: "c31000000000000000000024",
      courseCode: "CSEN 502",
      revision: 2,
      slots: [
        {
          id: "lecture-2-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 1,
          startTime: "13:00",
          endTime: "15:00",
          room: "C1.301",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      studentSchedules: [
        {
          academicTermId: persistedTermId,
          requiredCourseCodes: [],
          assignments: [
            {
              courseCode: "CSEN 501",
              offeringRevision: 2,
              slotIds: ["lecture-1-1", "tutorial-1-1"],
            },
            { courseCode: "CSEN 502", offeringRevision: 1, slotIds: ["lecture-2-1"] },
          ],
        },
      ],
      offerings: [current, staleOtherOffering],
      updated,
    });

    await expect(
      updateOffering(persistedOfferingId, {
        instructors: ["Dr. Networks", "Dr. Routing"],
      }),
    ).resolves.toMatchObject({ revision: 3, instructors: ["Dr. Networks", "Dr. Routing"] });
  });

  it("reports a concurrent revision change", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies({ updated: null });

    await expect(updateOffering(persistedOfferingId, { published: false })).rejects.toThrow(
      OfferingChangedError,
    );
  });
});

describe("course offering deletion", () => {
  it("deletes an offering only when no assigned students or schedule assignments remain", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies();

    await expect(deleteOffering(persistedOfferingId)).resolves.toBe(true);
    expect(StandardScheduleTemplate.updateMany).not.toHaveBeenCalled();
    expect(CourseOffering.deleteOne).toHaveBeenCalledWith({
      _id: persistedOfferingId,
      revision: 2,
      slots: current.slots,
    });
  });

  it("blocks deleting an offering with assigned students", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies();

    await expect(deleteOffering(persistedOfferingId)).rejects.toThrow(OfferingHasAssignmentsError);
    expect(CourseOffering.deleteOne).not.toHaveBeenCalled();
  });

  it("blocks deleting an offering referenced by current schedules", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      studentSchedules: [
        {
          academicTermId: persistedTermId,
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 2, slotIds: ["lecture-1-1"] }],
        },
      ],
    });

    await expect(deleteOffering(persistedOfferingId)).rejects.toThrow(OfferingHasAssignmentsError);
    expect(CourseOffering.deleteOne).not.toHaveBeenCalled();
  });

  it("allows deleting an unassigned offering that is only referenced by a standard template", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      templates: [
        {
          academicTermId: persistedTermId,
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 2, slotIds: ["lecture-1-1"] }],
        },
      ],
    });

    await expect(deleteOffering(persistedOfferingId)).resolves.toBe(true);
    expect(CourseOffering.deleteOne).toHaveBeenCalledWith({
      _id: persistedOfferingId,
      revision: 2,
      slots: current.slots,
    });
  });

  it("deletes an unassigned slot and increments the offering revision", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
        {
          id: "tutorial-1-1",
          component: "tutorial",
          groupNumber: "1",
          sessionNumber: 1,
          day: 2,
          startTime: "10:45",
          endTime: "12:45",
          room: "C1.102",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
        {
          id: "lecture-2-1",
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 3,
          startTime: "08:30",
          endTime: "10:30",
          room: "C1.103",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    const remaining = current.slots.slice(1);
    const updated = { ...current, revision: 3, slots: remaining };
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ updated });

    const result = await deleteOfferingSlot(persistedOfferingId, "lecture-1-1");

    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: persistedOfferingId, revision: 2, slots: current.slots },
      { $set: { slots: remaining }, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true },
    );
    expect(result).toMatchObject({
      revision: 3,
      slots: [{ id: "tutorial-1-1" }, { id: "lecture-2-1" }],
    });
  });

  it.each(["lecture", "tutorial", "lab"] as const)(
    "keeps a published offering complete when deleting its last %s slot",
    async (component) => {
      const current = persistedOffering({
        slots: (["lecture", "tutorial", "lab"] as const).map((kind, day) => ({
          id: `${kind}-1-1`,
          component: kind,
          groupNumber: "1",
          sessionNumber: 1,
          day,
          startTime: "08:30",
          endTime: "10:30",
          room: `C1.10${day}`,
          maximumCapacity: 40,
          assignedStudentCount: 0,
        })),
      });
      vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
      mockOfferingDependencies();
      vi.mocked(getCoursesByCodes).mockImplementation(
        async (codes) =>
          codes.map((code) => ({
            ...catalogueCourse(code),
            requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
          })) as never,
      );

      await expect(deleteOfferingSlot(persistedOfferingId, `${component}-1-1`)).rejects.toThrow(
        InvalidOfferingError,
      );
      expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );

  it("allows removing the last slot from an unpublished offering", async () => {
    const current = persistedOffering({
      published: false,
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ updated: { ...current, revision: 3, slots: [] } });

    await expect(deleteOfferingSlot(persistedOfferingId, "lecture-1-1")).resolves.toMatchObject({
      published: false,
      revision: 3,
      slots: [],
    });
  });

  it("blocks deleting a slot with assigned students", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(persistedOffering()) as never);
    mockOfferingDependencies();

    await expect(deleteOfferingSlot(persistedOfferingId, "lecture-1-1")).rejects.toThrow(
      OfferingHasAssignmentsError,
    );
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("blocks deleting a slot referenced by current schedules", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      studentSchedules: [
        {
          academicTermId: persistedTermId,
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 2, slotIds: ["lecture-1-1"] }],
        },
      ],
    });

    await expect(deleteOfferingSlot(persistedOfferingId, "lecture-1-1")).rejects.toThrow(
      OfferingHasAssignmentsError,
    );
    expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("allows deleting an unassigned slot that is only referenced by a standard template", async () => {
    const current = persistedOffering({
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
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
        {
          id: "tutorial-1-1",
          component: "tutorial",
          groupNumber: "1",
          sessionNumber: 1,
          day: 2,
          startTime: "10:45",
          endTime: "12:45",
          room: "C1.102",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
        {
          id: "lecture-2-1",
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 3,
          startTime: "08:30",
          endTime: "10:30",
          room: "C1.103",
          maximumCapacity: 40,
          assignedStudentCount: 0,
        },
      ],
    });
    const updated = { ...current, revision: 3, slots: current.slots.slice(1) };
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({
      templates: [
        {
          academicTermId: persistedTermId,
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 2, slotIds: ["lecture-1-1"] }],
        },
      ],
      updated,
    });

    await expect(deleteOfferingSlot(persistedOfferingId, "lecture-1-1")).resolves.toMatchObject({
      revision: 3,
      slots: [{ id: "tutorial-1-1" }, { id: "lecture-2-1" }],
    });
    expect(StandardScheduleTemplate.updateMany).not.toHaveBeenCalled();
    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalled();
  });
});

describe("course offering publication", () => {
  function arrange(currentPublished: boolean, releasedStage: "review-ready" | "processed" | null) {
    const current = persistedOffering({ published: currentPublished });
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(current) as never);
    mockOfferingDependencies({ updated: { ...current, published: !currentPublished } });
    vi.mocked(findReleasedScheduleStageForCourse).mockReset().mockResolvedValue(releasedStage);
    return current;
  }

  it("publishes a draft by updating only the publication state of the same document", async () => {
    const current = arrange(false, null);
    const view = await setOfferingPublication(persistedOfferingId, true);
    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: persistedOfferingId, revision: current.revision, published: false },
      { $set: { published: true } },
      expect.objectContaining({ returnDocument: "after" }),
    );
    expect(findReleasedScheduleStageForCourse).not.toHaveBeenCalled();
    expect(view).toMatchObject({
      id: persistedOfferingId,
      academicTermId: persistedTermId,
      course: { code: "CSEN 501" },
      revision: current.revision,
      published: true,
      instructors: current.instructors,
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slotCount: 2,
    });
    expect(
      view?.slots.map((slot) => [slot.id, slot.maximumCapacity, slot.assignedStudentCount]),
    ).toEqual([
      ["lecture-1-1", 40, 15],
      ["tutorial-1-1", 40, 20],
    ]);
  });

  it("unpublishes when no active or processed schedule uses the course in the term", async () => {
    const current = arrange(true, null);
    const view = await setOfferingPublication(persistedOfferingId, false);
    expect(findReleasedScheduleStageForCourse).toHaveBeenCalledWith(
      persistedTermId,
      "CSEN 501",
      null,
    );
    expect(CourseOffering.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: persistedOfferingId, revision: current.revision, published: true },
      { $set: { published: false } },
      expect.objectContaining({ returnDocument: "after" }),
    );
    expect(view).toMatchObject({ id: persistedOfferingId, published: false, revision: 2 });
  });

  it.each([
    [
      "processed",
      "This offering cannot be unpublished because it is used by a processed schedule.",
    ],
    [
      "review-ready",
      "This offering cannot be unpublished because it is used by an active schedule that is Ready for Student Review.",
    ],
  ] as const)(
    "blocks unpublishing used by a %s schedule without writing",
    async (stage, message) => {
      arrange(true, stage);
      await expect(setOfferingPublication(persistedOfferingId, false)).rejects.toThrow(
        new OfferingPublicationBlockedError(message),
      );
      expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );

  it("never consults schedules when publishing, even if released schedules exist", async () => {
    arrange(false, "processed");
    await expect(setOfferingPublication(persistedOfferingId, true)).resolves.toMatchObject({
      published: true,
    });
    expect(findReleasedScheduleStageForCourse).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "treats setting the current state (%s) as a no-op that returns the offering",
    async (published) => {
      arrange(published, "processed");
      await expect(setOfferingPublication(persistedOfferingId, published)).resolves.toMatchObject({
        id: persistedOfferingId,
        published,
        revision: 2,
      });
      expect(CourseOffering.findOneAndUpdate).not.toHaveBeenCalled();
      expect(findReleasedScheduleStageForCourse).not.toHaveBeenCalled();
    },
  );

  it("returns null for a missing or malformed offering identity", async () => {
    vi.spyOn(CourseOffering, "findById").mockReturnValue(query(null) as never);
    const update = vi.spyOn(CourseOffering, "findOneAndUpdate");
    await expect(setOfferingPublication(persistedOfferingId, true)).resolves.toBeNull();
    await expect(setOfferingPublication("invalid", true)).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("reports a concurrent change when the conditional write matches nothing", async () => {
    arrange(true, null);
    vi.mocked(CourseOffering.findOneAndUpdate).mockReturnValue(query(null) as never);
    await expect(setOfferingPublication(persistedOfferingId, false)).rejects.toBeInstanceOf(
      OfferingChangedError,
    );
  });
});
