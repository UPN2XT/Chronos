import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type {
  addAdvisingDraftCourse,
  listEligibleAdvisingDraftCourses,
} from "./draft-course-addition.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function user(role: string) {
  const student = role === "advising-student" || role === "normal-student";
  return {
    id: `${role}-user`,
    name: role,
    email: student ? `${role}@student.chronos.example` : `${role}@chronos.example`,
    role,
    active: true,
  };
}

async function start(role: string | null) {
  const add = vi.fn<typeof addAdvisingDraftCourse>(async () => ({
    student: {
      id: studentId,
      fullName: "Student",
      studentId: null,
      studentType: "advising-student",
    },
    availability: "available",
    schedule: null,
  }));
  const list = vi.fn<typeof listEligibleAdvisingDraftCourses>(async () => [
    { code: "HUM 201", name: "Humanities", creditHours: 2 },
  ]);
  const auth = {
    api: { getSession: async () => (role ? { user: user(role) } : null) },
  } as unknown as Auth;
  server = createApp(auth, {
    scheduleHelpers: { addAdvisingDraftCourse: add, listEligibleAdvisingDraftCourses: list },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    add,
    list,
    base: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students`,
  };
}

const studentId = "507f1f77bcf86cd799439011";

describe("Draft course addition HTTP boundary", () => {
  it("lists eligible courses for advisor and coordinator", async () => {
    for (const role of ["advisor", "coordinator"]) {
      const { list, base } = await start(role);
      const response = await fetch(`${base}/${studentId}/eligible-draft-courses`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([
        { code: "HUM 201", name: "Humanities", creditHours: 2 },
      ]);
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId);
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it.each(["administrator", "normal-student", "advising-student"])(
    "rejects %s from adding",
    async (role) => {
      const { add, base } = await start(role);
      const response = await fetch(`${base}/${studentId}/draft-courses`, {
        method: "POST",
        headers: { origin: "http://localhost:5173", "content-type": "application/json" },
        body: JSON.stringify({ courseCode: "HUM 201", expectedRevision: 1 }),
      });
      expect(response.status).toBe(403);
      expect(add).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed input and untrusted origin", async () => {
    const { add, base } = await start("advisor");
    expect(
      (
        await fetch(`${base}/${studentId}/draft-courses`, {
          method: "POST",
          headers: { origin: "https://example.invalid", "content-type": "application/json" },
          body: JSON.stringify({ courseCode: "HUM 201", expectedRevision: 1 }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${base}/${studentId}/draft-courses`, {
          method: "POST",
          headers: { origin: "http://localhost:5173", "content-type": "application/json" },
          body: JSON.stringify({ courseCode: "", expectedRevision: 0 }),
        })
      ).status,
    ).toBe(400);
    expect(add).not.toHaveBeenCalled();
  });

  it.each(["advisor", "coordinator"])("allows %s to add an eligible course", async (role) => {
    const { add, base } = await start(role);
    const response = await fetch(`${base}/${studentId}/draft-courses`, {
      method: "POST",
      headers: { origin: "http://localhost:5173", "content-type": "application/json" },
      body: JSON.stringify({ courseCode: "HUM 201", expectedRevision: 1 }),
    });
    expect(response.status).toBe(200);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ id: `${role}-user`, role }),
      studentId,
      "HUM 201",
      1,
    );
  });
});
