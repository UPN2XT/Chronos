import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import {
  GraduationPlanValidationError,
  GraduationPlanNotFoundError,
  GraduationPlanForbiddenError,
} from "./service.js";
import type {
  GraduationPlanView,
  GraduationPlanContext,
  GraduationPlanListItem,
  ExitExamRequestView,
} from "./contract.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

const studentUserId = "631000000000000000000001";
const advisorUserId = "631000000000000000000002";

const mockPlanView: GraduationPlanView = {
  id: "plan123",
  studentUserId,
  advisorUserId,
  status: "draft",
  terms: [
    {
      termId: null,
      season: "winter",
      academicYear: "2026/2027",
      courses: [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          prerequisites: [],
          offeringSeasons: ["winter"],
        },
      ],
      totalCreditHours: 4,
      maxCreditHours: 24,
    },
  ],
  totalCreditHours: 4,
  exitExamCourseCode: null,
  exitExamCourse: null,
  responseNote: null,
  submittedAt: null,
  decidedAt: null,
  decidedBy: null,
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt: "2026-11-01T12:00:00.000Z",
};

const mockContext: GraduationPlanContext = {
  student: {
    id: studentUserId,
    fullName: "Advising Student",
    studentId: "64-12345",
    advisor: { id: advisorUserId, fullName: "Advisor User", email: "adv@chronos.example" },
    major: "CS",
    gpa: 2.5,
    completedHours: 100,
    currentSemester: 8,
    academicStanding: "good-academic-standing",
    standardCreditHours: 24,
    allowedCreditHours: 24,
    reductionPercent: 0,
  },
  remainingCourses: [
    {
      code: "CSEN 601",
      name: "Software Engineering",
      creditHours: 4,
      prerequisites: [],
      offeringSeasons: ["winter"],
    },
  ],
  completedCourses: [],
  currentCourses: [],
  approvedExitExam: null,
  failedRemainingCourses: [],
  exitExamEligibility: {
    eligible: false,
    blockedReason:
      "The student has no failed remaining courses that could be replaced by an exit exam.",
    unplaceableReasons: [],
  },
  exitExamRequest: null,
  approvedCreditHourLimit: null,
  existingPlan: null,
  availableTerms: [
    {
      id: "term1",
      name: "Winter 2026",
      academicYear: "2026/2027",
      season: "winter",
    },
  ],
};

const mockExitExamRequest: ExitExamRequestView = {
  id: "request-123",
  studentUserId,
  advisorUserId,
  courseCode: "CSEN 601",
  course: {
    code: "CSEN 601",
    name: "Software Engineering",
    creditHours: 4,
    prerequisites: [],
    offeringSeasons: ["winter"],
  },
  status: "pending",
  reason: "Course is not offered in the next Winter, Spring or Summer term.",
  responseNote: null,
  createdAt: "2026-11-08T09:00:00.000Z",
  decidedAt: null,
  decidedBy: null,
};

const mockDecidedPlanView: GraduationPlanView = {
  ...mockPlanView,
  status: "accepted",
  responseNote: "Accepted: the student can finish the remaining requirements within one year.",
  submittedAt: "2026-11-03T09:00:00.000Z",
  decidedAt: "2026-11-09T10:00:00.000Z",
  decidedBy: studentUserId,
};

const mockDecidedExitExamRequest: ExitExamRequestView = {
  ...mockExitExamRequest,
  status: "approved",
  responseNote: "Approved: the course will be covered by an exit exam.",
  decidedAt: "2026-11-09T10:00:00.000Z",
  decidedBy: "coordinator1",
};

async function setup(role: string | null = "advisor") {
  const domain = role?.endsWith("student") ? "student.chronos.example" : "chronos.example";
  const user = role
    ? {
        id: role === "advisor" ? advisorUserId : studentUserId,
        name: role === "advisor" ? "Advisor User" : "Advising Student",
        email: `${role}@${domain}`,
        role,
        active: true,
      }
    : null;

  const auth = { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;

  const service = {
    createPlan: vi.fn(async () => mockPlanView),
    updatePlan: vi.fn(async () => mockPlanView),
    submitPlan: vi.fn(async () => mockPlanView),
    deletePlan: vi.fn(async () => ({
      message: "Graduation plan deleted successfully.",
      id: "631000000000000000000099",
    })),
    getPlanContext: vi.fn(async () => mockContext),
    // Resolves to null when no plan is visible to the caller.
    getPlan: vi.fn(async (): Promise<GraduationPlanView | null> => mockPlanView),
    requestExitExam: vi.fn(async () => mockExitExamRequest),
    listExitExamRequests: vi.fn(async () => [mockExitExamRequest]),
    decideExitExam: vi.fn(async () => mockDecidedExitExamRequest),
    decidePlan: vi.fn(async () => mockDecidedPlanView),
    listPlans: vi.fn(async (): Promise<GraduationPlanListItem[]> => [
      {
        id: "plan123",
        studentUserId,
        student: { fullName: "Advising Student", studentId: "64-12345" },
        advisorUserId,
        advisorName: null,
        status: "submitted",
        totalCreditHours: 4,
        termCount: 1,
        exitExamCourseCode: null,
        responseNote: null,
        submittedAt: "2026-11-03T09:00:00.000Z",
        decidedAt: null,
        updatedAt: "2026-11-03T09:00:00.000Z",
      },
    ]),
    validateAndComputeTerms: vi.fn(),
  };

  server = createApp(auth, { graduation: service }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  return { service, baseUrl };
}

describe("Graduation plan routes", () => {
  it("allows an advisor to create a graduation plan (201)", async () => {
    const { baseUrl, service } = await setup("advisor");

    const response = await fetch(`${baseUrl}/graduation/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    });

    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.id).toBe("plan123");
    expect(service.createPlan).toHaveBeenCalledWith(
      advisorUserId,
      expect.objectContaining({ studentUserId }),
    );
  });

  it("blocks non-advisors from creating a graduation plan (403)", async () => {
    const { baseUrl, service } = await setup("coordinator");

    const response = await fetch(`${baseUrl}/graduation/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    });

    expect(response.status).toBe(403);
    expect(service.createPlan).not.toHaveBeenCalled();
  });

  it("returns 400 when request body fails validation", async () => {
    const { baseUrl } = await setup("advisor");

    const response = await fetch(`${baseUrl}/graduation/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentUserId: "invalid-id",
        terms: [],
      }),
    });

    expect(response.status).toBe(400);
  });

  it("returns 400 with message when service throws GraduationPlanValidationError", async () => {
    const { baseUrl, service } = await setup("advisor");
    service.createPlan.mockRejectedValueOnce(
      new GraduationPlanValidationError("Every remaining course must be assigned."),
    );

    const response = await fetch(`${baseUrl}/graduation/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    });

    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.message).toBe("Every remaining course must be assigned.");
  });

  it("returns 404 when service throws GraduationPlanNotFoundError", async () => {
    const { baseUrl, service } = await setup("advisor");
    service.createPlan.mockRejectedValueOnce(
      new GraduationPlanNotFoundError("Student not found or is not an advising student."),
    );

    const response = await fetch(`${baseUrl}/graduation/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    });

    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.message).toBe("Student not found or is not an advising student.");
  });

  it("allows an advisor to request an exit exam (201)", async () => {
    const { baseUrl, service } = await setup("advisor");

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseCode: "CSEN 601",
          reason: "Course is not offered in the next Winter, Spring or Summer term.",
        }),
      },
    );

    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.id).toBe("request-123");
    expect(service.requestExitExam).toHaveBeenCalledWith(advisorUserId, studentUserId, {
      courseCode: "CSEN 601",
      reason: "Course is not offered in the next Winter, Spring or Summer term.",
    });
  });

  it("blocks non-advisors from requesting an exit exam (403)", async () => {
    const { baseUrl, service } = await setup("coordinator");

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseCode: "CSEN 601",
          reason: "Course is not offered in the next Winter, Spring or Summer term.",
        }),
      },
    );

    expect(response.status).toBe(403);
    expect(service.requestExitExam).not.toHaveBeenCalled();
  });

  it("returns 401 when requesting an exit exam without a session", async () => {
    const { baseUrl } = await setup(null);

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseCode: "CSEN 601",
          reason: "Course is not offered in the next Winter, Spring or Summer term.",
        }),
      },
    );

    expect(response.status).toBe(401);
  });

  it("returns 400 when the exit-exam request body fails validation", async () => {
    const { baseUrl, service } = await setup("advisor");

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseCode: "CSEN 601", reason: "too short" }),
      },
    );

    expect(response.status).toBe(400);
    expect(service.requestExitExam).not.toHaveBeenCalled();
  });

  it("maps exit-exam service errors to 400, 403 and 404", async () => {
    const { baseUrl, service } = await setup("advisor");
    const body = JSON.stringify({
      courseCode: "CSEN 601",
      reason: "Course is not offered in the next Winter, Spring or Summer term.",
    });

    service.requestExitExam.mockRejectedValueOnce(
      new GraduationPlanValidationError("A pending exit-exam request already exists."),
    );
    let response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body },
    );
    expect(response.status).toBe(400);

    service.requestExitExam.mockRejectedValueOnce(
      new GraduationPlanForbiddenError("Only advisors are authorized."),
    );
    response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(response.status).toBe(403);

    service.requestExitExam.mockRejectedValueOnce(
      new GraduationPlanNotFoundError("Student not found or is not an advising student."),
    );
    response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(response.status).toBe(404);
  });

  it.each(["advisor", "coordinator", "advising-student"] as const)(
    "allows %s to list exit-exam requests (200)",
    async (role) => {
      const { baseUrl, service } = await setup(role);

      const response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
      );

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data).toHaveLength(1);
      expect(data[0].id).toBe("request-123");
      expect(service.listExitExamRequests).toHaveBeenCalledWith(studentUserId, {
        role,
        id: role === "advisor" ? advisorUserId : studentUserId,
      });
    },
  );

  it("blocks other roles from listing exit-exam requests (403/401)", async () => {
    const { baseUrl, service } = await setup("normal-student");

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
    );

    expect(response.status).toBe(403);
    expect(service.listExitExamRequests).not.toHaveBeenCalled();

    const { baseUrl: anonUrl } = await setup(null);
    const anonymous = await fetch(
      `${anonUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
    );
    expect(anonymous.status).toBe(401);
  });

  it("maps exit-exam list service errors to 404", async () => {
    const { baseUrl, service } = await setup("advisor");
    service.listExitExamRequests.mockRejectedValueOnce(
      new GraduationPlanNotFoundError("Student not found or is not an advising student."),
    );

    const response = await fetch(
      `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests`,
    );

    expect(response.status).toBe(404);
  });

  it("allows retrieving graduation plan context", async () => {
    const { baseUrl, service } = await setup("advisor");

    const response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/plan-context`);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.student.studentId).toBe("64-12345");
    expect(service.getPlanContext).toHaveBeenCalledWith(
      studentUserId,
      expect.objectContaining({ role: "advisor", id: advisorUserId }),
    );
  });

  it("allows retrieving an existing plan", async () => {
    const { baseUrl, service } = await setup("advisor");

    const response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/plan`);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.id).toBe("plan123");
    expect(service.getPlan).toHaveBeenCalledWith(
      studentUserId,
      expect.objectContaining({ role: "advisor", id: advisorUserId }),
    );
  });

  // An advising student retrieves their own plan. The service
  // only returns it after Coordinator acceptance; otherwise it resolves to null.
  it("allows an advising student to retrieve their own plan (200)", async () => {
    const { baseUrl, service } = await setup("advising-student");

    const response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/plan`);
    expect(response.status).toBe(200);
    expect(service.getPlan).toHaveBeenCalledWith(
      studentUserId,
      expect.objectContaining({ role: "advising-student", id: studentUserId }),
    );
  });

  it("returns null for an advising student when no accepted plan is visible", async () => {
    const { baseUrl, service } = await setup("advising-student");
    service.getPlan.mockResolvedValueOnce(null);

    const response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/plan`);
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("blocks a normal student from retrieving an advising student's plan (403)", async () => {
    const { baseUrl, service } = await setup("normal-student");

    const response = await fetch(`${baseUrl}/graduation/students/${studentUserId}/plan`);
    expect(response.status).toBe(403);
    expect(service.getPlan).not.toHaveBeenCalled();
  });

  describe("Update graduation plan", () => {
    it("allows an advisor to update a draft plan (200)", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      });

      expect(response.status).toBe(200);
      expect(service.updatePlan).toHaveBeenCalledWith(
        advisorUserId,
        "631000000000000000000099",
        expect.objectContaining({
          terms: [
            expect.objectContaining({
              season: "winter",
              courseCodes: ["CSEN 601"],
            }),
          ],
        }),
      );
    });

    it("returns 403 when a non-advisor attempts to update a plan", async () => {
      const { baseUrl } = await setup("advising-student");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      });

      expect(response.status).toBe(403);
    });
  });

  describe("Save unfinished plan as private draft", () => {
    it("passes isDraft=true through on create", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentUserId,
          isDraft: true,
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      });

      expect(response.status).toBe(201);
      expect(service.createPlan).toHaveBeenCalledWith(
        advisorUserId,
        expect.objectContaining({ isDraft: true }),
      );
    });

    it("passes isDraft=true through on update", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isDraft: true,
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      });

      expect(response.status).toBe(200);
      expect(service.updatePlan).toHaveBeenCalledWith(
        advisorUserId,
        "631000000000000000000099",
        expect.objectContaining({ isDraft: true }),
      );
    });
  });

  describe("Submit graduation plan", () => {
    it("allows an advisor to submit a draft plan (200)", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099/submit`, {
        method: "POST",
      });

      expect(response.status).toBe(200);
      expect(service.submitPlan).toHaveBeenCalledWith(advisorUserId, "631000000000000000000099");
    });

    it("returns 403 when a non-advisor attempts to submit", async () => {
      const { baseUrl } = await setup("advising-student");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099/submit`, {
        method: "POST",
      });

      expect(response.status).toBe(403);
    });

    it("returns 400 when the plan cannot be submitted", async () => {
      const { baseUrl, service } = await setup("advisor");
      service.submitPlan.mockRejectedValueOnce(
        new GraduationPlanValidationError("Every remaining course must be assigned."),
      );

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099/submit`, {
        method: "POST",
      });

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.message).toBe("Every remaining course must be assigned.");
    });
  });

  describe("View submitted graduation plans and their statuses", () => {
    it("allows an advisor to list their graduation plans (200)", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans`);
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(Array.isArray(data)).toBe(true);
      expect(data[0].student.studentId).toBe("64-12345");
      expect(service.listPlans).toHaveBeenCalledWith({ role: "advisor", id: advisorUserId }, {});
    });

    it("allows a coordinator to list all submitted graduation plans (200)", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans`);
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "coordinator", id: studentUserId },
        {},
      );
    });

    it("blocks a student from listing graduation plans (403)", async () => {
      const { baseUrl, service } = await setup("advising-student");

      const response = await fetch(`${baseUrl}/graduation/plans`);
      expect(response.status).toBe(403);
      expect(service.listPlans).not.toHaveBeenCalled();
    });
  });

  describe("Coordinator filters for submitted graduation plans", () => {
    it("passes every selected filter to the service for a coordinator", async () => {
      const { baseUrl, service } = await setup("coordinator");
      const query = new URLSearchParams({
        status: "submitted",
        advisorUserId,
        submittedFrom: "2026-11-01T00:00:00.000Z",
        submittedTo: "2026-11-30T23:59:59.999Z",
      });

      const response = await fetch(`${baseUrl}/graduation/plans?${query}`);
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "coordinator", id: studentUserId },
        {
          status: "submitted",
          advisorUserId,
          submittedFrom: "2026-11-01T00:00:00.000Z",
          submittedTo: "2026-11-30T23:59:59.999Z",
        },
      );
    });

    it("passes only the provided filters, omitting the rest", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans?status=accepted`);
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "coordinator", id: studentUserId },
        { status: "accepted" },
      );
    });

    it("allows an advisor to filter their own plans by status", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans?status=draft`);
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "advisor", id: advisorUserId },
        { status: "draft" },
      );
    });

    it.each([
      ["status=archived", "Select a valid plan status."],
      ["advisorUserId=not-an-id", "Select a valid advisor."],
      ["submittedFrom=not-a-date", "Enter a valid submission start date."],
      ["submittedTo=not-a-date", "Enter a valid submission end date."],
    ])("rejects an invalid %s filter with 400", async (query, message) => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans?${query}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ message });
      expect(service.listPlans).not.toHaveBeenCalled();
    });
  });

  describe("Coordinator search for submitted graduation plans", () => {
    it("passes the search term to the service for a coordinator", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans?search=64-12345`);
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "coordinator", id: studentUserId },
        { search: "64-12345" },
      );
    });

    it("combines the search term with the other filters", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(
        `${baseUrl}/graduation/plans?status=submitted&search=salma@chronos.example`,
      );
      expect(response.status).toBe(200);
      expect(service.listPlans).toHaveBeenCalledWith(
        { role: "coordinator", id: studentUserId },
        { status: "submitted", search: "salma@chronos.example" },
      );
    });

    it("rejects an empty or oversized search term with 400", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const empty = await fetch(`${baseUrl}/graduation/plans?search=`);
      expect(empty.status).toBe(400);
      expect(await empty.json()).toEqual({ message: "Enter a search term." });

      const oversized = await fetch(`${baseUrl}/graduation/plans?search=${"a".repeat(121)}`);
      expect(oversized.status).toBe(400);
      expect(service.listPlans).not.toHaveBeenCalled();
    });
  });

  describe("Coordinator decides an exit-exam request", () => {
    const requestId = "631000000000000000000088";
    const decisionBody = JSON.stringify({
      decision: "approved",
      responseNote: "Approved: the course will be covered by an exit exam.",
    });

    it("allows a coordinator to approve a pending request (200)", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.status).toBe("approved");
      expect(data.responseNote).toBe("Approved: the course will be covered by an exit exam.");
      expect(service.decideExitExam).toHaveBeenCalledWith(
        studentUserId, // coordinator id in this fixture
        studentUserId,
        requestId,
        {
          decision: "approved",
          responseNote: "Approved: the course will be covered by an exit exam.",
        },
      );
    });

    it("returns 403 when a non-coordinator attempts to decide", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );

      expect(response.status).toBe(403);
      expect(service.decideExitExam).not.toHaveBeenCalled();
    });

    it("returns 401 when unauthenticated", async () => {
      const { baseUrl } = await setup(null);

      const response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );

      expect(response.status).toBe(401);
    });

    it("returns 400 when the decision body fails validation", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: "maybe", responseNote: "" }),
        },
      );

      expect(response.status).toBe(400);
      expect(service.decideExitExam).not.toHaveBeenCalled();
    });

    it("maps decision service errors to 400, 403 and 404", async () => {
      const { baseUrl, service } = await setup("coordinator");

      service.decideExitExam.mockRejectedValueOnce(
        new GraduationPlanValidationError("This exit-exam request has already been decided."),
      );
      let response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );
      expect(response.status).toBe(400);

      service.decideExitExam.mockRejectedValueOnce(
        new GraduationPlanForbiddenError(
          "Only coordinators are authorized to decide exit-exam requests.",
        ),
      );
      response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );
      expect(response.status).toBe(403);

      service.decideExitExam.mockRejectedValueOnce(
        new GraduationPlanNotFoundError("Exit-exam request not found."),
      );
      response = await fetch(
        `${baseUrl}/graduation/students/${studentUserId}/exit-exam-requests/${requestId}/decision`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: decisionBody },
      );
      expect(response.status).toBe(404);
    });
  });

  describe("Coordinator decides a submitted graduation plan", () => {
    const planId = "631000000000000000000099";
    const decisionBody = JSON.stringify({
      decision: "accepted",
      responseNote: "Accepted: the student can finish the remaining requirements within one year.",
    });

    it("allows a coordinator to accept a submitted graduation plan (200)", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.status).toBe("accepted");
      expect(data.decidedBy).toBe(studentUserId); // coordinator id in this fixture
      expect(service.decidePlan).toHaveBeenCalledWith(studentUserId, planId, {
        decision: "accepted",
        responseNote:
          "Accepted: the student can finish the remaining requirements within one year.",
      });
    });

    it("allows a coordinator to reject a submitted graduation plan (200)", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "rejected",
          responseNote: "CSEN 701 must be moved to a term it is actually offered in.",
        }),
      });

      expect(response.status).toBe(200);
      expect(service.decidePlan).toHaveBeenCalledWith(
        studentUserId,
        planId,
        expect.objectContaining({ decision: "rejected" }),
      );
    });

    it("returns 403 when a non-coordinator attempts to decide", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });

      expect(response.status).toBe(403);
      expect(service.decidePlan).not.toHaveBeenCalled();
    });

    it("returns 401 when unauthenticated", async () => {
      const { baseUrl } = await setup(null);

      const response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });

      expect(response.status).toBe(401);
    });

    it("returns 400 when the decision body fails validation", async () => {
      const { baseUrl, service } = await setup("coordinator");

      const invalidDecision = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "maybe", responseNote: "note" }),
      });
      expect(invalidDecision.status).toBe(400);

      const missingNote = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "accepted", responseNote: "  " }),
      });
      expect(missingNote.status).toBe(400);

      expect(service.decidePlan).not.toHaveBeenCalled();
    });

    it("maps decision service errors to 400, 403 and 404", async () => {
      const { baseUrl, service } = await setup("coordinator");

      service.decidePlan.mockRejectedValueOnce(
        new GraduationPlanValidationError("This graduation plan has already been decided."),
      );
      let response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });
      expect(response.status).toBe(400);

      service.decidePlan.mockRejectedValueOnce(
        new GraduationPlanForbiddenError(
          "Only coordinators are authorized to decide graduation plans.",
        ),
      );
      response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });
      expect(response.status).toBe(403);

      service.decidePlan.mockRejectedValueOnce(
        new GraduationPlanNotFoundError("Graduation plan not found."),
      );
      response = await fetch(`${baseUrl}/graduation/plans/${planId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: decisionBody,
      });
      expect(response.status).toBe(404);
    });
  });

  describe("Delete graduation plan", () => {
    it("allows an advisor to delete a draft plan (200)", async () => {
      const { baseUrl, service } = await setup("advisor");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099`, {
        method: "DELETE",
      });

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.id).toBe("631000000000000000000099");
      expect(service.deletePlan).toHaveBeenCalledWith(advisorUserId, "631000000000000000000099");
    });

    it("returns 403 when a non-advisor attempts to delete a plan", async () => {
      const { baseUrl } = await setup("advising-student");

      const response = await fetch(`${baseUrl}/graduation/plans/631000000000000000000099`, {
        method: "DELETE",
      });

      expect(response.status).toBe(403);
    });
  });
});
