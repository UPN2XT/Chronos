import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type { createCalendarService } from "./calendar-service.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function user(role: string) {
  const student = role === "normal-student" || role === "advising-student";
  return {
    id: `${role}-user`,
    name: role,
    email: student ? `${role}@student.chronos.example` : `${role}@chronos.example`,
    role,
    active: true,
  };
}

const studentId = "507f1f77bcf86cd799439011";

async function start(
  role: string | null,
  getScheduleMock?: ReturnType<typeof createCalendarService>["getWeeklySchedule"],
) {
  const getWeeklySchedule =
    getScheduleMock ??
    vi.fn(async () => ({
      student: {
        id: studentId,
        fullName: "Student",
        studentId: "64-10001",
        studentType: "advising-student" as const,
      },
      availability: "available" as const,
      schedule: {
        id: "schedule-1",
        revision: 1,
        kind: "advising" as const,
        stage: "draft" as const,
        workflow: {
          status: "draft" as const,
          blockingStep: null,
          updatedAt: new Date().toISOString(),
        },
        groupNumber: null,
        term: {
          id: "term-1",
          name: "Winter 2026",
          academicYear: "2026/2027",
          season: "winter",
          timezone: "Africa/Cairo" as const,
        },
        sessions: [],
        daysOff: [],
        blockingIssues: [
          "CSEN 401: mandatory course is missing.",
          "CSEN 501: all 1 required tutorial sessions must be assigned.",
        ],
        updatedAt: new Date().toISOString(),
        courses: [],
      },
    }));

  const auth = {
    api: { getSession: async () => (role ? { user: user(role) } : null) },
  } as unknown as Auth;

  server = createApp(auth, {
    schedules: {
      getWeeklySchedule,
    } as unknown as ReturnType<typeof createCalendarService>,
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  return {
    getWeeklySchedule,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

describe("Draft schedule validation endpoint", () => {
  it("rejects an unauthenticated caller with 401", async () => {
    const { url } = await start(null);
    const res = await fetch(`${url}/${studentId}/validation`);
    expect(res.status).toBe(401);
  });

  it.each(["administrator", "normal-student", "advising-student"])(
    "rejects unauthorized role %s with 403",
    async (role) => {
      const { url } = await start(role);
      const res = await fetch(`${url}/${studentId}/validation`);
      expect(res.status).toBe(403);
    },
  );

  it("rejects invalid student identifier with 400", async () => {
    const { url } = await start("advisor");
    const res = await fetch(`${url}/not-a-valid-id/validation`);
    expect(res.status).toBe(400);
  });

  it("returns 404 when no current draft schedule is available", async () => {
    const { url } = await start(
      "advisor",
      vi.fn(async () => ({
        student: {
          id: studentId,
          fullName: "Student",
          studentId: "64-10001",
          studentType: "advising-student" as const,
        },
        availability: "no-schedule" as const,
        schedule: null,
      })),
    );

    const res = await fetch(`${url}/${studentId}/validation`);
    expect(res.status).toBe(404);
  });

  it.each(["advisor", "coordinator"])(
    "returns all draft validation issues for %s",
    async (role) => {
      const { url } = await start(role);
      const res = await fetch(`${url}/${studentId}/validation`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toMatchObject({
        studentId,
        stage: "draft",
        valid: false,
        blockingIssues: [
          "CSEN 401: mandatory course is missing.",
          "CSEN 501: all 1 required tutorial sessions must be assigned.",
        ],
      });
    },
  );

  it("returns 409 if schedule is not in draft stage", async () => {
    const { url } = await start(
      "coordinator",
      vi.fn(async () => ({
        student: {
          id: studentId,
          fullName: "Student",
          studentId: "64-10001",
          studentType: "advising-student" as const,
        },
        availability: "available" as const,
        schedule: {
          id: "schedule-1",
          revision: 1,
          kind: "advising" as const,
          stage: "processed" as const,
          workflow: {
            status: "processed" as const,
            blockingStep: null,
            updatedAt: new Date().toISOString(),
          },
          groupNumber: null,
          term: {
            id: "term-1",
            name: "Winter 2026",
            academicYear: "2026/2027",
            season: "winter",
            timezone: "Africa/Cairo" as const,
          },
          sessions: [],
          daysOff: [],
          blockingIssues: [],
          updatedAt: new Date().toISOString(),
          courses: [],
        },
      })),
    );

    const res = await fetch(`${url}/${studentId}/validation`);
    expect(res.status).toBe(409);
  });

  it("rejects a normal student's schedule", async () => {
    const { url } = await start(
      "advisor",
      vi.fn(async () => ({
        student: {
          id: studentId,
          fullName: "Student",
          studentId: "64-10001",
          studentType: "normal-student" as const,
        },
        availability: "available" as const,
        schedule: {
          id: "schedule-1",
          revision: 1,
          kind: "standard" as const,
          stage: "draft" as const,
          workflow: {
            status: "draft" as const,
            blockingStep: null,
            updatedAt: new Date().toISOString(),
          },
          groupNumber: null,
          term: {
            id: "term-1",
            name: "Winter 2026",
            academicYear: "2026/2027",
            season: "winter",
            timezone: "Africa/Cairo" as const,
          },
          sessions: [],
          daysOff: [],
          blockingIssues: [],
          updatedAt: new Date().toISOString(),
        },
      })),
    );

    const res = await fetch(`${url}/${studentId}/validation`);
    expect(res.status).toBe(400);
  });
});
