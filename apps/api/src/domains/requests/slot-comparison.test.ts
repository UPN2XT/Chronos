import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { createRequestsService } from "./service.js";
import { StudentSchedule } from "../schedules/model.js";
import { CourseOffering } from "../offerings/model.js";
import { SlotChangeRequest } from "./model.js";
import { slotChangeComparisonSchema } from "./contract.js";
import type { CurrentAccount } from "../accounts/service.js";

const requestId = "507f1f77bcf86cd799439099";
const profileId = new Types.ObjectId();
const userId = "507f1f77bcf86cd799439021";
const caller: CurrentAccount = {
  id: "507f1f77bcf86cd799439001",
  name: "Staff Example",
  email: "staff@chronos.example",
  role: "coordinator",
};
function fixture() {
  const slot = (
    id: string,
    groupNumber: string,
    sessionNumber: number,
    day: number,
    assignedStudentCount = 4,
  ) => ({
    id,
    component: "tutorial",
    groupNumber,
    sessionNumber,
    day,
    startTime: "10:00",
    endTime: "11:00",
    room: "C1",
    instructor: null,
    maximumCapacity: 10,
    assignedStudentCount,
  });
  const courses = [
    {
      code: "CSEN 501",
      name: "Database Systems",
      requiredSessions: { lecture: 1, tutorial: 2, lab: 0 },
    },
    {
      code: "MATH 501",
      name: "Mathematics",
      requiredSessions: { lecture: 0, tutorial: 0, lab: 1 },
    },
  ];
  const offerings = [
    {
      academicTermId: "winter",
      courseCode: "CSEN 501",
      revision: 2,
      published: true,
      slots: [
        slot("old-1", "1", 1, 0, 10),
        slot("old-2", "1", 2, 1, 10),
        slot("free-1", "2", 1, 0, 2),
        slot("free-2", "2", 2, 1, 7),
        slot("full-1", "3", 1, 0, 10),
        slot("full-2", "3", 2, 1),
        slot("clash-1", "4", 1, 2),
        slot("clash-2", "4", 2, 3),
        slot("both-1", "5", 1, 2, 10),
        slot("both-2", "5", 2, 3),
        { ...slot("lecture", "9", 1, 2), component: "lecture" },
        slot("incomplete", "6", 1, 4),
      ],
    },
    {
      academicTermId: "winter",
      courseCode: "MATH 501",
      revision: 1,
      published: true,
      slots: [{ ...slot("math", "1", 1, 3), component: "lab" }],
    },
  ];
  const schedule = {
    _id: new Types.ObjectId(),
    studentUserId: userId,
    academicTermId: "winter",
    kind: "advising",
    revision: 3,
    requiredCourseCodes: ["CSEN 501", "MATH 501"],
    assignments: [
      { courseCode: "CSEN 501", offeringRevision: 2, slotIds: ["old-1", "old-2", "lecture"] },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math"] },
    ],
  };
  const request = {
    _id: new Types.ObjectId(requestId),
    requester: { _id: profileId, userId, studentId: "64-12345" },
    academicTermId: "winter",
    scheduleId: schedule._id.toString(),
    scheduleRevision: 3,
    courseCode: "CSEN 501",
    componentType: "tutorial",
    course: { ...courses[0], _id: new Types.ObjectId() },
    currentSlot: {
      ...offerings[0]!.slots[0]!,
      id: "CSEN 501:old-1",
      courseCode: "CSEN 501",
      courseName: "Database Systems",
    },
    status: "Pending",
    createdAt: new Date(),
  };
  const deps = {
    findStaffSlotChangeRequestById: vi.fn(async () => request as never),
    findAssignedAdvisingStudentProfileIds: vi.fn(async () => [profileId]),
    getAdvisingStudentIdentityMap: vi.fn(
      async () => new Map([[userId, { fullName: "Student Example" }]]) as never,
    ),
    getStudentSchedule: vi.fn(async () => schedule as never),
    getComparisonCourses: vi.fn(async () => courses as never),
    getComparisonOfferings: vi.fn(async () => offerings as never),
    now: () => new Date("2026-11-02T10:00:00Z"),
  };
  const compare = (actor = caller) =>
    createRequestsService(deps).getSlotChangeComparison(actor, requestId);
  return { request, schedule, courses, offerings, deps, compare };
}

describe("Read-only group comparison", () => {
  it.each(["advisor", "coordinator"])(
    "compares complete groups as %s with independent seat and clash results",
    async (role) => {
      const f = fixture();
      const before = JSON.stringify([f.request, f.schedule, f.offerings]);
      const result = await f.compare({ ...caller, role: role as CurrentAccount["role"] });
      expect(slotChangeComparisonSchema.safeParse(result).success).toBe(true);
      expect(f.deps.findStaffSlotChangeRequestById).toHaveBeenCalledWith(
        new Types.ObjectId(requestId),
        role === "advisor" ? [profileId] : null,
      );
      expect(f.deps.getStudentSchedule).toHaveBeenCalledWith(userId, "winter");
      expect(f.deps.getComparisonOfferings).toHaveBeenCalledWith("winter", [
        "CSEN 501",
        "MATH 501",
      ]);
      expect(result.current).toMatchObject({
        groupNumber: "1",
        remainingSeats: 0,
        slotIds: ["old-1", "old-2"],
      });
      expect(result.alternatives.map((g) => g.groupNumber)).toEqual(["2", "3", "4", "5"]);
      expect(result.alternatives[0]).toMatchObject({
        remainingSeats: 3,
        hasCapacity: true,
        hasClashes: false,
        usable: true,
        unavailableReasons: [],
      });
      expect(result.alternatives[0]!.meetings).toHaveLength(2);
      expect(result.alternatives[1]).toMatchObject({
        remainingSeats: 0,
        hasCapacity: false,
        hasClashes: false,
        usable: false,
        unavailableReasons: ["full"],
      });
      expect(result.alternatives[2]).toMatchObject({
        hasCapacity: true,
        hasClashes: true,
        usable: false,
        unavailableReasons: ["timetable-clash"],
      });
      expect(
        result.alternatives[2]!.clashes.map((c) => [
          c.candidateSlotId,
          c.conflictingSession.courseCode,
          c.conflictingSession.component,
        ]),
      ).toEqual([
        ["clash-1", "CSEN 501", "lecture"],
        ["clash-2", "MATH 501", "lab"],
      ]);
      expect(result.alternatives[3]).toMatchObject({
        hasCapacity: false,
        hasClashes: true,
        unavailableReasons: ["full", "timetable-clash"],
      });
      expect(result.requestedSlotSnapshot.id).toBe("CSEN 501:old-1");
      expect(JSON.stringify([f.request, f.schedule, f.offerings])).toBe(before);
    },
  );
  it("uses only reads and never invokes persistence mutations", async () => {
    const spies = [StudentSchedule, CourseOffering, SlotChangeRequest].flatMap((model) => [
      vi.spyOn(model, "updateOne"),
      vi.spyOn(model, "findOneAndUpdate"),
      vi.spyOn(model, "create"),
      vi.spyOn(model.prototype, "save"),
    ]);
    try {
      await fixture().compare();
      spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it.each(["lecture", "lab"])(
    "supports %s components with multiple meetings",
    async (component) => {
      const f = fixture();
      const slots = f.offerings[0]!.slots;
      if (component === "lecture") slots.find((s) => s.id === "lecture")!.component = "lab";
      slots
        .filter((s) => s.component === "tutorial")
        .forEach((s) => {
          s.component = component;
        });
      f.courses[0]!.requiredSessions =
        component === "lecture"
          ? { lecture: 2, tutorial: 0, lab: 1 }
          : { lecture: 1, tutorial: 0, lab: 2 };
      f.request.componentType = component;
      f.request.currentSlot.component = component;
      const result = await f.compare();
      expect(result.componentType).toBe(component);
      expect(result.alternatives[0]!.meetings.every((m) => m.component === component)).toBe(true);
    },
  );
  it("allows back-to-back meetings and excludes the entire replaced group", async () => {
    const f = fixture();
    f.offerings[0]!.slots.filter((s) => s.groupNumber === "4").forEach((s) => {
      s.startTime = "11:00";
      s.endTime = "12:00";
    });
    const result = await f.compare();
    expect(result.alternatives.find((g) => g.groupNumber === "4")!.clashes).toEqual([]);
    expect(result.alternatives.find((g) => g.groupNumber === "2")!.clashes).toEqual([]);
  });
  it("returns a valid empty alternatives list", async () => {
    const f = fixture();
    f.offerings[0]!.slots = f.offerings[0]!.slots.filter(
      (s) => s.groupNumber === "1" || s.component === "lecture",
    );
    expect((await f.compare()).alternatives).toEqual([]);
  });
  it.each([
    "unpublished",
    "wrong-term",
    "offering-revision",
    "missing-slot",
    "missing-course",
    "missing-required-course",
    "mixed-current-group",
    "invalid-retained-timetable",
    "snapshot-mismatch",
  ])("rejects inconsistent data: %s", async (kind) => {
    const f = fixture();
    if (kind === "unpublished") f.offerings[0]!.published = false;
    if (kind === "wrong-term") f.offerings[0]!.academicTermId = "spring";
    if (kind === "offering-revision") f.offerings[0]!.revision++;
    if (kind === "missing-slot") f.offerings[0]!.slots.shift();
    if (kind === "missing-course") f.courses.shift();
    if (kind === "missing-required-course") f.schedule.requiredCourseCodes.push("UNKNOWN");
    if (kind === "mixed-current-group") f.schedule.assignments[0]!.slotIds[1] = "free-2";
    if (kind === "invalid-retained-timetable") f.offerings[1]!.slots[0]!.day = 2;
    if (kind === "snapshot-mismatch") f.request.currentSlot.day = 6;
    await expect(f.compare()).rejects.toMatchObject({ status: 409 });
  });
  it.each(["revision", "schedule-id", "owner", "term", "kind", "not-assigned"])(
    "rejects stale schedule: %s",
    async (kind) => {
      const f = fixture();
      if (kind === "revision") f.schedule.revision++;
      if (kind === "schedule-id") f.request.scheduleId = "another-schedule";
      if (kind === "owner") f.schedule.studentUserId = "another-student";
      if (kind === "term") f.schedule.academicTermId = "spring";
      if (kind === "kind") f.schedule.kind = "standard";
      if (kind === "not-assigned")
        f.schedule.assignments[0]!.slotIds = ["free-1", "free-2", "lecture"];
      await expect(f.compare()).rejects.toMatchObject({ status: 409 });
    },
  );
  it("rejects a missing schedule", async () => {
    const f = fixture();
    f.deps.getStudentSchedule.mockResolvedValue(null as never);
    await expect(f.compare()).rejects.toMatchObject({ status: 409 });
  });
  it("omits groups with duplicate numbering, internal overlaps or invalid capacity", async () => {
    const f = fixture();
    f.offerings[0]!.slots.find((s) => s.id === "free-2")!.sessionNumber = 1;
    f.offerings[0]!.slots.find((s) => s.id === "full-2")!.day = 0;
    f.offerings[0]!.slots.find((s) => s.id === "clash-2")!.assignedStudentCount = 11;
    expect((await f.compare()).alternatives.map((g) => g.groupNumber)).toEqual(["5"]);
  });
  it.each(["Approved", "Rejected", "Withdrawn"])(
    "does not gate comparison on status %s or the deadline",
    async (status) => {
      const f = fixture();
      f.request.status = status;
      expect((await f.compare()).alternatives).toHaveLength(4);
    },
  );
  it("masks an unassigned request with 404 and performs no schedule lookup", async () => {
    const f = fixture();
    f.deps.findStaffSlotChangeRequestById.mockResolvedValue(null as never);
    await expect(f.compare({ ...caller, role: "advisor" })).rejects.toMatchObject({ status: 404 });
    expect(f.deps.getStudentSchedule).not.toHaveBeenCalled();
  });
  it.each(["normal-student", "advising-student", "administrator"])(
    "denies %s before reading records",
    async (role) => {
      const f = fixture();
      await expect(
        f.compare({ ...caller, role: role as CurrentAccount["role"] }),
      ).rejects.toMatchObject({ status: 403 });
      expect(f.deps.findStaffSlotChangeRequestById).not.toHaveBeenCalled();
    },
  );
  it("rejects malformed IDs", async () => {
    const f = fixture();
    await expect(
      createRequestsService(f.deps).getSlotChangeComparison(caller, "invalid"),
    ).rejects.toMatchObject({ status: 400 });
    expect(f.deps.findStaffSlotChangeRequestById).not.toHaveBeenCalled();
  });
});
