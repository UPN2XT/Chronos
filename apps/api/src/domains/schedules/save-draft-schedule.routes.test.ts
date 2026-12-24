import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { DraftScheduleSaveError, type saveAdvisingDraftSchedule } from "./draft-schedule-save.js";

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

async function start(role: string | null, saveImpl?: typeof saveAdvisingDraftSchedule) {
  const saveDraft =
    saveImpl ??
    vi.fn<typeof saveAdvisingDraftSchedule>(async () => ({
      student: {
        id: studentId,
        fullName: "Student",
        studentId: "64-10001",
        studentType: "advising-student",
      },
      availability: "available",
      schedule: {
        id: "schedule-1",
        revision: 2,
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
    scheduleHelpers: { saveAdvisingDraftSchedule: saveDraft },
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  return {
    saveDraft,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

function saveCall(
  url: string,
  id = studentId,
  body: unknown = { expectedRevision: 1 },
  origin = "http://localhost:5173",
) {
  return fetch(`${url}/${id}/draft`, {
    method: "PUT",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Save advising draft schedule HTTP boundary", () => {
  it("rejects an unauthenticated caller before the schedule service", async () => {
    const { saveDraft, url } = await start(null);
    expect((await saveCall(url)).status).toBe(401);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it.each(["administrator", "normal-student", "advising-student"])(
    "rejects unauthorized role %s",
    async (role) => {
      const { saveDraft, url } = await start(role);
      expect((await saveCall(url)).status).toBe(403);
      expect(saveDraft).not.toHaveBeenCalled();
    },
  );

  it("rejects untrusted origin requests with 403", async () => {
    const { saveDraft, url } = await start("advisor");
    const response = await saveCall(url, studentId, {}, "https://evil.example.com");
    expect(response.status).toBe(403);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("rejects invalid student identifier with 400", async () => {
    const { saveDraft, url } = await start("advisor");
    const response = await saveCall(url, "not-an-object-id");
    expect(response.status).toBe(400);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("rejects invalid expectedRevision with 400", async () => {
    const { saveDraft, url } = await start("advisor");
    const response = await saveCall(url, studentId, { expectedRevision: -1 });
    expect(response.status).toBe(400);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it.each(["advisor", "coordinator"])(
    "allows %s to save an incomplete draft schedule",
    async (role) => {
      const { saveDraft, url } = await start(role);
      const response = await saveCall(url, studentId, { expectedRevision: 1 });
      expect(response.status).toBe(200);
      expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId, {
        expectedRevision: 1,
      });
      const data = await response.json();
      expect(data.schedule.stage).toBe("draft");
      expect(data.schedule.revision).toBe(2);
    },
  );

  it("maps DraftScheduleSaveError 404 to status 404", async () => {
    const { url } = await start(
      "advisor",
      vi.fn(async () => {
        throw new DraftScheduleSaveError(
          "No draft schedule exists for this advising student.",
          404,
        );
      }),
    );
    const response = await saveCall(url);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      message: "No draft schedule exists for this advising student.",
    });
  });

  it("maps DraftScheduleSaveError 409 to status 409", async () => {
    const { url } = await start(
      "coordinator",
      vi.fn(async () => {
        throw new DraftScheduleSaveError(
          "This draft schedule changed. Refresh it and try again.",
          409,
        );
      }),
    );
    const response = await saveCall(url);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "This draft schedule changed. Refresh it and try again.",
    });
  });
});
