import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import { validateMandatoryCourseRemovalEligibility } from "./service.js";
import {
  addBachelorProjectToAdvisingSchedule,
  BachelorProjectError,
} from "../schedules/bachelor-project.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

function mockAuth(role: string) {
  return {
    api: {
      getSession: async () => ({
        user: {
          id: "staff-1",
          name: "Staff",
          email: "staff@chronos.example",
          role,
          active: true,
        },
      }),
    },
  } as unknown as Auth;
}

async function startServer(
  role: string,
  advising: Record<string, unknown> = {},
  scheduleHelpers: Record<string, unknown> = {},
) {
  server = createApp(mockAuth(role), {
    advising,
    scheduleHelpers,
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  const address = server.address() as { port: number };

  return `http://127.0.0.1:${address.port}`;
}

describe("Mandatory-course removal eligibility", () => {
  it("allows first makeup", () => {
    expect(validateMandatoryCourseRemovalEligibility("first-makeup", 3, 100, false)).toBe(true);
  });

  it("allows second makeup with one failed course", () => {
    expect(validateMandatoryCourseRemovalEligibility("second-makeup", 1, 100, false)).toBe(true);
  });

  it("allows second makeup with two failed courses", () => {
    expect(validateMandatoryCourseRemovalEligibility("second-makeup", 2, 100, false)).toBe(true);
  });

  it("rejects second makeup with more than two failed courses", () => {
    expect(validateMandatoryCourseRemovalEligibility("second-makeup", 3, 100, false)).toBe(false);
  });

  it("rejects second makeup with zero failed courses", () => {
    expect(validateMandatoryCourseRemovalEligibility("second-makeup", 0, 100, false)).toBe(false);
  });

  it("allows deferral above 157 completed credit hours", () => {
    expect(validateMandatoryCourseRemovalEligibility("credit-hours-deferral", 0, 158, false)).toBe(
      true,
    );
  });

  it("rejects deferral at exactly 157 completed credit hours", () => {
    expect(validateMandatoryCourseRemovalEligibility("credit-hours-deferral", 0, 157, false)).toBe(
      false,
    );
  });

  it("rejects unverified restricted-course pairs", () => {
    expect(validateMandatoryCourseRemovalEligibility("restricted-course-pair", 0, 100, false)).toBe(
      false,
    );
  });
});

describe("Mandatory-course removal request API", () => {
  it("allows an advisor to submit a request", async () => {
    const submitMandatoryCourseRemovalRequest = vi.fn(async () => ({
      id: "request-1",
      studentUserId: "student-1",
      courseCode: "CSEN 301",
      reason: "first-makeup",
      status: "pending",
    }));

    const getStudentDetails = vi.fn(async () => ({
      id: "student-1",
      studentType: "advising-student" as const,
    }));

    const isAdvisorAssignedToAdvisingStudent = vi.fn(async () => true);

    const baseUrl = await startServer("advisor", {
      getStudentDetails,
      isAdvisorAssignedToAdvisingStudent,
      submitMandatoryCourseRemovalRequest,
    });

    const response = await fetch(
      `${baseUrl}/api/advising/students/student-1/mandatory-course-removal-requests`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          courseCode: "CSEN 301",
          reason: "first-makeup",
        }),
      },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      courseCode: "CSEN 301",
      status: "pending",
    });

    expect(submitMandatoryCourseRemovalRequest).toHaveBeenCalledWith(
      "student-1",
      "CSEN 301",
      "first-makeup",
      "staff-1",
    );
  });

  it("rejects a coordinator submitting an advisor-only request", async () => {
    const submitMandatoryCourseRemovalRequest = vi.fn();

    const baseUrl = await startServer("coordinator", {
      submitMandatoryCourseRemovalRequest,
    });

    const response = await fetch(
      `${baseUrl}/api/advising/students/student-1/mandatory-course-removal-requests`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          courseCode: "CSEN 301",
          reason: "first-makeup",
        }),
      },
    );

    expect(response.status).toBe(403);
    expect(submitMandatoryCourseRemovalRequest).not.toHaveBeenCalled();
  });
});

describe("Pending mandatory-course removal requests", () => {
  it("allows a coordinator to view pending requests", async () => {
    const getPendingMandatoryCourseRemovalRequests = vi.fn(async () => [
      {
        id: "request-1",
        studentUserId: "student-1",
        courseCode: "CSEN 301",
        reason: "first-makeup",
        status: "pending",
      },
    ]);

    const baseUrl = await startServer("coordinator", {
      getPendingMandatoryCourseRemovalRequests,
    });

    const response = await fetch(
      `${baseUrl}/api/advising/mandatory-course-removal-requests/pending`,
    );

    expect(response.status).toBe(200);

    const requests = await response.json();

    expect(requests).toHaveLength(1);
    expect(requests[0].status).toBe("pending");
    expect(getPendingMandatoryCourseRemovalRequests).toHaveBeenCalledOnce();
  });

  it("forbids advisors from viewing coordinator-only requests", async () => {
    const getPendingMandatoryCourseRemovalRequests = vi.fn();

    const baseUrl = await startServer("advisor", {
      getPendingMandatoryCourseRemovalRequests,
    });

    const response = await fetch(
      `${baseUrl}/api/advising/mandatory-course-removal-requests/pending`,
    );

    expect(response.status).toBe(403);
    expect(getPendingMandatoryCourseRemovalRequests).not.toHaveBeenCalled();
  });
});

describe("Bachelor-project validation", () => {
  const studentId = "student-1";

  it.each(["normal-student", "advising-student", "administrator"])(
    "rejects unauthorized role %s",
    async (role) => {
      await expect(
        addBachelorProjectToAdvisingSchedule({ id: "user-1", role }, studentId, "winter", 1),
      ).rejects.toMatchObject({
        name: "BachelorProjectError",
        status: 403,
      });
    },
  );

  it("rejects invalid academic term selection", async () => {
    await expect(
      addBachelorProjectToAdvisingSchedule(
        { id: "advisor-1", role: "advisor" },
        studentId,
        "summer" as "winter",
        1,
      ),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it.each([0, -1, 1.5, NaN])("rejects invalid schedule revision %s", async (revision) => {
    await expect(
      addBachelorProjectToAdvisingSchedule(
        { id: "advisor-1", role: "advisor" },
        studentId,
        "winter",
        revision,
      ),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it("uses the expected error type", () => {
    const error = new BachelorProjectError("Invalid schedule", 409);

    expect(error.name).toBe("BachelorProjectError");
    expect(error.status).toBe(409);
  });
});

describe("Mandatory-course addition API", () => {
  const studentId = "c31000000000000000000001";

  it.each(["advisor", "coordinator"])("allows %s to add a mandatory course", async (role) => {
    const addMandatoryAdvisingDraftCourse = vi.fn(async () => ({
      studentId,
      revision: 2,
      courses: [{ courseCode: "CSEN 301" }],
    }));

    const baseUrl = await startServer(role, {}, { addMandatoryAdvisingDraftCourse });

    const response = await fetch(
      `${baseUrl}/api/schedules/students/${studentId}/mandatory-draft-courses`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          courseCode: "CSEN 301",
          expectedRevision: 1,
        }),
      },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      studentId,
      revision: 2,
    });

    expect(addMandatoryAdvisingDraftCourse).toHaveBeenCalledOnce();
    expect(addMandatoryAdvisingDraftCourse).toHaveBeenCalledWith(
      expect.objectContaining({ role }),
      studentId,
      "CSEN 301",
      1,
    );
  });

  it("rejects unauthorized roles", async () => {
    const addMandatoryAdvisingDraftCourse = vi.fn();

    const baseUrl = await startServer("normal-student", {}, { addMandatoryAdvisingDraftCourse });

    const response = await fetch(
      `${baseUrl}/api/schedules/students/${studentId}/mandatory-draft-courses`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          courseCode: "CSEN 301",
          expectedRevision: 1,
        }),
      },
    );

    expect(response.status).toBe(401);
    expect(addMandatoryAdvisingDraftCourse).not.toHaveBeenCalled();
  });
});
