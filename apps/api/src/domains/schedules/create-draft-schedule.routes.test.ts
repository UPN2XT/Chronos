import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import {
  DraftScheduleCreationError,
  type createAdvisingDraftSchedule,
} from "./draft-schedule-creation.js";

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

async function start(role: string | null, creationImpl?: typeof createAdvisingDraftSchedule) {
  const createDraft =
    creationImpl ??
    vi.fn<typeof createAdvisingDraftSchedule>(async () => ({
      student: {
        id: studentId,
        fullName: "Student",
        studentId: "64-10001",
        studentType: "advising-student",
      },
      availability: "available",
      schedule: {
        id: "schedule-1",
        revision: 1,
        kind: "advising",
        stage: "draft",
        workflow: {
          status: "draft",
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
        blockingIssues: ["No courses have been assigned."],
        updatedAt: new Date().toISOString(),
        courses: [],
      },
    }));

  const auth = {
    api: { getSession: async () => (role ? { user: user(role) } : null) },
  } as unknown as Auth;

  server = createApp(auth, {
    scheduleHelpers: { createAdvisingDraftSchedule: createDraft },
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  return {
    createDraft,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

function creation(url: string, id = studentId, origin = "http://localhost:5173") {
  return fetch(`${url}/${id}/draft`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
  });
}

describe("Create open draft schedule HTTP boundary", () => {
  it("rejects an unauthenticated caller before the schedule service", async () => {
    const { createDraft, url } = await start(null);
    expect((await creation(url)).status).toBe(401);
    expect(createDraft).not.toHaveBeenCalled();
  });

  it.each(["administrator", "normal-student", "advising-student"])(
    "rejects unauthorized role %s",
    async (role) => {
      const { createDraft, url } = await start(role);
      const response = await creation(url);
      expect(response.status).toBe(403);
      expect((await response.json()).message).toBe("Advisor or Coordinator access required.");
      expect(createDraft).not.toHaveBeenCalled();
    },
  );

  it("rejects an untrusted request origin", async () => {
    const { createDraft, url } = await start("advisor");
    const response = await creation(url, studentId, "https://evil.example.com");
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Untrusted request origin.");
    expect(createDraft).not.toHaveBeenCalled();
  });

  it("rejects a malformed student id", async () => {
    const { createDraft, url } = await start("coordinator");
    const response = await creation(url, "invalid-student-id");
    expect(response.status).toBe(400);
    expect(createDraft).not.toHaveBeenCalled();
  });

  it.each(["advisor", "coordinator"])(
    "asks the schedule service to create an open draft schedule for %s",
    async (role) => {
      const { createDraft, url } = await start(role);
      const response = await creation(url);
      expect(response.status).toBe(201);
      const json = await response.json();
      expect(json.availability).toBe("available");
      expect(json.schedule.stage).toBe("draft");
      expect(createDraft).toHaveBeenCalledWith(
        expect.objectContaining({ id: `${role}-user`, role }),
        studentId,
      );
    },
  );

  it("forwards DraftScheduleCreationError with the mapped status code", async () => {
    const errorService = vi.fn(async () => {
      throw new DraftScheduleCreationError(
        "A schedule already exists for this student in the current term.",
        409,
      );
    });
    const { url } = await start("advisor", errorService as never);
    const response = await creation(url);
    expect(response.status).toBe(409);
    expect((await response.json()).message).toBe(
      "A schedule already exists for this student in the current term.",
    );
  });
});
