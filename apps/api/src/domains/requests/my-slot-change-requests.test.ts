import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const advisingStudent: CurrentAccount = {
  id: "advising-student-1",
  name: "Advising Student",
  email: "advising@student.chronos.example",
  role: "advising-student",
};
const profileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const currentSlot = {
  id: "CSEN 501:lecture-slot-1",
  courseCode: "CSEN 501",
  courseName: "Database Systems",
  component: "lecture" as const,
  groupNumber: "L1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: "Dr. Ali",
};
const replacementSlot = {
  ...currentSlot,
  id: "CSEN 501:lecture-slot-2",
  groupNumber: "L2",
  startTime: "10:15",
  endTime: "11:45",
  room: "C1.102",
};

function setup(role: CurrentAccount["role"] = "advising-student") {
  const caller = { ...advisingStudent, role };
  const records = (["Pending", "Approved", "Rejected", "Withdrawn"] as const).map(
    (status, index) => ({
      _id: new Types.ObjectId(`507f1f77bcf86cd79943901${index + 1}`),
      academicTermId: "507f1f77bcf86cd799439099",
      scheduleId: "507f1f77bcf86cd799439098",
      scheduleRevision: 4,
      courseCode: "CSEN 501",
      course: { code: "CSEN 501", name: "Database Systems" },
      componentType: "lecture",
      currentSlot,
      replacementSlot: status === "Approved" ? replacementSlot : null,
      preferenceNote: "Tuesday would be preferable.",
      responseNote: status === "Rejected" ? "No seats are available in the requested group." : null,
      status,
      createdAt: new Date(`2026-10-${String(10 + index).padStart(2, "0")}T12:00:00.000Z`),
    }),
  );
  const findMySlotChangeRequests = vi.fn(async () => records as never);
  const getStudentProfile = vi.fn(async () => ({ _id: profileId }) as never);
  const service = createRequestsService({
    findMySlotChangeRequests: findMySlotChangeRequests as never,
    getStudentProfile,
  });
  return { caller, records, service, findMySlotChangeRequests, getStudentProfile };
}

describe("Own slot-change requests", () => {
  it("returns all statuses, course/current-slot details, staff response and approved replacement", async () => {
    const { caller, records, service, findMySlotChangeRequests } = setup();

    const result = await service.getMySlotChangeRequests(caller);

    expect(findMySlotChangeRequests).toHaveBeenCalledWith(profileId);
    expect(result).toHaveLength(4);
    expect(result.map((request) => request.status)).toEqual([
      "Pending",
      "Approved",
      "Rejected",
      "Withdrawn",
    ]);
    expect(result[1]).toMatchObject({
      course: { code: "CSEN 501", name: "Database Systems" },
      currentSlot,
      replacementSlot,
      status: "Approved",
    });
    expect(result[2]?.responseNote).toBe("No seats are available in the requested group.");
    expect(Object.keys(result[0] ?? {})).not.toContain("requester");
    expect(result[0]?.submittedAt).toBe(records[0]?.createdAt.toISOString());
  });

  it("rejects non-Advising Student callers before resolving a profile", async () => {
    const { caller, service, getStudentProfile, findMySlotChangeRequests } = setup("advisor");

    await expect(service.getMySlotChangeRequests(caller)).rejects.toMatchObject({ status: 403 });
    expect(getStudentProfile).not.toHaveBeenCalled();
    expect(findMySlotChangeRequests).not.toHaveBeenCalled();
  });

  it("returns an empty list when the student has no requests", async () => {
    const caller = advisingStudent;
    const service = createRequestsService({
      getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
      findMySlotChangeRequests: vi.fn(async () => []),
    });

    await expect(service.getMySlotChangeRequests(caller)).resolves.toEqual([]);
  });
});
