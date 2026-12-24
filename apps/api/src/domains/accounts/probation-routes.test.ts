import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import { roles } from "./policy.js";

let server: Server | undefined;

const validStanding = {
  studentUserId: "student-123",
  academicTermId: "507f1f77bcf86cd799439011",
  academicStanding: "probation",
} as const;

async function startApp(role: string, recordSemesterAcademicStanding = vi.fn(async () => true)) {
  const user = {
    id: "staff-123",
    name: "Test User",
    email: `staff@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
    role,
    active: true,
  };

  const auth = {
    api: {
      getSession: async () => ({ user }),
    },
  } as unknown as Auth;

  server = createApp(auth, {
    profiles: {
      recordSemesterAcademicStanding,
    },
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  const address = server.address() as { port: number };

  return {
    url: `http://127.0.0.1:${address.port}/api/accounts/academic-standing`,
    recordSemesterAcademicStanding,
  };
}

async function postStanding(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe("Academic standing endpoint", () => {
  it("allows administrators to record academic standing", async () => {
    const { url, recordSemesterAcademicStanding } = await startApp("administrator");

    const response = await postStanding(url, validStanding);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ warningQueued: true });

    expect(recordSemesterAcademicStanding).toHaveBeenCalledWith(
      validStanding.studentUserId,
      validStanding.academicTermId,
      validStanding.academicStanding,
    );
  });

  it.each(roles.filter((role) => role !== "administrator"))("rejects %s users", async (role) => {
    const { url, recordSemesterAcademicStanding } = await startApp(role);

    const response = await postStanding(url, validStanding);

    expect(response.status).toBe(403);
    expect(recordSemesterAcademicStanding).not.toHaveBeenCalled();
  });

  it("rejects invalid academic standing values", async () => {
    const { url, recordSemesterAcademicStanding } = await startApp("administrator");

    const response = await postStanding(url, {
      ...validStanding,
      academicStanding: "unknown",
    });

    expect(response.status).toBe(400);
    expect(recordSemesterAcademicStanding).not.toHaveBeenCalled();
  });

  it("rejects invalid academic term IDs", async () => {
    const { url, recordSemesterAcademicStanding } = await startApp("administrator");

    const response = await postStanding(url, {
      ...validStanding,
      academicTermId: "invalid-id",
    });

    expect(response.status).toBe(400);
    expect(recordSemesterAcademicStanding).not.toHaveBeenCalled();
  });

  it("returns 409 when a different standing already exists", async () => {
    const recordSemesterAcademicStanding = vi.fn(async () => {
      throw new Error("Academic standing has already been recorded differently for this semester.");
    });

    const { url } = await startApp("administrator", recordSemesterAcademicStanding);

    const response = await postStanding(url, validStanding);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "Academic standing has already been recorded differently for this semester.",
    });
  });

  it("reports when no warning was queued", async () => {
    const recordSemesterAcademicStanding = vi.fn(async () => false);
    const { url } = await startApp("administrator", recordSemesterAcademicStanding);

    const response = await postStanding(url, validStanding);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ warningQueued: false });
  });

  it.each([
    ["Academic term not found.", 404],
    ["Student not found.", 404],
    ["Academic standing cannot be recorded for summer terms.", 400],
    ["Academic standing cannot be recorded before the term ends.", 400],
  ] as const)("returns the correct status for %s (%i)", async (message, expectedStatus) => {
    const recordSemesterAcademicStanding = vi.fn(async () => {
      throw new Error(message);
    });

    const { url } = await startApp("administrator", recordSemesterAcademicStanding);

    const response = await postStanding(url, validStanding);

    expect(response.status).toBe(expectedStatus);
    expect(await response.json()).toEqual({ message });
  });
});
