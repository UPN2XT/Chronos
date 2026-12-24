import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { SchedulingPreferencesError } from "./preferences-service.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});
const body = {
  academicTermId: "111111111111111111111111",
  revision: 0,
  preferences: [{ kind: "day-off", day: 5 }],
  note: "Prefer Fridays off.",
};
const view = {
  academicTerm: {
    id: body.academicTermId,
    name: "Winter 2026",
    advisingDeadline: "2026-10-10T20:59:59.000Z",
    timezone: "Africa/Cairo" as const,
  },
  revision: 1,
  preferences: body.preferences as [{ kind: "day-off"; day: number }],
  note: body.note,
  updatedAt: "2026-10-10T10:00:00.000Z",
  canEdit: true,
  groups: [],
};
async function setup(role: string | null = "advising-student", active = true) {
  const user = role
    ? {
        id: "own-student",
        name: "Student",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  const auth = { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
  const service = {
    get: vi.fn(async () => view),
    save: vi.fn(async () => view),
    getForStudent: vi.fn(async () => view),
  };
  server = createApp(auth, { schedulingPreferences: service }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const url = `${baseUrl}/advising/preferences`;
  return { service, url, baseUrl };
}
function put(url: string, value: unknown = body, origin = "http://localhost:5173") {
  return fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(value),
  });
}
describe("Scheduling preference HTTP boundary", () => {
  it("reads and saves only the authenticated student identity", async () => {
    const { url, service } = await setup();
    expect((await fetch(url)).status).toBe(200);
    const response = await put(url);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(service.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: "own-student", role: "advising-student" }),
      body,
    );
  });
  it.each(["normal-student", "advisor", "coordinator", "administrator"])(
    "refuses %s reads and writes",
    async (role) => {
      const { url, service } = await setup(role);
      expect((await fetch(url)).status).toBe(403);
      expect((await put(url)).status).toBe(403);
      expect(service.get).not.toHaveBeenCalled();
      expect(service.save).not.toHaveBeenCalled();
    },
  );
  it.each([null, "advising-student"])("rejects missing or inactive sessions (%s)", async (role) => {
    const { url, service } = await setup(role, false);
    expect((await fetch(url)).status).toBe(401);
    expect((await put(url)).status).toBe(401);
    expect(service.save).not.toHaveBeenCalled();
  });
  it("rejects untrusted origins and other-student input fields", async () => {
    const { url, service } = await setup();
    expect((await put(url, body, "https://untrusted.example")).status).toBe(403);
    expect((await put(url, { ...body, studentUserId: "other-student" })).status).toBe(400);
    expect(service.save).not.toHaveBeenCalled();
  });
  it.each([400, 403, 404, 409] as const)(
    "returns domain failure %s without claiming success",
    async (status) => {
      const { url, service } = await setup();
      service.save.mockRejectedValueOnce(new SchedulingPreferencesError(status, "Domain error."));
      const response = await put(url);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ message: "Domain error." });
    },
  );
});

describe("Staff view student scheduling preferences HTTP boundary", () => {
  const studentId = "111111111111111111111111";

  it.each(["advisor", "coordinator"])(
    "allows active %s to view student scheduling preferences",
    async (role) => {
      const { baseUrl, service } = await setup(role);
      const res = await fetch(`${baseUrl}/advising/students/${studentId}/preferences`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(view);
      expect(service.getForStudent).toHaveBeenCalledWith(
        expect.objectContaining({ role }),
        studentId,
      );
    },
  );

  it.each(["normal-student", "advising-student", "administrator"])(
    "forbids %s from viewing student scheduling preferences",
    async (role) => {
      const { baseUrl, service } = await setup(role);
      const res = await fetch(`${baseUrl}/advising/students/${studentId}/preferences`);
      expect(res.status).toBe(403);
      expect(service.getForStudent).not.toHaveBeenCalled();
    },
  );

  it("returns 400 for invalid student identifier parameter", async () => {
    const { baseUrl, service } = await setup("advisor");
    const res = await fetch(`${baseUrl}/advising/students/invalid-id/preferences`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ message: "Invalid student identifier." });
    expect(service.getForStudent).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    const { baseUrl, service } = await setup(null);
    const res = await fetch(`${baseUrl}/advising/students/${studentId}/preferences`);
    expect(res.status).toBe(401);
    expect(service.getForStudent).not.toHaveBeenCalled();
  });

  it.each([403, 404] as const)("propagates service error %s cleanly", async (status) => {
    const { baseUrl, service } = await setup("advisor");
    service.getForStudent.mockRejectedValueOnce(
      new SchedulingPreferencesError(status, "Student not found."),
    );
    const res = await fetch(`${baseUrl}/advising/students/${studentId}/preferences`);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ message: "Student not found." });
  });
});
