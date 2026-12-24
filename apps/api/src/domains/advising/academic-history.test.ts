import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import type { AcademicHistory } from "./contract.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

const history: AcademicHistory = {
  student: {
    id: "student-1",
    fullName: "Mariam El-Sayed",
    studentId: "64-12345",
    advisor: { id: "advisor-1", fullName: "Dr. Salma Adel", email: "salma.adel@chronos.example" },
    major: "CS",
    gpa: 3.4,
    completedHours: 7,
    currentSemester: 5,
  },
  completedCourses: [{ code: "CSEN 301", name: "Algorithms", creditHours: 4, grade: "A" }],
  currentCourses: [{ code: "CSEN 501", name: "Advanced Algorithms", creditHours: 3 }],
  remainingCourses: [
    {
      code: "CSEN 502",
      name: "Software Engineering",
      creditHours: 3,
      prerequisites: ["CSEN 301"],
      offeringSeasons: ["spring"],
    },
  ],
};

function authFor(role: string, id = "actor-1") {
  return {
    api: {
      getSession: async () => ({
        user: {
          id,
          name: "Test User",
          email: role.endsWith("student") ? "test@student.chronos.example" : "test@chronos.example",
          role,
          active: true,
        },
      }),
    },
  } as unknown as Auth;
}

async function start(auth: Auth, getAcademicHistory = vi.fn(async () => history)) {
  server = createApp(auth, { advising: { getAcademicHistory } }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const address = server.address() as { port: number };
  return { baseUrl: `http://127.0.0.1:${address.port}`, getAcademicHistory };
}

describe("Academic history", () => {
  it.each(["advisor", "coordinator"])("allows a %s to view any advising student", async (role) => {
    const { baseUrl, getAcademicHistory } = await start(authFor(role));

    const response = await fetch(`${baseUrl}/api/advising/academic-history/student-1`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(history);
    expect(getAcademicHistory).toHaveBeenCalledWith("student-1");
  });

  it("allows an advising student to view only their own history", async () => {
    const { baseUrl, getAcademicHistory } = await start(authFor("advising-student", "student-1"));

    const response = await fetch(`${baseUrl}/api/advising/academic-history/student-1`);

    expect(response.status).toBe(200);
    expect(getAcademicHistory).toHaveBeenCalledWith("student-1");
  });

  it("forbids an advising student from viewing another student's history", async () => {
    const { baseUrl, getAcademicHistory } = await start(authFor("advising-student", "student-1"));

    const response = await fetch(`${baseUrl}/api/advising/academic-history/student-2`);

    expect(response.status).toBe(403);
    expect(getAcademicHistory).not.toHaveBeenCalled();
  });

  it.each(["normal-student", "administrator"])("forbids %s", async (role) => {
    const { baseUrl, getAcademicHistory } = await start(authFor(role));

    const response = await fetch(`${baseUrl}/api/advising/academic-history/student-1`);

    expect(response.status).toBe(403);
    expect(getAcademicHistory).not.toHaveBeenCalled();
  });
});
