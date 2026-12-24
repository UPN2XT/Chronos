import { afterEach, describe, expect, it, vi } from "vitest";
import { request, type Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import { roles } from "./policy.js";
import { AdvisorServiceError, type CurrentAccount } from "./service.js";

let server: Server | undefined;

function requestJson(port: number, path: string, body: unknown) {
  return new Promise<{ status: number; json: () => Promise<unknown> }>((resolve, reject) => {
    const outgoing = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
      },
      (incoming) => {
        let responseBody = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk: string) => {
          responseBody += chunk;
        });
        incoming.on("end", () => {
          resolve({
            status: incoming.statusCode ?? 0,
            json: async () => JSON.parse(responseBody) as unknown,
          });
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end(JSON.stringify(body));
  });
}

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

describe("profile authorization boundary", () => {
  it.each(roles)("serves only the current %s, even when another ID is supplied", async (role) => {
    const user = {
      id: "self",
      name: "My Name",
      email: `self@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
      role,
      active: true,
    };

    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;

    const getOwnProfile = vi.fn(async (current: CurrentAccount) => ({
      id: current.id,
      fullName: current.name,
      email: current.email,
      role: current.role,
      student: null,
    }));

    server = createApp(auth, { profiles: { getOwnProfile, getAllStudents: vi.fn() } }).listen(
      0,
      "127.0.0.1",
    );

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/accounts/profile?userId=other`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: "self", role });
    expect(getOwnProfile).toHaveBeenCalledWith(user);

    expect(
      (await fetch(`http://127.0.0.1:${address.port}/api/accounts/profile/other`)).status,
    ).toBe(404);
  });

  it.each([null, { user: { email: "staff@chronos.example", role: "advisor", active: false } }])(
    "blocks missing or inactive sessions",
    async (session) => {
      const auth = { api: { getSession: async () => session } } as unknown as Auth;
      const getOwnProfile = vi.fn();

      server = createApp(auth, { profiles: { getOwnProfile, getAllStudents: vi.fn() } }).listen(
        0,
        "127.0.0.1",
      );

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      expect((await fetch(`http://127.0.0.1:${address.port}/api/accounts/profile`)).status).toBe(
        401,
      );

      expect(getOwnProfile).not.toHaveBeenCalled();
    },
  );

  describe("student roster authorization", () => {
    it.each(["administrator", "coordinator"] as const)(
      "allows %s to access the student roster",
      async (role) => {
        const user = {
          id: "staff-1",
          name: "Staff Member",
          email: `${role}@chronos.example`,
          role,
          active: true,
        };

        const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
        const getAllStudents = vi.fn(async () => []);

        server = createApp(auth, {
          profiles: { getOwnProfile: vi.fn(), getAllStudents },
        }).listen(0, "127.0.0.1");

        await new Promise<void>((resolve) => server!.once("listening", resolve));
        const address = server.address() as { port: number };

        const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/students`);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual([]);
        expect(getAllStudents).toHaveBeenCalled();
      },
    );

    it.each(["normal-student", "advising-student"] as const)(
      "forbids %s from accessing the student roster",
      async (role) => {
        const user = {
          id: "user-1",
          name: "Non Admin User",
          email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
          role,
          active: true,
        };

        const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
        const getAllStudents = vi.fn();

        server = createApp(auth, {
          profiles: { getOwnProfile: vi.fn(), getAllStudents },
        }).listen(0, "127.0.0.1");

        await new Promise<void>((resolve) => server!.once("listening", resolve));
        const address = server.address() as { port: number };

        const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/students`);

        expect(response.status).toBe(403);
        expect(getAllStudents).not.toHaveBeenCalled();
      },
    );

    it("limits advisor roster results to advising students even when a different type is requested", async () => {
      const user = {
        id: "advisor",
        name: "Advisor",
        email: "advisor@chronos.example",
        role: "advisor",
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn(async () => [
        { id: "one", studentType: "advising-student" as const },
        { id: "two", studentType: "normal-student" as const },
      ]);
      server = createApp(auth, { profiles: { getAllStudents: getAllStudents as never } }).listen(
        0,
        "127.0.0.1",
      );
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?studentType=normal-student`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([{ id: "one", studentType: "advising-student" }]);
      expect(getAllStudents).toHaveBeenCalledWith({ studentType: "advising-student" });
    });

    it("rejects unauthenticated requests to the student roster", async () => {
      const auth = { api: { getSession: async () => null } } as unknown as Auth;
      const getAllStudents = vi.fn();

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/students`);

      expect(response.status).toBe(401);
      expect(getAllStudents).not.toHaveBeenCalled();
    });

    it("passes search query parameter to getAllStudents", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn(async () => []);

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?search=64-11111`,
      );

      expect(response.status).toBe(200);
      expect(getAllStudents).toHaveBeenCalledWith({ search: "64-11111" });
    });

    it("passes q query parameter to getAllStudents as search filter", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "administrator@chronos.example",
        role: "administrator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn(async () => []);

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?q=student@student.chronos.example`,
      );

      expect(response.status).toBe(200);
      expect(getAllStudents).toHaveBeenCalledWith({
        search: "student@student.chronos.example",
      });
    });

    it("rejects search queries that exceed maximum allowed length", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn();

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const longQuery = "a".repeat(101);

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?search=${longQuery}`,
      );

      expect(response.status).toBe(400);
      expect(getAllStudents).not.toHaveBeenCalled();
    });

    it("passes all filter parameters to getAllStudents", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn(async () => []);

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const queryParams = new URLSearchParams({
        studentType: "advising-student",
        assignedAdvisor: "Dr. Ayman",
        major: "DMET",
        currentSemester: "6",
        academicStanding: "probation",
        workflowStatus: "ready-for-student-review",
        blockingStep: "Advisor Review",
        accountStatus: "active",
      });

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?${queryParams.toString()}`,
      );

      expect(response.status).toBe(200);

      expect(getAllStudents).toHaveBeenCalledWith({
        studentType: "advising-student",
        assignedAdvisor: "Dr. Ayman",
        major: "DMET",
        currentSemester: 6,
        academicStanding: "probation",
        workflowStatus: "ready-for-student-review",
        blockingStep: "Advisor Review",
        accountStatus: "active",
      });
    });

    it("rejects invalid filter query parameters", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAllStudents = vi.fn();

      server = createApp(auth, {
        profiles: { getOwnProfile: vi.fn(), getAllStudents },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const invalidStudentType = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?studentType=invalid-type`,
      );

      expect(invalidStudentType.status).toBe(400);

      const invalidAccountStatus = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?accountStatus=suspended`,
      );

      expect(invalidAccountStatus.status).toBe(400);

      const invalidSemester = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students?currentSemester=-1`,
      );

      expect(invalidSemester.status).toBe(400);
      expect(getAllStudents).not.toHaveBeenCalled();
    });
  });

  describe("student details endpoint authorization and retrieval", () => {
    const mockStudent = {
      id: "student-123",
      fullName: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      studentType: "advising-student" as const,
      studentId: "64-15201",
      accountStatus: "active" as const,
      faculty: "MET",
      major: "CS",
      currentSemester: 6,
      academicStanding: "probation" as const,
      gpa: 1.94,
      creditHourAllowance: {
        standardHours: 30,
        allowedHours: 23,
        reductionPercent: 25 as const,
      },
      bachelorProjectEligibility: null,
      studyGroup: "CS-G12",
      enrollmentStatus: "active" as const,
      assignedAdvisor: {
        id: "advisor-1",
        fullName: "Dr. Ayman Mostafa",
        email: "ayman.mostafa@chronos.example",
      },
      advisingReasons: ["Academic Probation (GPA 1.94)"],
      schedule: {
        status: "ready-for-student-review" as const,
        blockingStep: null,
        updatedAt: "2026-09-30T10:00:00.000Z",
      },
    };

    it("lets any advisor open advising details but rejects a normal student's details", async () => {
      const user = {
        id: "advisor",
        name: "Advisor",
        email: "advisor@chronos.example",
        role: "advisor",
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getStudentDetails = vi.fn(async (id: string) =>
        id === "normal" ? { ...mockStudent, studentType: "normal-student" as const } : mockStudent,
      );
      server = createApp(auth, { profiles: { getStudentDetails } }).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };
      expect(
        (await fetch(`http://127.0.0.1:${address.port}/api/accounts/students/advising`)).status,
      ).toBe(200);
      expect(
        (await fetch(`http://127.0.0.1:${address.port}/api/accounts/students/normal`)).status,
      ).toBe(403);
    });

    it.each(["administrator", "coordinator"] as const)(
      "allows %s to access student details",
      async (role) => {
        const user = {
          id: "staff-1",
          name: "Staff Member",
          email: `${role}@chronos.example`,
          role,
          active: true,
        };

        const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
        const getStudentDetails = vi.fn(async () => mockStudent);

        server = createApp(auth, {
          profiles: {
            getOwnProfile: vi.fn(),
            getAllStudents: vi.fn(),
            getStudentDetails,
          },
        }).listen(0, "127.0.0.1");

        await new Promise<void>((resolve) => server!.once("listening", resolve));
        const address = server.address() as { port: number };

        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/accounts/students/student-123`,
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(mockStudent);
        expect(getStudentDetails).toHaveBeenCalledWith("student-123");
      },
    );

    it("returns 404 when student details are not found", async () => {
      const user = {
        id: "staff-1",
        name: "Staff Member",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getStudentDetails = vi.fn(async () => null);

      server = createApp(auth, {
        profiles: {
          getOwnProfile: vi.fn(),
          getAllStudents: vi.fn(),
          getStudentDetails,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students/unknown-id`,
      );

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ message: "Student not found" });
    });

    it.each(["normal-student", "advising-student"] as const)(
      "forbids %s from accessing student details",
      async (role) => {
        const user = {
          id: "user-1",
          name: "Non Admin User",
          email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
          role,
          active: true,
        };

        const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
        const getStudentDetails = vi.fn();

        server = createApp(auth, {
          profiles: {
            getOwnProfile: vi.fn(),
            getAllStudents: vi.fn(),
            getStudentDetails,
          },
        }).listen(0, "127.0.0.1");

        await new Promise<void>((resolve) => server!.once("listening", resolve));
        const address = server.address() as { port: number };

        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/accounts/students/student-123`,
        );

        expect(response.status).toBe(403);
        expect(getStudentDetails).not.toHaveBeenCalled();
      },
    );

    it("rejects unauthenticated requests to student details with 401", async () => {
      const auth = { api: { getSession: async () => null } } as unknown as Auth;
      const getStudentDetails = vi.fn();

      server = createApp(auth, {
        profiles: {
          getOwnProfile: vi.fn(),
          getAllStudents: vi.fn(),
          getStudentDetails,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/students/student-123`,
      );

      expect(response.status).toBe(401);
      expect(getStudentDetails).not.toHaveBeenCalled();
    });
  });

  describe("advisor management", () => {
    it("maps expected advisor lookup errors to client status and unexpected failures to 500", async () => {
      const user = {
        id: "coordinator-1",
        name: "Coordinator",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getAdvisorCandidate = vi
        .fn()
        .mockRejectedValueOnce(
          new AdvisorServiceError("No account with entered university email", 404),
        )
        .mockRejectedValueOnce(new Error("database unavailable"));
      server = createApp(auth, { profiles: { getAdvisorCandidate } }).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };
      const url = `http://127.0.0.1:${address.port}/api/accounts/advisors/lookup?email=missing@chronos.example`;

      expect((await fetch(url)).status).toBe(404);
      expect((await fetch(url)).status).toBe(500);
    });

    it("allows a coordinator to look up an advisor candidate by university email", async () => {
      const user = {
        id: "coordinator-1",
        name: "Dr. Karim Mostafa",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = {
        api: { getSession: async () => ({ user }) },
      } as unknown as Auth;

      const getAdvisorCandidate = vi.fn(async () => ({
        fullName: "Salma Adel",
      }));

      server = createApp(auth, {
        profiles: {
          getAdvisorCandidate,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/advisors/lookup?email=salma@chronos.example`,
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        fullName: "Salma Adel",
      });

      expect(getAdvisorCandidate).toHaveBeenCalledWith("salma@chronos.example");
    });

    it("allows a coordinator to add an advisor by university email", async () => {
      const user = {
        id: "coordinator-1",
        name: "Dr. Karim Mostafa",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = {
        api: { getSession: async () => ({ user }) },
      } as unknown as Auth;

      const addAdvisor = vi.fn(async (_auth: Auth, _email: string) => ({
        id: "advisor-1",
        fullName: "Salma Adel",
        email: "salma@chronos.example",
      }));

      server = createApp(auth, {
        profiles: {
          addAdvisor: addAdvisor as never,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/advisors`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "salma@chronos.example",
        }),
      });

      expect(response.status).toBe(201);

      expect(await response.json()).toEqual({
        id: "advisor-1",
        fullName: "Salma Adel",
        email: "salma@chronos.example",
      });

      expect(addAdvisor).toHaveBeenCalledWith(auth, "salma@chronos.example");
    });

    it("allows a coordinator to remove an advisor by university email", async () => {
      const user = {
        id: "coordinator-1",
        name: "Dr. Karim Mostafa",
        email: "coordinator@chronos.example",
        role: "coordinator" as const,
        active: true,
      };

      const auth = {
        api: { getSession: async () => ({ user }) },
      } as unknown as Auth;

      const removeAdvisor = vi.fn(async (_auth: Auth, _email: string) => ({
        id: "advisor-1",
        fullName: "Salma Adel",
        email: "salma@chronos.example",
      }));

      server = createApp(auth, {
        profiles: {
          removeAdvisor: removeAdvisor as never,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/advisors`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "salma@chronos.example",
        }),
      });

      expect(response.status).toBe(200);

      expect(await response.json()).toEqual({
        id: "advisor-1",
        fullName: "Salma Adel",
        email: "salma@chronos.example",
      });

      expect(removeAdvisor).toHaveBeenCalledWith(auth, "salma@chronos.example");
    });
  });

  it.each(["normal-student", "advising-student", "advisor", "administrator"] as const)(
    "forbids %s from adding an advisor",
    async (role) => {
      const user = {
        id: "user-1",
        name: "Non Coordinator",
        email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
        role,
        active: true,
      };

      const auth = {
        api: { getSession: async () => ({ user }) },
      } as unknown as Auth;

      const addAdvisor = vi.fn();

      server = createApp(auth, {
        profiles: {
          addAdvisor,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/advisors`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "salma@chronos.example",
        }),
      });

      expect(response.status).toBe(403);
      expect(addAdvisor).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated requests to add an advisor", async () => {
    const auth = {
      api: { getSession: async () => null },
    } as unknown as Auth;

    const addAdvisor = vi.fn();

    server = createApp(auth, {
      profiles: {
        addAdvisor,
      },
    }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/advisors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: "salma@chronos.example",
      }),
    });

    expect(response.status).toBe(401);
    expect(addAdvisor).not.toHaveBeenCalled();
  });

  it("rejects an invalid advisor email", async () => {
    const user = {
      id: "coordinator-1",
      name: "Dr. Karim Mostafa",
      email: "coordinator@chronos.example",
      role: "coordinator" as const,
      active: true,
    };

    const auth = {
      api: { getSession: async () => ({ user }) },
    } as unknown as Auth;

    const addAdvisor = vi.fn();

    server = createApp(auth, {
      profiles: {
        addAdvisor,
      },
    }).listen(0, "127.0.0.1");

    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/accounts/advisors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: "not-an-email",
      }),
    });

    expect(response.status).toBe(400);
    expect(addAdvisor).not.toHaveBeenCalled();
  });

  describe("Account activation and deactivation", () => {
    it("allows administrators to activate or deactivate a user account", async () => {
      const user = {
        id: "staff-1",
        name: "Admin User",
        email: "administrator@chronos.example",
        role: "administrator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;

      const setAccountStatus = vi.fn(async () => ({
        id: "student-123",
        fullName: "Mariam El-Sayed",
        email: "mariam.elsayed@student.chronos.example",
        role: "advising-student" as const,
        accountStatus: "inactive" as const,
      }));

      server = createApp(auth, {
        profiles: {
          getOwnProfile: vi.fn(),
          getAllStudents: vi.fn(),
          getStudentDetails: vi.fn(),
          setAccountStatus,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/accounts/users/student-123/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ active: false }),
        },
      );

      expect(response.status).toBe(200);

      expect(await response.json()).toEqual({
        id: "student-123",
        fullName: "Mariam El-Sayed",
        email: "mariam.elsayed@student.chronos.example",
        role: "advising-student",
        accountStatus: "inactive",
      });

      expect(setAccountStatus).toHaveBeenCalledWith("student-123", {
        active: false,
      });
    });

    it.each(["coordinator", "advisor", "normal-student", "advising-student"] as const)(
      "forbids %s from changing account status",
      async (role) => {
        const user = {
          id: "user-1",
          name: "Non Admin User",
          email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
          role,
          active: true,
        };

        const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
        const setAccountStatus = vi.fn();

        server = createApp(auth, {
          profiles: {
            getOwnProfile: vi.fn(),
            getAllStudents: vi.fn(),
            setAccountStatus,
          },
        }).listen(0, "127.0.0.1");

        await new Promise<void>((resolve) => server!.once("listening", resolve));
        const address = server.address() as { port: number };

        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/accounts/users/student-123/status`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ active: false }),
          },
        );

        expect(response.status).toBe(403);
        expect(setAccountStatus).not.toHaveBeenCalled();
      },
    );

    it("rejects invalid status bodies and returns 404 for unknown users", async () => {
      const user = {
        id: "staff-1",
        name: "Admin User",
        email: "administrator@chronos.example",
        role: "administrator" as const,
        active: true,
      };

      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const setAccountStatus = vi.fn(async () => null);

      server = createApp(auth, {
        profiles: {
          getOwnProfile: vi.fn(),
          getAllStudents: vi.fn(),
          setAccountStatus,
        },
      }).listen(0, "127.0.0.1");

      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const invalid = await requestJson(address.port, "/api/accounts/users/student-123/status", {
        active: "no",
      });

      expect(invalid.status).toBe(400);
      expect(setAccountStatus).not.toHaveBeenCalled();

      const missing = await requestJson(address.port, "/api/accounts/users/unknown/status", {
        active: true,
      });

      expect(missing.status).toBe(404);
      expect(setAccountStatus).toHaveBeenCalledWith("unknown", {
        active: true,
      });
    });
  });
});
