import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const advisor: CurrentAccount = {
  id: "507f1f77bcf86cd799439001",
  name: "Advisor Example",
  email: "advisor@chronos.example",
  role: "advisor",
};
const studentProfileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const otherProfileId = new Types.ObjectId("507f1f77bcf86cd799439013");
const slot = {
  id: "CSEN 501:lecture-1",
  courseCode: "CSEN 501",
  courseName: "Database Systems",
  component: "lecture" as const,
  groupNumber: "L1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: "Dr. Example",
};

function requestRecord(profileId: Types.ObjectId, userId: string, status = "Pending") {
  return {
    _id: new Types.ObjectId("507f1f77bcf86cd799439099"),
    requester: { _id: profileId, userId, studentId: "64-12345" },
    academicTermId: "2026-winter",
    scheduleId: "schedule-1",
    scheduleRevision: 2,
    courseCode: "CSEN 501",
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "lecture",
    currentSlot: slot,
    replacementSlot:
      status === "Approved"
        ? { ...slot, id: "CSEN 501:lecture-2", groupNumber: "L2", startTime: "10:15" }
        : null,
    preferenceNote: "Tuesday preferred",
    responseNote: status === "Approved" ? "Approved for the next group." : null,
    status,
    createdAt: new Date("2026-10-10T12:00:00.000Z"),
  };
}

describe("Staff slot-change request list", () => {
  it("lets a Coordinator read all requests without an assigned-student filter", async () => {
    const coordinator = { ...advisor, role: "coordinator" } satisfies CurrentAccount;
    const first = requestRecord(studentProfileId, "507f1f77bcf86cd799439021");
    const second = requestRecord(otherProfileId, "507f1f77bcf86cd799439022", "Approved");
    const findAssigned = vi.fn(async () => []);
    const findRequests = vi.fn(async () => [first, second] as never);
    const identityMap = vi.fn(
      async () =>
        new Map([
          ["507f1f77bcf86cd799439021", { fullName: "Student One" }],
          ["507f1f77bcf86cd799439022", { fullName: "Student Two" }],
        ]),
    );
    const service = createRequestsService({
      findAssignedAdvisingStudentProfileIds: findAssigned as never,
      findStaffSlotChangeRequests: findRequests as never,
      getAdvisingStudentIdentityMap: identityMap as never,
    });

    const result = await service.getSlotChangeRequestsForStaff(coordinator);

    expect(findAssigned).not.toHaveBeenCalled();
    expect(findRequests).toHaveBeenCalledWith(null);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      student: { fullName: "Student One", studentId: "64-12345" },
      course: { code: "CSEN 501", name: "Database Systems" },
      componentType: "lecture",
      currentSlot: slot,
      status: "Pending",
      submittedAt: "2026-10-10T12:00:00.000Z",
    });
    expect(result[1]?.status).toBe("Approved");
    expect(result[1]?.replacementSlot).toMatchObject({ groupNumber: "L2", startTime: "10:15" });
    expect(result[1]?.responseNote).toBe("Approved for the next group.");
  });

  it("limits an Advisor query to their assigned advising-student profile ObjectIds", async () => {
    const assignedIds = [studentProfileId];
    const findAssigned = vi.fn(async () => assignedIds);
    const findRequests = vi.fn(
      async () => [requestRecord(studentProfileId, "507f1f77bcf86cd799439021")] as never,
    );
    const service = createRequestsService({
      findAssignedAdvisingStudentProfileIds: findAssigned as never,
      findStaffSlotChangeRequests: findRequests as never,
      getAdvisingStudentIdentityMap: vi.fn(
        async () => new Map([["507f1f77bcf86cd799439021", { fullName: "Assigned Student" }]]),
      ) as never,
    });

    const result = await service.getSlotChangeRequestsForStaff(advisor);

    expect(findAssigned).toHaveBeenCalledWith(advisor.id);
    expect(findRequests).toHaveBeenCalledWith(assignedIds);
    expect(result).toHaveLength(1);
    expect(result[0]?.student.fullName).toBe("Assigned Student");
  });

  it("returns no requests without querying when the Advisor has no assigned students", async () => {
    const findRequests = vi.fn();
    const service = createRequestsService({
      findAssignedAdvisingStudentProfileIds: vi.fn(async () => []) as never,
      findStaffSlotChangeRequests: findRequests as never,
    });

    await expect(service.getSlotChangeRequestsForStaff(advisor)).resolves.toEqual([]);
    expect(findRequests).not.toHaveBeenCalled();
  });

  it("rejects roles outside Advisor and Coordinator", async () => {
    const normalStudent = { ...advisor, role: "normal-student" } as CurrentAccount;
    const findRequests = vi.fn();
    const service = createRequestsService({ findStaffSlotChangeRequests: findRequests as never });

    await expect(service.getSlotChangeRequestsForStaff(normalStudent)).rejects.toMatchObject({
      status: 403,
    });
    expect(findRequests).not.toHaveBeenCalled();
  });
});
