import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { ScheduleReopeningError, type reopenAdvisingSchedule } from "./reopen-advising-schedule.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

const studentId = "507f1f77bcf86cd799439011";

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

async function start(role: string | null, reopenImpl?: typeof reopenAdvisingSchedule) {
  const reopen =
    reopenImpl ??
    vi.fn<typeof reopenAdvisingSchedule>(async () => ({
      student: {
        id: studentId,
        fullName: "Advising Student",
        studentId: "64-82001",
        studentType: "advising-student",
      },
      availability: "available",
      schedule: {
        id: "schedule-1",
        revision: 3,
        kind: "advising",
        stage: "draft",
        workflow: {
          status: "reopened",
          blockingStep: null,
          updatedAt: new Date().toISOString(),
        },
        groupNumber: null,
        term: {
          id: "term-1",
          name: "Winter 2026",
          academicYear: "2026/2027",
          season: "winter",
          timezone: "Africa/Cairo",
        },
        sessions: [],
        daysOff: [],
        blockingIssues: [],
        updatedAt: new Date().toISOString(),
      },
    }));
  const auth = {
    api: { getSession: async () => (role ? { user: user(role) } : null) },
  } as unknown as Auth;
  server = createApp(auth, {
    scheduleHelpers: { reopenAdvisingSchedule: reopen },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    reopen,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

function reopenCall(
  url: string,
  id = studentId,
  body: unknown = {
    expectedRevision: 3,
    reason: "Correct a course placement",
  },
  origin = "http://localhost:5173",
) {
  return fetch(`${url}/${id}/reopen`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Reopen processed schedule HTTP boundary", () => {
  it("rejects unauthenticated callers and roles other than Advisor or Coordinator", async () => {
    for (const role of [null, "administrator", "normal-student", "advising-student"]) {
      const { reopen, url } = await start(role);
      expect((await reopenCall(url)).status).toBe(role === null ? 401 : 403);
      expect(reopen).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it.each(["advisor", "coordinator"])("allows %s to reopen with a reason", async (role) => {
    const { reopen, url } = await start(role);
    const response = await reopenCall(url);
    expect(response.status).toBe(200);
    expect(reopen).toHaveBeenCalledWith(
      expect.objectContaining({ role }),
      studentId,
      3,
      "Correct a course placement",
    );
    expect((await response.json()).schedule.stage).toBe("draft");
  });

  it("rejects a missing/blank reason, malformed revision and untrusted origin", async () => {
    const { reopen, url } = await start("advisor");
    expect((await reopenCall(url, studentId, { expectedRevision: 3, reason: " " })).status).toBe(
      400,
    );
    expect((await reopenCall(url, studentId, { expectedRevision: 0, reason: "Fix" })).status).toBe(
      400,
    );
    expect((await reopenCall(url, studentId, undefined, "https://evil.example.com")).status).toBe(
      403,
    );
    expect(reopen).not.toHaveBeenCalled();
  });

  it("maps a schedule that is not processed to 409", async () => {
    const { url } = await start(
      "coordinator",
      vi.fn(async () => {
        throw new ScheduleReopeningError(
          "Only a processed advising schedule can be reopened.",
          409,
        );
      }),
    );
    const response = await reopenCall(url);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "Only a processed advising schedule can be reopened.",
    });
  });
});
