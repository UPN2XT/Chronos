import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const advisorId = "507f1f77bcf86cd799439001";
const coordinator: CurrentAccount = {
  id: "507f1f77bcf86cd799439002",
  name: "Coordinator Example",
  email: "coordinator@chronos.example",
  role: "coordinator",
};
const advisor: CurrentAccount = {
  id: advisorId,
  name: "Advisor Example",
  email: "advisor@chronos.example",
  role: "advisor",
};
const requestId = new Types.ObjectId("507f1f77bcf86cd799439099");
const studentProfileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const slot = {
  id: "CSEN 501:lec-1",
  courseCode: "CSEN 501",
  courseName: "Database Systems",
  component: "lecture",
  groupNumber: "1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: "Dr. Example",
};
const course = {
  _id: new Types.ObjectId("507f1f77bcf86cd799439031"),
  code: "CSEN 501",
  name: "Database Systems",
  creditHours: 3,
  courseType: "core",
  faculty: "MET",
  majors: ["MET"],
  recommendedSemesters: [5],
  offeringSeasons: ["winter"],
  prerequisites: ["CSEN 301"],
  requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
};
const record = {
  _id: requestId,
  requester: {
    _id: studentProfileId,
    userId: "507f1f77bcf86cd799439021",
    studentId: "64-12345",
  },
  academicTermId: "2026-winter",
  scheduleId: "schedule-7",
  scheduleRevision: 4,
  courseCode: "CSEN 501",
  course,
  componentType: "lecture",
  currentSlot: slot,
  replacementSlot: null,
  preferenceNote: "A morning group is preferred.",
  responseNote: null,
  status: "Pending",
  createdAt: new Date("2026-10-10T12:00:00.000Z"),
};
const capacity = {
  maximumCapacity: 30,
  assignedStudentCount: 24,
  remainingCapacity: 6,
};

function detailService(overrides: Record<string, unknown> = {}) {
  return createRequestsService({
    findStaffSlotChangeRequestById: vi.fn(async () => record as never) as never,
    findAssignedAdvisingStudentProfileIds: vi.fn(async () => [studentProfileId]) as never,
    getAdvisingStudentIdentityMap: vi.fn(
      async () => new Map([["507f1f77bcf86cd799439021", { fullName: "Student Example" }]]),
    ) as never,
    getOfferingSlotCapacity: vi.fn(async () => capacity) as never,
    ...overrides,
  });
}

describe("Staff slot-change request details", () => {
  it("returns the request, student identity, full course, slot and capacity to a Coordinator", async () => {
    const findRequest = vi.fn(async () => record as never);
    const getCapacity = vi.fn(async () => capacity);
    const service = detailService({
      findStaffSlotChangeRequestById: findRequest as never,
      getOfferingSlotCapacity: getCapacity as never,
    });

    const result = await service.getStaffSlotChangeRequestById(coordinator, requestId.toString());

    expect(findRequest).toHaveBeenCalledWith(requestId, null);
    expect(getCapacity).toHaveBeenCalledWith("2026-winter", "CSEN 501", slot.id);
    expect(result).toMatchObject({
      student: { fullName: "Student Example", studentId: "64-12345" },
      course: {
        id: course._id.toString(),
        code: "CSEN 501",
        name: "Database Systems",
        prerequisites: ["CSEN 301"],
      },
      currentSlot: { day: 0, startTime: "08:30", room: "C1.101", capacity },
      preferenceNote: "A morning group is preferred.",
      status: "Pending",
    });
  });

  it("queries an Advisor's detail only within their assigned advising-student profile IDs", async () => {
    const findRequest = vi.fn(async () => record as never);
    const service = detailService({ findStaffSlotChangeRequestById: findRequest as never });

    const result = await service.getStaffSlotChangeRequestById(advisor, requestId.toString());

    expect(findRequest).toHaveBeenCalledWith(requestId, [studentProfileId]);
    expect(result.student.fullName).toBe("Student Example");
  });

  it("returns 404 when the request is outside the Advisor's assigned roster", async () => {
    const findRequest = vi.fn(async () => null);
    const service = detailService({ findStaffSlotChangeRequestById: findRequest as never });

    await expect(
      service.getStaffSlotChangeRequestById(advisor, requestId.toString()),
    ).rejects.toMatchObject({ status: 404 });
    expect(findRequest).toHaveBeenCalledWith(requestId, [studentProfileId]);
  });

  it("rejects invalid IDs and non-staff roles without reading the request", async () => {
    const findRequest = vi.fn();
    const service = detailService({ findStaffSlotChangeRequestById: findRequest as never });

    await expect(
      service.getStaffSlotChangeRequestById(coordinator, "not-an-object-id"),
    ).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.getStaffSlotChangeRequestById(
        { ...coordinator, role: "advising-student" },
        requestId.toString(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(findRequest).not.toHaveBeenCalled();
  });
});
