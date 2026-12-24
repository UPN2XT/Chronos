import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { staffSlotChangeReviewDetailsSchema } from "./contract.js";
import { createRequestsService } from "./service.js";
import { slotChangeReviewService } from "./slot-change-review-service.js";

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const caller: CurrentAccount = {
    id: new Types.ObjectId().toString(),
    name: "Fictional Coordinator",
    email: "merge-review@chronos.example",
    role: "coordinator",
  };
  const id = new Types.ObjectId();
  const profileId = new Types.ObjectId();
  const userId = new Types.ObjectId().toString();
  const currentSlot = {
    id: "CSEN 501:lecture-1",
    courseCode: "CSEN 501",
    courseName: "Database Systems",
    component: "lecture" as const,
    groupNumber: "1",
    sessionNumber: 1,
    day: 1,
    startTime: "08:30",
    endTime: "10:00",
    room: "Fictional room",
    instructor: "Dr. Fiction",
  };
  const capacity = { maximumCapacity: 20, assignedStudentCount: 12, remainingCapacity: 8 };
  const review = vi.spyOn(slotChangeReviewService, "getDetails").mockResolvedValue({
    id: id.toString(),
    academicTermId: "merge-term",
    scheduleRevision: 1,
    student: { fullName: "Fictional Student", studentId: "64-93001" },
    course: { code: currentSlot.courseCode, name: currentSlot.courseName },
    componentType: "lecture",
    currentSlot,
    replacementSlot: null,
    preferenceNote: "Prefer Wednesday.",
    responseNote: null,
    submittedAt: "2026-11-13T12:00:00.000Z",
    status: "Pending",
    reviewedAt: null,
    approvalUnavailableReason: null,
    alternatives: [
      {
        slotId: "lecture-2",
        slot: { ...currentSlot, id: "CSEN 501:lecture-2", day: 3 },
        remainingCapacity: 1,
        blockingIssues: [],
      },
    ],
  });
  const findRequest = vi.fn(
    async () =>
      ({
        _id: id,
        requester: { _id: profileId, userId, studentId: "64-93001" },
        academicTermId: "merge-term",
        scheduleRevision: 1,
        courseCode: currentSlot.courseCode,
        course: {
          _id: new Types.ObjectId(),
          code: currentSlot.courseCode,
          name: currentSlot.courseName,
          creditHours: 3,
          courseType: "core",
          faculty: "MET",
          majors: ["CS"],
          recommendedSemesters: [5],
          offeringSeasons: ["winter"],
          prerequisites: ["CSEN 301"],
          requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
        },
        componentType: "lecture",
        currentSlot,
        preferenceNote: "Prefer Wednesday.",
        status: "Pending",
        createdAt: new Date("2026-11-13T12:00:00.000Z"),
      }) as never,
  );
  const service = createRequestsService({
    findStaffSlotChangeRequestById: findRequest,
    getAdvisingStudentIdentityMap: async () =>
      new Map([[userId, { fullName: "Fictional Student" }]]),
    getOfferingSlotCapacity: async () => capacity,
  });
  return { caller, id, currentSlot, capacity, review, service, findRequest };
}

describe("Merged request detail contract", () => {
  it("retains full course/slot capacity and the exact decision choices in one response", async () => {
    const f = fixture();
    const result = await f.service.getSlotChangeRequestDetails(f.caller, f.id.toString());
    expect(staffSlotChangeReviewDetailsSchema.safeParse(result).success).toBe(true);
    expect(result.course).toMatchObject({
      creditHours: 3,
      faculty: "MET",
      prerequisites: ["CSEN 301"],
    });
    expect(result.currentSlot).toEqual({ ...f.currentSlot, capacity: f.capacity });
    expect(result.alternatives).toMatchObject([{ slotId: "lecture-2", remainingCapacity: 1 }]);
    expect(f.review).toHaveBeenCalledWith(f.caller, f.id.toString());
  });

  it("retains the scoped detail failure before exposing decision metadata", async () => {
    const f = fixture();
    f.findRequest.mockResolvedValue(null as never);
    await expect(
      f.service.getSlotChangeRequestDetails(f.caller, f.id.toString()),
    ).rejects.toMatchObject({ status: 404 });
    expect(f.review).not.toHaveBeenCalled();
  });
});
