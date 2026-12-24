import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { buildMandatoryCourseCandidates } from "./service.js";
import type { getMandatoryCourseCandidates as GetMandatoryCourseCandidates } from "./service.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe("Mandatory-course candidates", () => {
  it("marks failed and unattended courses as mandatory candidates", () => {
    const result = buildMandatoryCourseCandidates(
      "student-1",
      [
        {
          courseCode: "csen 301",
          courseName: "Data Structures and Algorithms",
          status: "failed",
          grade: "F",
          academicTermLabel: "Spring 2026",
        },
        {
          courseCode: "MATH 301",
          courseName: "Mathematics III",
          status: "unattended",
          grade: "Abs",
          academicTermLabel: "Winter 2026",
        },
      ],
      [],
      [
        {
          code: "CSEN 301",
          name: "Data Structures and Algorithms",
          creditHours: 6,
          courseType: "core",
        },
        { code: "MATH 301", name: "Mathematics III", creditHours: 8, courseType: "core" },
      ],
    );

    expect(result).toEqual({
      studentId: "student-1",
      candidates: [
        {
          courseCode: "CSEN 301",
          courseName: "Data Structures and Algorithms",
          creditHours: 6,
          courseType: "core",
          sourceStatuses: ["failed"],
          latestAcademicTermLabel: "Spring 2026",
          latestGrade: "F",
          mandatory: true,
        },
        {
          courseCode: "MATH 301",
          courseName: "Mathematics III",
          creditHours: 8,
          courseType: "core",
          sourceStatuses: ["unattended"],
          latestAcademicTermLabel: "Winter 2026",
          latestGrade: "Abs",
          mandatory: true,
        },
      ],
    });
  });

  it("excludes failed and unattended courses with approved removals", () => {
    const result = buildMandatoryCourseCandidates(
      "student-1",
      [
        { courseCode: "CSEN 301", status: "failed" },
        { courseCode: "MATH 301", status: "unattended" },
      ],
      [{ courseCode: "csen 301" }],
      [
        {
          code: "CSEN 301",
          name: "Data Structures and Algorithms",
          creditHours: 6,
          courseType: "core",
        },
      ],
    );

    expect(result.candidates).toEqual([
      {
        courseCode: "MATH 301",
        courseName: null,
        creditHours: null,
        courseType: null,
        sourceStatuses: ["unattended"],
        latestAcademicTermLabel: null,
        latestGrade: null,
        mandatory: true,
      },
    ]);
  });

  function mockAuth(role: string) {
    return {
      api: {
        getSession: async () => ({
          user: {
            id: "staff-1",
            name: "Staff",
            email: role.endsWith("student")
              ? "student@student.chronos.example"
              : "staff@chronos.example",
            role,
            active: true,
          },
        }),
      },
    } as unknown as Auth;
  }

  async function startServer(
    auth: Auth,
    getMandatoryCourseCandidates: typeof GetMandatoryCourseCandidates,
  ) {
    server = createApp(auth, {
      advising: {
        getMandatoryCourseCandidates,
      },
    }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };
    return `http://127.0.0.1:${address.port}`;
  }

  it.each(["advisor", "coordinator"] as const)(
    "allows %s to view an advising student's mandatory-course candidates",
    async (role) => {
      const getMandatoryCourseCandidates = vi.fn(async () => ({
        studentId: "student-1",
        candidates: [
          {
            courseCode: "CSEN 301",
            courseName: "Data Structures and Algorithms",
            creditHours: 6,
            courseType: "core" as const,
            sourceStatuses: ["failed" as const],
            latestAcademicTermLabel: "Spring 2026",
            latestGrade: "F",
            mandatory: true as const,
          },
        ],
      }));
      const baseUrl = await startServer(mockAuth(role), getMandatoryCourseCandidates);

      const response = await fetch(
        `${baseUrl}/api/advising/students/student-1/mandatory-course-candidates`,
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        studentId: "student-1",
        candidates: [
          {
            courseCode: "CSEN 301",
            courseName: "Data Structures and Algorithms",
            creditHours: 6,
            courseType: "core",
            sourceStatuses: ["failed"],
            latestAcademicTermLabel: "Spring 2026",
            latestGrade: "F",
            mandatory: true,
          },
        ],
      });
      expect(getMandatoryCourseCandidates).toHaveBeenCalledWith("student-1");
    },
  );

  it.each(["administrator", "normal-student", "advising-student"] as const)(
    "forbids %s from viewing mandatory-course candidates",
    async (role) => {
      const getMandatoryCourseCandidates = vi.fn(async () => null);
      const baseUrl = await startServer(mockAuth(role), getMandatoryCourseCandidates);

      const response = await fetch(
        `${baseUrl}/api/advising/students/student-1/mandatory-course-candidates`,
      );

      expect(response.status).toBe(403);
      expect(getMandatoryCourseCandidates).not.toHaveBeenCalled();
    },
  );
});
