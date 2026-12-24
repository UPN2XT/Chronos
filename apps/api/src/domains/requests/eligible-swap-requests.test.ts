import type { Server } from "node:http";
import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const normalStudent: CurrentAccount = {
  id: "viewer-account",
  name: "Viewer Name",
  email: "viewer@student.chronos.example",
  role: "normal-student",
};

const termId = "winter-2026";
const viewerProfileId = new Types.ObjectId("507f1f77bcf86cd799439001");
const viewerScheduleId = new Types.ObjectId("507f1f77bcf86cd799439002");
const requesterProfileId = new Types.ObjectId("507f1f77bcf86cd799439003");
const requesterScheduleId = new Types.ObjectId("507f1f77bcf86cd799439004");
const groupOneTemplateId = new Types.ObjectId("507f1f77bcf86cd799439005");
const groupTwoTemplateId = new Types.ObjectId("507f1f77bcf86cd799439006");
const eligibleRequestId = new Types.ObjectId("507f1f77bcf86cd799439007");

const session = {
  id: "CSEN501-lecture-1",
  courseCode: "CSEN 501",
  courseName: "Data Base I",
  component: "lecture" as const,
  groupNumber: "1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: null,
};

const groupSchedules = [
  {
    templateId: groupOneTemplateId.toString(),
    groupNumber: "1",
    major: "CS",
    semester: 5,
    academicTermId: termId,
    courseCodes: ["CSEN 501"],
    sessions: [session],
    daysOff: [4, 5],
  },
  {
    templateId: groupTwoTemplateId.toString(),
    groupNumber: "2",
    major: "CS",
    semester: 5,
    academicTermId: termId,
    courseCodes: ["CSEN 501"],
    sessions: [{ ...session, id: "CSEN501-lecture-2", groupNumber: "2", room: "C2.101" }],
    daysOff: [2, 3],
  },
];

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    _id: eligibleRequestId,
    requester: requesterProfileId,
    academicTermId: termId,
    currentGroup: "2",
    currentGroupTemplateId: {
      _id: groupTwoTemplateId,
      academicTermId: termId,
      major: "CS",
      semester: 5,
      groupNumber: "2",
      assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g2"] }],
    },
    currentSchedule: {
      scheduleId: requesterScheduleId.toString(),
      revision: 1,
      sessions: [{ ...session, id: "CSEN501-lecture-2", groupNumber: "2", room: "C2.101" }],
      daysOff: [2, 3],
    },
    desiredGroups: ["1"],
    desiredGroupTemplateIds: [
      {
        _id: groupOneTemplateId,
        academicTermId: termId,
        major: "CS",
        semester: 5,
        groupNumber: "1",
        assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g1"] }],
      },
    ],
    status: "Open",
    createdAt: new Date("2026-10-15T09:00:00.000Z"),
    ...overrides,
  };
}

function makeService(
  requests = [candidate()],
  extraProfiles: unknown[] = [],
  extraSchedules: unknown[] = [],
  extraWorkflows: unknown[] = [],
) {
  const workflow = {
    studentUserId: "requester-account",
    actions: [
      {
        action: "schedule-assigned",
        sourceId: requesterScheduleId.toString(),
        revision: 1,
        actorRole: "coordinator",
      },
    ],
  };
  return createRequestsService({
    getStudentProfile: vi.fn(async (userId: string) =>
      userId === normalStudent.id
        ? {
            _id: viewerProfileId,
            currentAcademicTermId: termId,
            major: "CS",
            currentSemester: 5,
          }
        : null,
    ) as never,
    getWeeklySchedule: vi.fn(async () => ({
      student: {
        id: normalStudent.id,
        fullName: normalStudent.name,
        studentId: "64-12345",
        studentType: "normal-student" as const,
      },
      availability: "available" as const,
      schedule: {
        id: viewerScheduleId.toString(),
        revision: 1,
        kind: "standard" as const,
        stage: "processed" as const,
        workflow: { status: "processed", lastActionAt: null },
        groupNumber: "1",
        term: {
          id: termId,
          name: "Winter 2026",
          academicYear: "2026/2027",
          season: "Winter",
          timezone: "Africa/Cairo" as const,
        },
        sessions: [session],
        daysOff: [4, 5],
        blockingIssues: [],
        updatedAt: "2026-10-15T09:00:00.000Z",
      },
    })) as never,
    getStudentSchedule: vi.fn(async (userId: string) =>
      userId === normalStudent.id
        ? {
            _id: viewerScheduleId,
            studentUserId: userId,
            academicTermId: termId,
            kind: "standard",
            revision: 1,
            standardTemplateId: groupOneTemplateId.toString(),
            groupNumber: "1",
            assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g1"] }],
          }
        : null,
    ) as never,
    getGroupSchedules: vi.fn(async () => groupSchedules) as never,
    findIncomingOpenSwapRequests: vi.fn(async () => requests) as never,
    findRequesterProfiles: vi.fn(async () => [
      {
        _id: requesterProfileId,
        userId: "requester-account",
        currentAcademicTermId: termId,
        major: "CS",
        currentSemester: 5,
      },
      ...extraProfiles,
    ]) as never,
    findRequesterSchedules: vi.fn(async () => [
      {
        _id: requesterScheduleId,
        studentUserId: "requester-account",
        academicTermId: termId,
        kind: "standard",
        revision: 1,
        standardTemplateId: groupTwoTemplateId.toString(),
        groupNumber: "2",
        assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g2"] }],
        validation: {
          revision: 1,
          checkedAt: new Date("2026-10-15T08:00:00.000Z"),
          checkedBy: "coordinator-account",
          blockingIssues: [],
        },
      },
      ...extraSchedules,
    ]) as never,
    findRequesterWorkflows: vi.fn(async () => [workflow, ...extraWorkflows]) as never,
  });
}

describe("View anonymous eligible open whole-schedule swap requests", () => {
  let server: Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("returns only fully processed same-term, exact-course matches without requester identity", async () => {
    const service = makeService();
    const results = await service.getEligibleSwapRequests(normalStudent);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: eligibleRequestId.toString(),
      academicTermId: termId,
      status: "Open",
      currentGroup: {
        groupNumber: "2",
        courseCodes: ["CSEN 501"],
        assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-g2"] }],
      },
      desiredGroups: [
        {
          groupNumber: "1",
          assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-g1"] }],
        },
      ],
    });
    expect(JSON.stringify(results)).not.toMatch(
      /requester|requester-account|guc\.edu|studentId|userId/i,
    );
  });

  it("excludes requests with a different course set, wrong target, terminal status, stale schedule, or draft workflow", async () => {
    const wrongCoursesProfileId = new Types.ObjectId("507f1f77bcf86cd799439008");
    const wrongCoursesScheduleId = new Types.ObjectId("507f1f77bcf86cd799439009");
    const draftProfileId = new Types.ObjectId("507f1f77bcf86cd799439010");
    const draftScheduleId = new Types.ObjectId("507f1f77bcf86cd799439011");
    const wrongTermProfileId = new Types.ObjectId("507f1f77bcf86cd799439012");
    const wrongTermScheduleId = new Types.ObjectId("507f1f77bcf86cd799439013");
    const wrongCoursesRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439014"),
      requester: wrongCoursesProfileId,
      currentSchedule: {
        scheduleId: wrongCoursesScheduleId.toString(),
        revision: 1,
        sessions: [{ ...session, courseCode: "CSEN 502", groupNumber: "2" }],
        daysOff: [2, 3],
      },
    });
    const wrongTargetRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439015"),
      desiredGroups: ["3"],
    });
    const terminalRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439016"),
      status: "Completed",
    });
    const staleRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439017"),
      currentSchedule: {
        scheduleId: new Types.ObjectId("507f1f77bcf86cd799439018").toString(),
        revision: 1,
        sessions: [session],
        daysOff: [2, 3],
      },
    });
    const draftRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439019"),
      requester: draftProfileId,
      currentSchedule: {
        scheduleId: draftScheduleId.toString(),
        revision: 1,
        sessions: [{ ...session, groupNumber: "2" }],
        daysOff: [2, 3],
      },
    });
    const wrongTermRequest = candidate({
      _id: new Types.ObjectId("507f1f77bcf86cd799439020"),
      requester: wrongTermProfileId,
      academicTermId: "spring-2026",
      currentSchedule: {
        scheduleId: wrongTermScheduleId.toString(),
        revision: 1,
        sessions: [{ ...session, groupNumber: "2" }],
        daysOff: [2, 3],
      },
    });

    const service = makeService(
      [
        wrongCoursesRequest,
        wrongTargetRequest,
        terminalRequest,
        staleRequest,
        draftRequest,
        wrongTermRequest,
      ] as never,
      [
        {
          _id: wrongCoursesProfileId,
          userId: "wrong-course",
          currentAcademicTermId: termId,
          major: "CS",
          currentSemester: 5,
        },
        {
          _id: draftProfileId,
          userId: "draft-account",
          currentAcademicTermId: termId,
          major: "CS",
          currentSemester: 5,
        },
        {
          _id: wrongTermProfileId,
          userId: "wrong-term",
          currentAcademicTermId: "spring-2026",
          major: "CS",
          currentSemester: 5,
        },
      ],
      [
        {
          _id: wrongCoursesScheduleId,
          studentUserId: "wrong-course",
          academicTermId: termId,
          kind: "standard",
          revision: 1,
          standardTemplateId: groupTwoTemplateId.toString(),
          groupNumber: "2",
          assignments: [{ courseCode: "CSEN 502", offeringRevision: 1, slotIds: ["slot-x"] }],
          validation: {
            revision: 1,
            checkedAt: new Date(),
            checkedBy: "coord",
            blockingIssues: [],
          },
        },
        {
          _id: draftScheduleId,
          studentUserId: "draft-account",
          academicTermId: termId,
          kind: "standard",
          revision: 1,
          standardTemplateId: groupTwoTemplateId.toString(),
          groupNumber: "2",
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g2"] }],
          validation: {
            revision: 1,
            checkedAt: new Date(),
            checkedBy: "coord",
            blockingIssues: [],
          },
        },
        {
          _id: wrongTermScheduleId,
          studentUserId: "wrong-term",
          academicTermId: "spring-2026",
          kind: "standard",
          revision: 1,
          standardTemplateId: groupTwoTemplateId.toString(),
          groupNumber: "2",
          assignments: [{ courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["slot-g2"] }],
          validation: {
            revision: 1,
            checkedAt: new Date(),
            checkedBy: "coord",
            blockingIssues: [],
          },
        },
      ],
      [
        {
          studentUserId: "wrong-course",
          actions: [
            {
              action: "schedule-assigned",
              sourceId: wrongCoursesScheduleId.toString(),
              revision: 1,
              actorRole: "coordinator",
            },
          ],
        },
        { studentUserId: "draft-account", actions: [] },
        {
          studentUserId: "wrong-term",
          actions: [
            {
              action: "schedule-assigned",
              sourceId: wrongTermScheduleId.toString(),
              revision: 1,
              actorRole: "coordinator",
            },
          ],
        },
      ],
    );

    await expect(service.getEligibleSwapRequests(normalStudent)).resolves.toEqual([]);
  });

  it("denies other roles before loading student records", async () => {
    const getStudentProfile = vi.fn();
    const service = createRequestsService({ getStudentProfile: getStudentProfile as never });

    await expect(
      service.getEligibleSwapRequests({ ...normalStudent, role: "advisor" }),
    ).rejects.toMatchObject({ status: 403 });
    expect(getStudentProfile).not.toHaveBeenCalled();
  });

  it("exposes the eligible request endpoint to authenticated Normal Students only", async () => {
    const auth = {
      api: { getSession: async () => ({ user: { ...normalStudent, active: true } }) },
    } as unknown as Auth;
    const requests = {
      getEligibleSwapRequests: vi.fn(async () => []),
    };
    server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;

    const response = await fetch(`http://127.0.0.1:${port}/api/requests/swap-requests/eligible`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    expect(requests.getEligibleSwapRequests).toHaveBeenCalled();
  });

  it("rejects other authenticated roles at the eligible-request route", async () => {
    const auth = {
      api: {
        getSession: async () => ({
          user: {
            id: "advisor-account",
            name: "Advisor",
            email: "advisor@chronos.example",
            role: "advisor",
            active: true,
          },
        }),
      },
    } as unknown as Auth;
    const requests = { getEligibleSwapRequests: vi.fn() };
    server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;

    const response = await fetch(`http://127.0.0.1:${port}/api/requests/swap-requests/eligible`);

    expect(response.status).toBe(403);
    expect(requests.getEligibleSwapRequests).not.toHaveBeenCalled();
  });
});
