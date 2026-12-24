import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

describe("Advising student list", () => {
  const mockStudents = [
    {
      id: "student-1",
      fullName: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      studentType: "advising-student" as const,
      studentId: "64-12345",
      major: "CS",
      currentSemester: 6,
      academicStanding: "probation" as const,
      assignedAdvisor: {
        id: "advisor-2",
        fullName: "Dr. Salma Adel",
        email: "salma.adel@chronos.example",
      },
      accountStatus: "active" as const,
      schedule: {
        status: "change-request-pending" as const,
        blockingStep: "Advisor Review",
        updatedAt: "2026-09-30T10:00:00.000Z",
      },
    },
  ];

  it("allows advisors to view all advising students", async () => {
    const user = {
      id: "advisor-1",
      name: "Dr. Ayman Mostafa",
      email: "ayman.mostafa@chronos.example",
      role: "advisor" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const getAdvisingStudents = vi.fn(async () => mockStudents);

    server = createApp(auth, { advising: { getAdvisingStudents } }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/advising/students`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(mockStudents);
    expect(getAdvisingStudents).toHaveBeenCalledOnce();
  });

  it.each(["administrator", "coordinator", "normal-student", "advising-student"] as const)(
    "forbids %s from viewing the advisor advising list",
    async (role) => {
      const user = {
        id: "user-1",
        name: "Non Advisor",
        email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
        role,
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAdvisingStudents = vi.fn();

      server = createApp(auth, { advising: { getAdvisingStudents } }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/advising/students`);

      expect(response.status).toBe(403);
      expect(getAdvisingStudents).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated requests", async () => {
    const auth = { api: { getSession: async () => null } } as unknown as Auth;
    const getAdvisingStudents = vi.fn();

    server = createApp(auth, { advising: { getAdvisingStudents } }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/advising/students`);

    expect(response.status).toBe(401);
    expect(getAdvisingStudents).not.toHaveBeenCalled();
  });
});
