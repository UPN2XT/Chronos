import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type { removeAdvisingDraftCourse } from "./draft-course-removal.js";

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

async function start(role: string | null) {
  const remove = vi.fn<typeof removeAdvisingDraftCourse>(async () => ({
    student: {
      id: "507f1f77bcf86cd799439011",
      fullName: "Student",
      studentId: null,
      studentType: "advising-student",
    },
    availability: "available",
    schedule: null,
  }));
  const auth = {
    api: { getSession: async () => (role ? { user: user(role) } : null) },
  } as unknown as Auth;
  server = createApp(auth, {
    scheduleHelpers: { removeAdvisingDraftCourse: remove },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    remove,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

const studentId = "507f1f77bcf86cd799439011";

function removal(
  url: string,
  id = studentId,
  courseCode = "HUM%20201",
  body: unknown = { expectedRevision: 1 },
) {
  return fetch(`${url}/${id}/draft-courses/${courseCode}`, {
    method: "DELETE",
    headers: { origin: "http://localhost:5173", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Draft course removal HTTP boundary", () => {
  it("rejects an unauthenticated caller before the schedule service", async () => {
    const { remove, url } = await start(null);
    expect((await removal(url)).status).toBe(401);
    expect(remove).not.toHaveBeenCalled();
  });

  it.each(["administrator", "normal-student", "advising-student"])("rejects %s", async (role) => {
    const { remove, url } = await start(role);
    const response = await removal(url);
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Advisor or Coordinator access required.");
    expect(remove).not.toHaveBeenCalled();
  });

  it("rejects an untrusted origin", async () => {
    const { remove, url } = await start("advisor");
    const response = await fetch(`${url}/${studentId}/draft-courses/HUM%20201`, {
      method: "DELETE",
      headers: { origin: "https://example.invalid", "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 1 }),
    });
    expect(response.status).toBe(403);
    expect(remove).not.toHaveBeenCalled();
  });

  it("rejects a malformed student id and an invalid course code", async () => {
    const { remove, url } = await start("coordinator");
    expect((await removal(url, "not-an-id")).status).toBe(400);
    expect((await removal(url, studentId, "bad%20code%21")).status).toBe(400);
    expect((await removal(url, studentId, "HUM%20201", {})).status).toBe(400);
    expect(remove).not.toHaveBeenCalled();
  });

  it.each(["advisor", "coordinator"])(
    "asks the schedule service to remove the selected course for %s",
    async (role) => {
      const { remove, url } = await start(role);
      const response = await removal(url);
      expect(response.status).toBe(200);
      expect(remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: `${role}-user`, role }),
        studentId,
        "HUM 201",
        1,
      );
    },
  );
});
