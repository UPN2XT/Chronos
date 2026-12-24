import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import {
  ScheduleProcessingError,
  type processAdvisingSchedule,
} from "./process-advising-schedule.js";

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

async function start(role: string | null, processImpl?: typeof processAdvisingSchedule) {
  const process =
    processImpl ??
    vi.fn<typeof processAdvisingSchedule>(async () => ({
      student: {
        id: studentId,
        fullName: "Advising Student",
        studentId: "64-10001",
        studentType: "advising-student",
      },
      availability: "available",
      schedule: {
        id: "schedule-1",
        revision: 3,
        kind: "advising",
        stage: "processed",
        workflow: {
          status: "processed",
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
    scheduleHelpers: { processAdvisingSchedule: process },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    process,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

function processCall(
  url: string,
  id = studentId,
  body: unknown = { expectedRevision: 3 },
  origin = "http://localhost:5173",
) {
  return fetch(`${url}/${id}/process`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Process advising schedule HTTP boundary", () => {
  it("rejects unauthenticated callers and roles other than Advisor or Coordinator", async () => {
    for (const role of [null, "administrator", "normal-student", "advising-student"]) {
      const { process, url } = await start(role);
      expect((await processCall(url)).status).toBe(role === null ? 401 : 403);
      expect(process).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it.each(["advisor", "coordinator"])("allows %s to process a valid schedule", async (role) => {
    const { process, url } = await start(role);
    const response = await processCall(url);
    expect(response.status).toBe(200);
    expect(process).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId, 3);
    expect((await response.json()).schedule.stage).toBe("processed");
  });

  it("rejects an untrusted request origin before calling the service", async () => {
    const { process, url } = await start("advisor");
    expect((await processCall(url, studentId, undefined, "https://evil.example.com")).status).toBe(
      403,
    );
    expect(process).not.toHaveBeenCalled();
  });

  it("rejects malformed student IDs and revisions", async () => {
    const { process, url } = await start("advisor");
    expect((await processCall(url, "invalid")).status).toBe(400);
    expect((await processCall(url, studentId, { expectedRevision: 0 })).status).toBe(400);
    expect(process).not.toHaveBeenCalled();
  });

  it("maps unresolved request blockers to 409", async () => {
    const { url } = await start(
      "coordinator",
      vi.fn(async () => {
        throw new ScheduleProcessingError(
          "Resolve all Pending slot-change requests before processing this schedule.",
          409,
        );
      }),
    );
    const response = await processCall(url);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "Resolve all Pending slot-change requests before processing this schedule.",
    });
  });
});
