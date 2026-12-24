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

describe("Advisor advising-student search endpoint", () => {
  const students = [
    {
      id: "student-1",
      fullName: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      studentType: "advising-student" as const,
      studentId: "64-12345",
      major: "CS",
      currentSemester: 6,
      academicStanding: "probation" as const,
      assignedAdvisor: null,
      accountStatus: "active" as const,
      schedule: { status: "draft" as const, blockingStep: null, updatedAt: null },
    },
  ];

  it("passes a search query through to the all-advising-student search", async () => {
    const user = {
      id: "advisor-1",
      name: "Dr. Advisor",
      email: "advisor@chronos.example",
      role: "advisor" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const searchAdvisingStudentRoster = vi.fn(async () => students);
    server = createApp(auth, { advising: { searchAdvisingStudentRoster } }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/advising/students?q=${encodeURIComponent("64-12345")}`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(students);
    expect(searchAdvisingStudentRoster).toHaveBeenCalledWith("64-12345");
  });

  it("rejects oversized search queries", async () => {
    const user = {
      id: "advisor-1",
      name: "Dr. Advisor",
      email: "advisor@chronos.example",
      role: "advisor" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const searchAdvisingStudentRoster = vi.fn();
    server = createApp(auth, { advising: { searchAdvisingStudentRoster } }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/advising/students?q=${"a".repeat(101)}`,
    );

    expect(response.status).toBe(400);
    expect(searchAdvisingStudentRoster).not.toHaveBeenCalled();
  });

  it("keeps the endpoint restricted to Advisors when search is requested", async () => {
    const user = {
      id: "coordinator-1",
      name: "Coordinator",
      email: "coordinator@chronos.example",
      role: "coordinator" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const searchAdvisingStudentRoster = vi.fn();
    server = createApp(auth, { advising: { searchAdvisingStudentRoster } }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/advising/students?q=Mariam`);

    expect(response.status).toBe(403);
    expect(searchAdvisingStudentRoster).not.toHaveBeenCalled();
  });
});
