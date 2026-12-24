import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import type { getStudentDetails as GetStudentDetails } from "../accounts/service.js";

type StudentDetails = NonNullable<Awaited<ReturnType<typeof GetStudentDetails>>>;

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe("Advising student details", () => {
  const mockStudent = {
    id: "student-1",
    fullName: "Mariam El-Sayed",
    email: "mariam.elsayed@student.chronos.example",
    studentId: "64-12345",
    studentType: "advising-student" as const,
    major: "CS",
    currentSemester: 6,
    academicStanding: "probation" as const,
    gpa: 1.8,
    advisingReasons: ["Low GPA"],
    assignedAdvisor: {
      id: "advisor-2",
      fullName: "Dr. Salma Adel",
      email: "salma.adel@chronos.example",
    },
  } as unknown as StudentDetails;

  function mockAuth(role: string) {
    const user = {
      id: "advisor-1",
      name: "Dr. Ayman Mostafa",
      email: role.endsWith("student") ? "user@student.chronos.example" : "user@chronos.example",
      role,
      active: true,
    };

    return {
      api: {
        getSession: async () => ({ user }),
      },
    } as unknown as Auth;
  }

  async function startServer(auth: Auth, getStudentDetails: typeof GetStudentDetails) {
    server = createApp(auth, {
      advising: {
        getStudentDetails,
      },
    }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));

    const address = server.address() as { port: number };
    return `http://127.0.0.1:${address.port}`;
  }

  it("allows any Advisor to open an advising student's details", async () => {
    const getStudentDetails = vi.fn(async () => mockStudent);

    const baseUrl = await startServer(mockAuth("advisor"), getStudentDetails);

    const response = await fetch(`${baseUrl}/api/advising/students/student-1`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(mockStudent);
    expect(getStudentDetails).toHaveBeenCalledWith("student-1");
  });

  it.each(["administrator", "coordinator", "normal-student", "advising-student"])(
    "forbids %s from opening advising student details",
    async (role) => {
      const getStudentDetails = vi.fn(async () => mockStudent);

      const baseUrl = await startServer(mockAuth(role), getStudentDetails);

      const response = await fetch(`${baseUrl}/api/advising/students/student-1`);

      expect(response.status).toBe(403);
      expect(getStudentDetails).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated requests", async () => {
    const auth = {
      api: {
        getSession: async () => null,
      },
    } as unknown as Auth;

    const getStudentDetails = vi.fn(async () => mockStudent);

    const baseUrl = await startServer(auth, getStudentDetails);

    const response = await fetch(`${baseUrl}/api/advising/students/student-1`);

    expect(response.status).toBe(401);
    expect(getStudentDetails).not.toHaveBeenCalled();
  });

  it("does not allow Advisors to view normal students", async () => {
    const normalStudent: StudentDetails = {
      ...mockStudent,
      studentType: "normal-student",
    };

    const getStudentDetails = vi.fn(async () => normalStudent);

    const baseUrl = await startServer(mockAuth("advisor"), getStudentDetails);

    const response = await fetch(`${baseUrl}/api/advising/students/student-1`);

    expect(response.status).toBe(404);
    expect(getStudentDetails).toHaveBeenCalledWith("student-1");
  });

  it("returns 404 when the student does not exist", async () => {
    const getStudentDetails = vi.fn(async () => null);

    const baseUrl = await startServer(mockAuth("advisor"), getStudentDetails);

    const response = await fetch(`${baseUrl}/api/advising/students/nonexistent`);

    expect(response.status).toBe(404);
    expect(getStudentDetails).toHaveBeenCalledWith("nonexistent");
  });

  it("allows Advisors to access students assigned to other Advisors", async () => {
    const getStudentDetails = vi.fn(async () => mockStudent);

    const baseUrl = await startServer(mockAuth("advisor"), getStudentDetails);

    const response = await fetch(`${baseUrl}/api/advising/students/student-1`);

    expect(response.status).toBe(200);

    const student = await response.json();

    expect(student.assignedAdvisor.id).toBe("advisor-2");
    expect(student.id).toBe("student-1");
  });
});
