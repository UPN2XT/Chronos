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
        id: "cccccccccccccccccccccccc",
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
      courses: [
        {
          courseCode: "CSEN 401",
          courseName: "Algorithms",
          creditHours: 3,
          classification: "new" as const,
          pricePerHour: 800,
          subtotal: 2400,
        },
      ],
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
  server = createApp(authFor(role, active), {
    finance: { searchExtraHoursByStudentId },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, searchExtraHoursByStudentId };
}

describe("View-all extra-hours route", () => {
  it("returns all requests for a Coordinator without a student ID", async () => {
    const { port, searchExtraHoursByStudentId } = await start("coordinator");
    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([
      {
        id: "request-1",
        student: { studentId: "64-12345" },
        advisor: { fullName: "Dr. Nour" },
        decision: "pending",
        eligibility: {
          recorded: true,
          currentCreditHours: 28,
          graduatingWithinOneYear: false,
          maximumTotalHours: 33,
          eligible: true,
        },
        submittedAt: "2026-11-06T08:00:00.000Z",
      },
    ]);
    expect(searchExtraHoursByStudentId).toHaveBeenCalledWith(undefined, {});
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "rejects %s for the all-request list",
    async (role) => {
      const { port, searchExtraHoursByStudentId } = await start(role);
      const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`);
      expect(response.status).toBe(403);
      expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
    },
  );

  it("rejects an unauthenticated caller", async () => {
    const { port, searchExtraHoursByStudentId } = await start(null);
    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`);
    expect(response.status).toBe(401);
    expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
  });
});
