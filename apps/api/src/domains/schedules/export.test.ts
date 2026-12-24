import express from "express";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import type { WeeklySchedule } from "./calendar-contract.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { schedulesRouter } from "./routes.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
function processed(role: "normal-student" | "advising-student"): WeeklySchedule {
  return {
    student: { id: "self", fullName: "Student", studentId: "64-10001", studentType: role },
    availability: "available",
    schedule: {
      id: "schedule",
      revision: 1,
      kind: role === "normal-student" ? "standard" : "advising",
      stage: "processed",
      workflow: {
        status: role === "normal-student" ? "schedule-assigned" : "processed",
        blockingStep: null,
        updatedAt: "2026-10-01T10:00:00.000Z",
      },
      groupNumber: "1",
      term: {
        id: "term",
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
      },
      sessions: [],
      daysOff: [0, 1, 2, 3, 4, 5, 6],
      blockingIssues: [],
      updatedAt: "2026-10-01T10:00:00.000Z",
    },
  };
}
async function start(role: string | null, result = processed("advising-student"), active = true) {
  const user = {
    id: "self",
    name: "Student",
    email: role?.endsWith("student") ? "student@student.chronos.example" : "staff@chronos.example",
    role,
    active,
  };
  const auth = { api: { getSession: async () => (role ? { user } : null) } } as unknown as Auth;
  const service = {
    getWeeklySchedule: vi.fn(async () => result),
    listStudents: vi.fn(async () => []),
  };
  server = express().use("/api", schedulesRouter(auth, service)).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    user,
    service,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/me/export`,
  };
}
describe("processed schedule export HTTP boundary", () => {
  it.each(["normal-student", "advising-student"] as const)(
    "exports only the authenticated %s's own schedule and prevents caching",
    async (role) => {
      const result = processed(role);
      const { url, service, user } = await start(role, result);
      const response = await fetch(url + "?studentId=other&academicTermId=old");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual(result);
      expect(service.getWeeklySchedule).toHaveBeenCalledWith(user, "self");
    },
  );
  it.each(["advisor", "coordinator", "administrator"])(
    "rejects %s before reading any student data",
    async (role) => {
      const { url, service } = await start(role);
      expect((await fetch(url)).status).toBe(403);
      expect(service.getWeeklySchedule).not.toHaveBeenCalled();
    },
  );
  it.each([null, "advising-student"])("requires an active authenticated session", async (role) => {
    const { url, service } = await start(role, processed("advising-student"), false);
    expect((await fetch(url)).status).toBe(401);
    expect(service.getWeeklySchedule).not.toHaveBeenCalled();
  });
  it.each(["review-ready", "draft"] as const)(
    "returns only an error for a %s schedule",
    async (stage) => {
      const result = processed("advising-student");
      result.schedule!.stage = stage;
      const { url } = await start("advising-student", result);
      const response = await fetch(url);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        message:
          "Your schedule must be validated and processed before you can download or print it.",
      });
    },
  );
  it.each(["no-schedule", "not-released", "no-current-term"] as const)(
    "blocks %s with no schedule payload",
    async (availability) => {
      const result = { ...processed("advising-student"), availability, schedule: null };
      const { url } = await start("advising-student", result);
      const response = await fetch(url);
      expect(response.status).toBe(409);
      expect(await response.json()).not.toHaveProperty("schedule");
    },
  );
});
