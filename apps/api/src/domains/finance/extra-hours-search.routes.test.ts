import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "bbbbbbbbbbbbbbbbbbbbbbbb",
        name: "Coordinator",
        email: role.endsWith("student") ? "user@student.chronos.example" : "user@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(role: string | null, active = true) {
  const searchExtraHoursByStudentId = vi.fn(async () => [
    {
      id: "request-1",
      student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
      advisor: { id: "advisor-1", fullName: "Dr. Nour" },
      academicTermId: "term-1",
      status: "pending" as const,
      decision: "pending" as const,
      settlementOption: null,
      settlementStatus: null,
      responseNote: null,
      decidedAt: null,
      requestedHours: 3,
      courses: [],
      eligibility: {
        recorded: true as const,
        academicStanding: "good-academic-standing" as const,
        currentCreditHours: 28,
        standardAllowance: 30,
        graduatingWithinOneYear: false,
        allowedExtraHours: 3,
        requestedHours: 3,
        resultingTotalHours: 31,
        maximumTotalHours: 33,
        absoluteMaximumHours: 34,
        withinAbsoluteMaximum: true,
        eligible: true,
      },
      totalCost: 2400,
      submittedAt: "2026-11-06T08:00:00.000Z",
      requestHistory: {
        status: "pending" as const,
        decision: { result: "pending" as const, decidedAt: null, responseNote: null },
        events: [],
      },
    },
  ]);
  const createExtraCreditHoursRequest = vi.fn();
  server = createApp(authFor(role, active), {
    finance: { searchExtraHoursByStudentId, createExtraCreditHoursRequest },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, searchExtraHoursByStudentId, createExtraCreditHoursRequest };
}

describe("Extra-hours search route", () => {
  it("returns the searched student's requests for a Coordinator", async () => {
    const { port, searchExtraHoursByStudentId, createExtraCreditHoursRequest } =
      await start("coordinator");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=${encodeURIComponent("  64-12345  ")}`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([{ id: "request-1", status: "pending" }]);
    expect(searchExtraHoursByStudentId).toHaveBeenCalledWith("64-12345", {});
    expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { port, searchExtraHoursByStudentId } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=64-12345`,
      );
      expect(response.status).toBe(403);
      expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
    },
  );

  it("rejects an unauthenticated caller and an inactive Coordinator", async () => {
    const anonymous = await start(null);
    const unauthenticated = await fetch(
      `http://127.0.0.1:${anonymous.port}/api/finance/extra-hours?studentId=64-12345`,
    );
    expect(unauthenticated.status).toBe(401);
    expect(anonymous.searchExtraHoursByStudentId).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => anonymous && server!.close(() => resolve()));
    server = undefined;

    const inactive = await start("coordinator", false);
    const response = await fetch(
      `http://127.0.0.1:${inactive.port}/api/finance/extra-hours?studentId=64-12345`,
    );
    expect(response.status).toBe(401);
    expect(inactive.searchExtraHoursByStudentId).not.toHaveBeenCalled();
  });

  it("lists all requests when student ID is omitted or blank, and rejects malformed or repeated IDs", async () => {
    const { port, searchExtraHoursByStudentId } = await start("coordinator");
    for (const path of [
      "/api/finance/extra-hours",
      "/api/finance/extra-hours?studentId=",
      "/api/finance/extra-hours?studentId=%20%20",
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(response.status).toBe(200);
      expect(searchExtraHoursByStudentId).toHaveBeenCalledWith(undefined, {});
    }
    searchExtraHoursByStudentId.mockClear();
    for (const path of [
      "/api/finance/extra-hours?studentId=64-123",
      "/api/finance/extra-hours?studentId=64-12345&studentId=64-99999",
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(response.status).toBe(400);
    }
    expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
  });
});
