import { describe, expect, it, vi } from "vitest";
import { createRequestsService } from "./service.js";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";
import { StudentSchedule } from "../schedules/model.js";
import { AcademicTerm } from "../terms/model.js";

const normalCaller: CurrentAccount = {
  id: "student-normal-1",
  name: "Normal Student",
  email: "normal@student.chronos.example",
  role: "normal-student",
};

const advisingCaller: CurrentAccount = {
  id: "student-advising-1",
  name: "Advising Student",
  email: "advising@student.chronos.example",
  role: "advising-student",
};

const coordinatorCaller: CurrentAccount = {
  id: "coordinator-1",
  name: "Coordinator",
  email: "coordinator@chronos.example",
  role: "coordinator",
};

function setup() {
  const termId = "507f1f77bcf86cd799439011";
  const term = new AcademicTerm({
    name: "Winter 2026",
    academicYear: "2026/2027",
    season: "winter",
    timezone: "Africa/Cairo",
    startsAt: new Date("2026-10-01T08:00:00Z"),
    endsAt: new Date("2027-02-01T16:00:00Z"),
    teachingStartsAt: new Date("2026-10-08T08:00:00Z"),
    teachingEndsAt: new Date("2027-01-15T16:00:00Z"),
    advisingDeadline: new Date("2026-10-20T22:00:00Z"),
    swapDeadline: new Date("2026-10-25T22:00:00Z"),
  }).toObject();

  const normalStudent: ScheduleStudent = {
    id: normalCaller.id,
    fullName: normalCaller.name,
    studentId: "64-12345",
    studentType: "normal-student",
    currentAcademicTermId: termId,
    major: "CS",
    currentSemester: 5,
  };

  const studentSchedule = new StudentSchedule({
    studentUserId: normalCaller.id,
    academicTermId: termId,
    kind: "standard",
    revision: 1,
    groupNumber: "1",
    assignments: [
      { courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["s1", "s2"] },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["s3", "s4"] },
    ],
  }).toObject();

  const mockDestinationGroups = [
    {
      templateId: "tmpl-group-2",
      groupNumber: "2",
      major: "CS",
      semester: 5,
      academicTermId: termId,
      courseCodes: ["CSEN 501", "MATH 501"],
      sessions: [
        {
          id: "CSEN 501:s2-1",
          courseCode: "CSEN 501",
          courseName: "Data Base I",
          component: "lecture" as const,
          groupNumber: "2",
          sessionNumber: 1,
          day: 0,
          startTime: "08:30",
          endTime: "10:00",
          room: "C1.101",
          instructor: "Prof. Ahmed",
        },
      ],
      daysOff: [4, 5],
    },
  ];

  const deps = {
    getStudent: vi.fn(async (id: string) => {
      if (id === normalCaller.id) return normalStudent;
      if (id === advisingCaller.id)
        return {
          id: advisingCaller.id,
          fullName: advisingCaller.name,
          studentId: "64-99999",
          studentType: "advising-student" as const,
          currentAcademicTermId: termId,
          major: "CS",
          currentSemester: 5,
        };
      return null;
    }),
    getTerm: vi.fn(async (tId: string) => (tId === termId ? term : null)),
    getStudentSchedule: vi.fn(async (userId: string, tId: string) =>
      userId === normalCaller.id && tId === termId ? studentSchedule : null,
    ),
    getEligibleDestinationGroups: vi.fn(async () => mockDestinationGroups),
  };

  return { termId, term, normalStudent, deps, service: createRequestsService(deps) };
}

describe("RequestsService.getSwapDestinations", () => {
  it("allows normal student to view eligible destination groups for whole-schedule swap", async () => {
    const { service, deps, termId } = setup();

    const result = await service.getSwapDestinations(normalCaller);

    expect(result.student).toEqual({
      id: normalCaller.id,
      fullName: normalCaller.name,
      studentId: "64-12345",
      studentType: "normal-student",
      currentGroupNumber: "1",
      registeredCourseCodes: ["CSEN 501", "MATH 501"],
    });

    expect(result.term).toMatchObject({
      id: termId,
      name: "Winter 2026",
      swapDeadline: expect.any(String),
    });

    expect(result.destinationGroups).toHaveLength(1);
    expect(result.destinationGroups[0]!.groupNumber).toBe("2");
    expect(deps.getEligibleDestinationGroups).toHaveBeenCalledWith(termId, "1", [
      "CSEN 501",
      "MATH 501",
    ]);
  });

  it("denies access to advising students with 403 Forbidden", async () => {
    const { service } = setup();

    await expect(service.getSwapDestinations(advisingCaller)).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("normal students"),
    });
  });

  it("denies a student trying to view another student's destinations", async () => {
    const { service } = setup();

    await expect(
      service.getSwapDestinations(normalCaller, "other-student-id"),
    ).rejects.toMatchObject({
      status: 403,
    });
  });

  it("allows coordinator to view a normal student's swap destinations", async () => {
    const { service, normalStudent } = setup();

    const result = await service.getSwapDestinations(coordinatorCaller, normalStudent.id);

    expect(result.student.id).toBe(normalStudent.id);
    expect(result.destinationGroups).toHaveLength(1);
  });

  it("rejects coordinator attempting to view an advising student's swap destinations with 403", async () => {
    const { service } = setup();

    await expect(
      service.getSwapDestinations(coordinatorCaller, advisingCaller.id),
    ).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("normal students"),
    });
  });

  it("returns empty destinationGroups when student has no active term", async () => {
    const { service, deps } = setup();
    deps.getStudent.mockResolvedValueOnce({
      id: normalCaller.id,
      fullName: normalCaller.name,
      studentId: "64-12345",
      studentType: "normal-student",
      currentAcademicTermId: null,
      major: "CS",
      currentSemester: 5,
    });

    const result = await service.getSwapDestinations(normalCaller);
    expect(result.destinationGroups).toEqual([]);
    expect(result.term).toBeNull();
  });
});
