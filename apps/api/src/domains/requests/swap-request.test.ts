import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { StudentProfile } from "../accounts/model.js";
import type { CurrentAccount } from "../accounts/service.js";
import type { WeeklySchedule } from "../schedules/calendar-contract.js";
import { AcademicTerm } from "../terms/model.js";
import { createRequestsService, SwapRequestError } from "./service.js";
import { SwapRequest } from "./model.js";
import type { SwapRequestView } from "./contract.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
});

const normalStudent: CurrentAccount = {
  id: "507f1f77bcf86cd799439011",
  name: "Normal Student",
  email: "student@student.chronos.example",
  role: "normal-student",
};

const schedule: WeeklySchedule = {
  student: {
    id: normalStudent.id,
    fullName: normalStudent.name,
    studentId: "64-12345",
    studentType: "normal-student",
  },
  availability: "available",
  schedule: {
    id: "schedule-record-1",
    revision: 4,
    kind: "standard",
    stage: "processed",
    workflow: { status: "schedule-assigned", blockingStep: null, updatedAt: null },
    groupNumber: "1",
    term: {
      id: "507f1f77bcf86cd799439012",
      name: "Winter 2026",
      academicYear: "2026/2027",
      season: "winter",
      timezone: "Africa/Cairo",
    },
    sessions: [
      {
        id: "session-1",
        courseCode: "CSEN 501",
        courseName: "Data Base I",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 0,
        startTime: "08:30",
        endTime: "10:00",
        room: "C1.101",
        instructor: "Dr. Tarek",
      },
    ],
    daysOff: [4, 5],
    blockingIssues: [],
    updatedAt: "2026-10-07T12:00:00.000Z",
  },
};

const desiredGroups = [
  {
    templateId: "template-group-2",
    groupNumber: "2",
    major: "CS",
    semester: 5,
    academicTermId: "507f1f77bcf86cd799439012",
    courseCodes: ["CSEN 501"],
    sessions: [],
    daysOff: [4, 5],
  },
];

function setup(overrides: NonNullable<Parameters<typeof createRequestsService>[0]> = {}) {
  const profile = new StudentProfile({
    userId: normalStudent.id,
    studentId: "64-12345",
    faculty: "MET",
    currentSemester: 5,
    academicStanding: "good-academic-standing",
  }).toObject();
  const term = new AcademicTerm({
    name: "Winter 2026",
    academicYear: "2026/2027",
    season: "winter",
    startsAt: new Date("2026-10-01T08:00:00Z"),
    endsAt: new Date("2027-02-01T16:00:00Z"),
    teachingStartsAt: new Date("2026-10-08T08:00:00Z"),
    teachingEndsAt: new Date("2027-01-15T16:00:00Z"),
    advisingDeadline: new Date("2026-10-20T22:00:00Z"),
    swapDeadline: new Date("2026-10-25T22:00:00Z"),
  }).toObject();
  const savedRequest: SwapRequestView = {
    id: "swap-request-1",
    academicTermId: schedule.schedule!.term.id,
    currentGroup: "1",
    currentSchedule: {
      scheduleId: schedule.schedule!.id,
      revision: schedule.schedule!.revision,
      sessions: schedule.schedule!.sessions,
      daysOff: schedule.schedule!.daysOff,
    },
    desiredGroups: ["2"],
    status: "Open",
  };
  const deps = {
    getStudent: vi.fn(async () => ({
      id: normalStudent.id,
      fullName: normalStudent.name,
      studentId: "64-12345",
      studentType: "normal-student" as const,
      major: "CS",
      currentSemester: 5,
      currentAcademicTermId: schedule.schedule!.term.id,
    })),
    getStudentProfile: vi.fn(async () => profile),
    getTerm: vi.fn(async () => term),
    getStudentSchedule: vi.fn(async () => null),
    getWeeklySchedule: vi.fn(async () => schedule),
    getEligibleDestinationGroups: vi.fn(async () => desiredGroups),
    findOpenSwapRequest: vi.fn(async () => false),
    createSwapRequest: vi.fn(async () => savedRequest),
    enqueueMarketplaceRematch: vi.fn(async () => undefined),
    now: vi.fn(() => new Date("2026-10-08T12:00:00.000Z")),
    ...overrides,
  };
  return { profile, term, deps, service: createRequestsService(deps) };
}

describe("Whole-schedule swap request submission", () => {
  it("stores a server-derived current group and complete processed schedule snapshot", async () => {
    const { profile, deps, service } = setup();

    const created = await service.createSwapRequest(normalStudent, { desiredGroups: ["2"] });

    expect(created).toMatchObject({
      currentGroup: "1",
      academicTermId: schedule.schedule!.term.id,
      desiredGroups: ["2"],
      status: "Open",
      currentSchedule: {
        scheduleId: "schedule-record-1",
        revision: 4,
        sessions: schedule.schedule!.sessions,
        daysOff: [4, 5],
      },
    });
    expect(deps.createSwapRequest).toHaveBeenCalledWith(
      expect.objectContaining({ requester: profile._id, currentGroup: "1" }),
    );
    expect(deps.findOpenSwapRequest).toHaveBeenCalledWith(profile._id);
    expect(deps.enqueueMarketplaceRematch).toHaveBeenCalledWith(schedule.schedule!.term.id);
  });

  it("rejects requests when a student already has an open request", async () => {
    const { deps, service } = setup({ findOpenSwapRequest: vi.fn(async () => true) });

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["2"] }),
    ).rejects.toMatchObject({
      status: 409,
      message: "You already have an active whole-schedule swap request.",
    });
    expect(deps.createSwapRequest).not.toHaveBeenCalled();
  });

  it("rejects schedules that are not available as processed standard schedules", async () => {
    const draft = { ...schedule, schedule: { ...schedule.schedule!, stage: "draft" as const } };
    const { deps, service } = setup({ getWeeklySchedule: vi.fn(async () => draft) });

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["2"] }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("must be processed"),
    });
    expect(deps.createSwapRequest).not.toHaveBeenCalled();
  });

  it("rejects the submission after the term swap deadline", async () => {
    const { deps, service } = setup({
      now: vi.fn(() => new Date("2026-10-26T00:00:00.000Z")),
    });

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["2"] }),
    ).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("deadline"),
    });
    expect(deps.createSwapRequest).not.toHaveBeenCalled();
  });

  it("rechecks the deadline immediately before creating the request", async () => {
    const { deps, service } = setup({
      now: vi
        .fn()
        .mockReturnValueOnce(new Date("2026-10-25T21:59:59.000Z"))
        .mockReturnValueOnce(new Date("2026-10-25T22:00:01.000Z")),
    });

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["2"] }),
    ).rejects.toMatchObject({ status: 403, message: expect.stringContaining("deadline") });
    expect(deps.createSwapRequest).not.toHaveBeenCalled();
  });

  it("rejects a desired group that is no longer eligible", async () => {
    const { deps, service } = setup();

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["8"] }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("currently eligible"),
    });
    expect(deps.createSwapRequest).not.toHaveBeenCalled();
  });

  it("keeps only one open request per student with a partial unique index", () => {
    expect(SwapRequest.schema.indexes()).toContainEqual([
      { requester: 1 },
      { unique: true, partialFilterExpression: { status: "Open" } },
    ]);
  });

  it("translates a concurrent duplicate insert into an active-request conflict", async () => {
    const duplicateKey = Object.assign(new Error("Duplicate key"), { code: 11000 });
    const { service } = setup({
      createSwapRequest: vi.fn(async () => {
        throw duplicateKey;
      }),
    });

    await expect(
      service.createSwapRequest(normalStudent, { desiredGroups: ["2"] }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("active") });
  });
});

describe("Swap request HTTP endpoint", () => {
  async function start(user: unknown, service: Record<string, ReturnType<typeof vi.fn>>) {
    const auth = { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
    server = createApp(auth, { requests: service as never }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;
    return `http://127.0.0.1:${port}/api/requests/swap-requests`;
  }

  it("creates a request for an authenticated normal student", async () => {
    const user = { ...normalStudent, active: true };
    const createSwapRequest = vi.fn(async () => ({
      id: "swap-request-1",
      academicTermId: schedule.schedule!.term.id,
      currentGroup: "1",
      currentSchedule: {
        scheduleId: "schedule-record-1",
        revision: 4,
        sessions: schedule.schedule!.sessions,
        daysOff: [4, 5],
      },
      desiredGroups: ["2"],
      status: "Open",
    }));
    const url = await start(user, { getSwapDestinations: vi.fn(), createSwapRequest });

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desiredGroups: ["2"] }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ currentGroup: "1", desiredGroups: ["2"] });
    expect(createSwapRequest).toHaveBeenCalledWith(user, { desiredGroups: ["2"] });
  });

  it("rejects other roles and client-supplied current schedule fields", async () => {
    const createSwapRequest = vi.fn();
    const advisor = {
      id: "advisor-1",
      name: "Advisor",
      email: "advisor@chronos.example",
      role: "advisor",
      active: true,
    };
    const advisorUrl = await start(advisor, { getSwapDestinations: vi.fn(), createSwapRequest });
    const forbidden = await fetch(advisorUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desiredGroups: ["2"] }),
    });
    expect(forbidden.status).toBe(403);

    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    const studentUrl = await start(
      { ...normalStudent, active: true },
      {
        getSwapDestinations: vi.fn(),
        createSwapRequest,
      },
    );
    const invalid = await fetch(studentUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desiredGroups: ["2"], currentGroup: "99", currentSchedule: {} }),
    });

    expect(invalid.status).toBe(400);
    expect(createSwapRequest).not.toHaveBeenCalled();
  });

  it("maps an active-request conflict to 409", async () => {
    const user = { ...normalStudent, active: true };
    const createSwapRequest = vi.fn(async () => {
      throw new SwapRequestError(409, "You already have an active whole-schedule swap request.");
    });
    const url = await start(user, { getSwapDestinations: vi.fn(), createSwapRequest });

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desiredGroups: ["2"] }),
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: "You already have an active whole-schedule swap request.",
    });
  });
});
