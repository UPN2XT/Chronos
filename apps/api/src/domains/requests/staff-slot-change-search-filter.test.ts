import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const coordinator: CurrentAccount = {
  id: "507f1f77bcf86cd799439001",
  name: "Coordinator Example",
  email: "coordinator@chronos.example",
  role: "coordinator",
};
const advisorId = "507f1f77bcf86cd799439002";
const assignedProfileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const unrelatedProfileId = new Types.ObjectId("507f1f77bcf86cd799439013");
type FilterCriteria = {
  requesterIds: readonly Types.ObjectId[] | null;
  searchRequesterIds?: readonly Types.ObjectId[];
  search?: string;
  courseCode?: string;
  status?: string;
  createdAt?: { $gte?: Date; $lt?: Date };
};

function requestRecord(profileId: Types.ObjectId, userId: string) {
  return {
    _id: new Types.ObjectId("507f1f77bcf86cd799439099"),
    requester: { _id: profileId, userId, studentId: "64-12345" },
    academicTermId: "2026-winter",
    scheduleId: "schedule-1",
    scheduleRevision: 2,
    courseCode: "CSEN 501",
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "lecture",
    currentSlot: {
      id: "CSEN 501:lecture-1",
      courseCode: "CSEN 501",
      courseName: "Database Systems",
      component: "lecture",
      groupNumber: "L1",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:00",
      room: "C1.101",
      instructor: null,
    },
    replacementSlot: null,
    preferenceNote: "Tuesday preferred",
    responseNote: null,
    status: "Pending",
    createdAt: new Date("2026-10-10T12:00:00.000Z"),
  };
}

describe("Staff slot-change request search and filters", () => {
  it("combines student/course search, status, course, Cairo date range, and Coordinator Advisor scope", async () => {
    let receivedCriteria: FilterCriteria | undefined;
    const findFiltered = vi.fn(async (criteria: FilterCriteria) => {
      receivedCriteria = criteria;
      return [requestRecord(assignedProfileId, "507f1f77bcf86cd799439021")] as never;
    });
    const service = createRequestsService({
      findAssignedAdvisingStudentProfileIds: vi.fn(async () => [assignedProfileId]) as never,
      findAdvisingStudentProfileIdsBySearch: vi.fn(async () => [
        assignedProfileId,
        unrelatedProfileId,
      ]) as never,
      getCourseCodeById: vi.fn(async () => "CSEN 501") as never,
      findFilteredStaffSlotChangeRequests: findFiltered as never,
      getAdvisingStudentIdentityMap: vi.fn(
        async () => new Map([["507f1f77bcf86cd799439021", { fullName: "Student One" }]]),
      ) as never,
    });

    const result = await service.getSlotChangeRequestsForStaff(coordinator, {
      search: "64-12345",
      status: "Pending",
      advisor: advisorId,
      course: "507f1f77bcf86cd799439003",
      startDate: "2026-10-10",
      endDate: "2026-10-11",
    });

    expect(result).toHaveLength(1);
    const criteria = receivedCriteria;
    expect(criteria).toMatchObject({
      requesterIds: [assignedProfileId],
      searchRequesterIds: [assignedProfileId],
      search: "64-12345",
      status: "Pending",
      courseCode: "CSEN 501",
    });
    const createdAt = criteria?.createdAt;
    expect(createdAt?.$gte).toBeInstanceOf(Date);
    expect(createdAt?.$lt).toBeInstanceOf(Date);
    expect(createdAt!.$lt!.getTime() - createdAt!.$gte!.getTime()).toBe(48 * 60 * 60 * 1000);
  });

  it("keeps an Advisor inside their own assignment scope and rejects selecting another Advisor", async () => {
    const advisor = { ...coordinator, id: advisorId, role: "advisor" } satisfies CurrentAccount;
    const findFiltered = vi.fn(async (_criteria: FilterCriteria) => [] as never);
    const service = createRequestsService({
      findAssignedAdvisingStudentProfileIds: vi.fn(async () => [assignedProfileId]) as never,
      findFilteredStaffSlotChangeRequests: findFiltered as never,
    });

    await expect(
      service.getSlotChangeRequestsForStaff(advisor, {
        search: undefined,
        advisor: coordinator.id,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(findFiltered).not.toHaveBeenCalled();
  });

  it("returns no results when the selected course identifier does not exist", async () => {
    const findFiltered = vi.fn(async (_criteria: FilterCriteria) => [] as never);
    const service = createRequestsService({
      getCourseCodeById: vi.fn(async () => null) as never,
      findFilteredStaffSlotChangeRequests: findFiltered as never,
    });

    await expect(
      service.getSlotChangeRequestsForStaff(coordinator, {
        search: undefined,
        course: "507f1f77bcf86cd799439003",
      }),
    ).resolves.toEqual([]);
    expect(findFiltered).not.toHaveBeenCalled();
  });
});
