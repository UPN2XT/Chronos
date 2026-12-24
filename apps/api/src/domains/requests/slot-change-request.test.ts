import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";
import type { WeeklySchedule } from "../schedules/calendar-contract.js";
import { createRequestsService } from "./service.js";

const advisingStudent: CurrentAccount = {
  id: "advising-student-1",
  name: "Advising Student",
  email: "advising@student.chronos.example",
  role: "advising-student",
};
const termId = "507f1f77bcf86cd799439011";
const profileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const now = new Date("2026-10-10T10:00:00.000Z");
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

function setup(options: { status?: string; stage?: string; deadline?: Date } = {}) {
  const student: ScheduleStudent = {
    id: advisingStudent.id,
    fullName: advisingStudent.name,
    studentId: "64-10001",
    studentType: "advising-student",
    currentAcademicTermId: termId,
    major: "CS",
    currentSemester: 5,
  };
  const weeklySchedule = {
    student: {
      id: advisingStudent.id,
      fullName: advisingStudent.name,
      studentId: student.studentId,
      studentType: "advising-student",
    },
    availability: "available",
    schedule: {
      id: "507f1f77bcf86cd799439013",
      revision: 4,
      kind: "advising",
      stage: options.stage ?? "review-ready",
      workflow: {
        status: options.status ?? "ready-for-student-review",
        blockingStep: null,
        updatedAt: now.toISOString(),
      },
      groupNumber: null,
      term: {
        id: termId,
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
      },
      sessions: [currentSlot],
      daysOff: [4, 5],
      blockingIssues: [],
      updatedAt: now.toISOString(),
    },
  } as unknown as WeeklySchedule;
  const createSlotChangeRequest = vi.fn(async (record: Record<string, unknown>) => ({
    id: "request-1",
    academicTermId: termId,
    scheduleId: "507f1f77bcf86cd799439013",
    scheduleRevision: 4,
    courseCode: "CSEN 501",
    componentType: "lecture",
    currentSlot,
    preferenceNote: String(record.preferenceNote ?? ""),
    submittedAt: now.toISOString(),
    status: "Pending" as const,
  }));
  const service = createRequestsService({
    getStudent: vi.fn(async () => student),
    getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
    getWeeklySchedule: vi.fn(async () => weeklySchedule),
    getTerm: vi.fn(
      async () =>
        ({
          advisingDeadline: options.deadline ?? new Date("2026-10-20T22:00:00.000Z"),
          swapDeadline: new Date("2026-10-25T22:00:00.000Z"),
        }) as never,
    ),
    createSlotChangeRequest: createSlotChangeRequest as never,
    now: () => now,
  });
  return { service, createSlotChangeRequest };
}

describe("Advising student slot-change requests", () => {
  it("creates a Pending request from the current reviewed slot without changing it", async () => {
    const { service, createSlotChangeRequest } = setup();

    const result = await service.createSlotChangeRequest(advisingStudent, {
      courseCode: currentSlot.courseCode,
      componentType: currentSlot.component,
      currentSlotId: currentSlot.id,
      preferenceNote: "A tutorial group on Tuesday would be helpful.",
    });

    expect(result).toMatchObject({
      id: "request-1",
      courseCode: "CSEN 501",
      componentType: "lecture",
      currentSlot,
      preferenceNote: "A tutorial group on Tuesday would be helpful.",
      status: "Pending",
    });
    expect(createSlotChangeRequest).toHaveBeenCalledWith({
      requester: profileId,
      academicTermId: termId,
      scheduleId: "507f1f77bcf86cd799439013",
      scheduleRevision: 4,
      courseCode: "CSEN 501",
      componentType: "lecture",
      currentSlot,
      preferenceNote: "A tutorial group on Tuesday would be helpful.",
      status: "Pending",
    });
  });

  it("allows an omitted preference note", async () => {
    const { service, createSlotChangeRequest } = setup();

    await service.createSlotChangeRequest(advisingStudent, {
      courseCode: currentSlot.courseCode,
      componentType: currentSlot.component,
      currentSlotId: currentSlot.id,
    });

    expect(createSlotChangeRequest.mock.calls[0]?.[0].preferenceNote).toBe("");
  });

  it("rejects callers who are not Advising Students", async () => {
    const { service, createSlotChangeRequest } = setup();

    await expect(
      service.createSlotChangeRequest(
        { ...advisingStudent, role: "normal-student" },
        {
          courseCode: currentSlot.courseCode,
          componentType: currentSlot.component,
          currentSlotId: currentSlot.id,
        },
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(createSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects schedules that are no longer strictly Ready for Student Review", async () => {
    const { service, createSlotChangeRequest } = setup({ status: "change-request-pending" });

    await expect(
      service.createSlotChangeRequest(advisingStudent, {
        courseCode: currentSlot.courseCode,
        componentType: currentSlot.component,
        currentSlotId: currentSlot.id,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(createSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects a slot-change request after the schedule is processed", async () => {
    const { service, createSlotChangeRequest } = setup({
      status: "processed",
      stage: "processed",
    });

    await expect(
      service.createSlotChangeRequest(advisingStudent, {
        courseCode: currentSlot.courseCode,
        componentType: currentSlot.component,
        currentSlotId: currentSlot.id,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(createSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects requests after the advising deadline", async () => {
    const { service, createSlotChangeRequest } = setup({
      deadline: new Date("2026-10-09T21:59:59.999Z"),
    });

    await expect(
      service.createSlotChangeRequest(advisingStudent, {
        courseCode: currentSlot.courseCode,
        componentType: currentSlot.component,
        currentSlotId: currentSlot.id,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(createSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects a slot reference that is not the student's assigned component", async () => {
    const { service, createSlotChangeRequest } = setup();

    await expect(
      service.createSlotChangeRequest(advisingStudent, {
        courseCode: currentSlot.courseCode,
        componentType: "lab",
        currentSlotId: currentSlot.id,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(createSlotChangeRequest).not.toHaveBeenCalled();
  });
});
