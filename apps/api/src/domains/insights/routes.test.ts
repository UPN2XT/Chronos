import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiNotConfiguredError, AiProviderError } from "../../infrastructure/ai/index.js";
import type { Auth } from "../../infrastructure/auth.js";
import type { roles } from "../accounts/policy.js";
import { insightsRouter } from "./routes.js";
import { InsightsAccessError } from "./scope.js";
import type { InsightsRouterServices } from "./types.js";

type Role = (typeof roles)[number];

function createMockAuth(
  user: { id: string; email: string; name: string; role: Role; active: boolean } | null,
): Auth {
  return {
    api: {
      getSession: vi.fn().mockResolvedValue(user ? { user, session: { id: "sess-1" } } : null),
    },
  } as unknown as Auth;
}

async function startTestServer(auth: Auth, services?: InsightsRouterServices) {
  const app = express();
  app.use(express.json());
  app.use("/api", insightsRouter(auth, services));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function createMockServices() {
  const trends = {
    getTrends: vi.fn().mockResolvedValue({
      scope: {
        role: "advisor",
        scopeType: "advisor-assigned",
        label: "Your assigned students",
        studentCount: 2,
        totalScopeStudentCount: 2,
        filters: { major: null, semester: null, studentType: null, academicTermId: null },
        termCount: 1,
        termsCovered: [],
      },
      filterOptions: {
        majors: ["CS"],
        semesters: [5],
        terms: [],
        studentTypes: ["advising-student"],
      },
      gpaTrend: [],
      standingTransitions: [],
      courseRates: [],
      progress: {
        evaluatedStudentCount: 0,
        missingDataCount: 0,
        onTrackCount: 0,
        behindCount: 0,
        averageCompletedHours: null,
        averageExpectedHours: null,
        buckets: [],
      },
      bachelorEligibility: {
        evaluatedStudentCount: 0,
        eligibleCount: 0,
        ineligibleCount: 0,
        notApplicableCount: 0,
        missingSem1To6Count: 0,
        missingEnglishRpwCount: 0,
        failedLimitExceededCount: 0,
      },
      advising: {
        advisingStudentCount: 0,
        reasonBreakdown: [],
        workflowStatuses: [],
        blockingSteps: [],
      },
      summaries: [],
      latestRecordAt: null,
    }),
    getSummaryDetail: vi.fn().mockResolvedValue({
      id: "probation-current",
      title: "1 student currently on academic probation",
      description: "Students on probation",
      scope: {
        role: "advisor",
        scopeType: "advisor-assigned",
        label: "Your assigned students",
      },
      count: 1,
      students: [],
    }),
  };

  const ai = {
    getCachedGroupAnalysis: vi.fn().mockResolvedValue({
      scope: {
        role: "coordinator",
        scopeType: "all-students",
        label: "All students (normal and advising)",
        studentCount: 10,
        filters: { major: null, semester: null, studentType: null, academicTermId: null },
      },
      canRegenerate: true,
      analysis: null,
    }),
    regenerateGroupAnalysis: vi.fn().mockResolvedValue({
      scope: {
        role: "coordinator",
        scopeType: "all-students",
        label: "All students (normal and advising)",
        studentCount: 10,
        filters: { major: "CS", semester: null, studentType: null, academicTermId: null },
      },
      canRegenerate: true,
      analysis: {
        summary: "Group summary",
        conclusions: [],
        recommendedActions: [],
        scopeKey: "coordinator|major=CS|semester=*|studentType=*|term=*",
        model: "gemini-2.5-flash",
        generatedAt: "2026-01-01T00:00:00.000Z",
        latestRecordAt: null,
        isStale: false,
        staleReason: null,
        advisoryNotice: "AI-generated advisory guidance.",
      },
    }),
    getStudentRecommendations: vi.fn().mockResolvedValue({
      student: {
        id: "507f1f77bcf86cd799439011",
        studentId: "58-1001",
        fullName: "Nour El-Din",
        studentType: "advising-student",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
      },
      canRegenerate: true,
      rulesContext: {
        targetTerm: null,
        creditHourAllowance: null,
        eligibleCourses: [],
        bachelorEligibility: null,
        workflowStatus: "draft",
        blockingStep: "Complete and release draft",
      },
      recommendation: null,
      semesterHistory: [],
    }),
    regenerateStudentRecommendations: vi.fn().mockResolvedValue({
      student: {
        id: "507f1f77bcf86cd799439011",
        studentId: "58-1001",
        fullName: "Nour El-Din",
        studentType: "advising-student",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
      },
      canRegenerate: true,
      rulesContext: {
        targetTerm: null,
        creditHourAllowance: null,
        eligibleCourses: [],
        bachelorEligibility: null,
        workflowStatus: "draft",
        blockingStep: "Complete and release draft",
      },
      recommendation: null,
      semesterHistory: [],
    }),
    getMyTermRecommendations: vi.fn().mockResolvedValue({
      latest: null,
      history: [],
    }),
  };

  return { trends, ai };
}

describe("insightsRouter", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("rejects unauthenticated requests across insights endpoints with 401", async () => {
    const services = createMockServices();
    const server = await startTestServer(createMockAuth(null), services);
    cleanups.push(server.close);

    const endpoints = [
      { method: "GET", path: "/api/insights/trends" },
      { method: "GET", path: "/api/insights/summaries/probation-current" },
      { method: "GET", path: "/api/insights/group-analysis" },
      { method: "POST", path: "/api/insights/group-analysis/regenerate" },
      { method: "GET", path: "/api/insights/students/58-1001/recommendations" },
      { method: "POST", path: "/api/insights/students/58-1001/recommendations/regenerate" },
      { method: "GET", path: "/api/insights/me/term-recommendations" },
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${server.baseUrl}${ep.path}`, {
        method: ep.method,
        ...(ep.method === "POST"
          ? { headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" } }
          : {}),
      });
      expect(res.status).toBe(401);
    }
  });

  it.each(["normal-student", "advising-student"] as const)(
    "blocks %s from all staff insights endpoints with 403 and allows /me/term-recommendations",
    async (role) => {
      const services = createMockServices();
      const server = await startTestServer(
        createMockAuth({
          id: "stu-1",
          email: "student@student.chronos.example",
          name: "Test Student",
          role,
          active: true,
        }),
        services,
      );
      cleanups.push(server.close);

      const staffCalls = [
        fetch(`${server.baseUrl}/api/insights/trends`),
        fetch(`${server.baseUrl}/api/insights/summaries/probation-current`),
        fetch(`${server.baseUrl}/api/insights/group-analysis`),
        fetch(`${server.baseUrl}/api/insights/group-analysis/regenerate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
          body: JSON.stringify({}),
        }),
        fetch(`${server.baseUrl}/api/insights/students/58-1001/recommendations`),
        fetch(`${server.baseUrl}/api/insights/students/58-1001/recommendations/regenerate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
        }),
      ];

      for (const promise of staffCalls) {
        const res = await promise;
        expect(res.status).toBe(403);
      }
      expect(services.trends.getTrends).not.toHaveBeenCalled();
      expect(services.ai.getCachedGroupAnalysis).not.toHaveBeenCalled();

      // Own per-semester recommendations are allowed
      const ownRes = await fetch(`${server.baseUrl}/api/insights/me/term-recommendations`);
      expect(ownRes.status).toBe(200);
      expect(services.ai.getMyTermRecommendations).toHaveBeenCalledOnce();
    },
  );

  it.each(["advisor", "coordinator", "administrator"] as const)(
    "blocks %s from /insights/me/term-recommendations with 403",
    async (role) => {
      const services = createMockServices();
      const server = await startTestServer(
        createMockAuth({
          id: "staff-1",
          email: "staff@chronos.example",
          name: "Staff Member",
          role,
          active: true,
        }),
        services,
      );
      cleanups.push(server.close);

      const res = await fetch(`${server.baseUrl}/api/insights/me/term-recommendations`);
      expect(res.status).toBe(403);
      expect(services.ai.getMyTermRecommendations).not.toHaveBeenCalled();
    },
  );

  it("rejects untrusted Origin on POST regenerate endpoints with 403", async () => {
    const services = createMockServices();
    const server = await startTestServer(
      createMockAuth({
        id: "coord-1",
        email: "coord@chronos.example",
        name: "Coordinator",
        role: "coordinator",
        active: true,
      }),
      services,
    );
    cleanups.push(server.close);

    const groupRes = await fetch(`${server.baseUrl}/api/insights/group-analysis/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example.com" },
      body: JSON.stringify({ major: "CS" }),
    });
    expect(groupRes.status).toBe(403);
    expect(await groupRes.json()).toEqual({ message: "Untrusted request origin." });

    const studentRes = await fetch(
      `${server.baseUrl}/api/insights/students/58-1001/recommendations/regenerate`,
      {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      },
    );
    expect(studentRes.status).toBe(403);
    expect(services.ai.regenerateGroupAnalysis).not.toHaveBeenCalled();
    expect(services.ai.regenerateStudentRecommendations).not.toHaveBeenCalled();
  });

  it("dispatches all 6 staff endpoints with validated inputs and returns 200", async () => {
    const services = createMockServices();
    const server = await startTestServer(
      createMockAuth({
        id: "coord-1",
        email: "coord@chronos.example",
        name: "Coordinator",
        role: "coordinator",
        active: true,
      }),
      services,
    );
    cleanups.push(server.close);

    const trendsRes = await fetch(
      `${server.baseUrl}/api/insights/trends?major=CS&semester=5&studentType=advising-student`,
    );
    expect(trendsRes.status).toBe(200);
    expect(services.trends.getTrends).toHaveBeenCalledWith(
      expect.objectContaining({ id: "coord-1", role: "coordinator" }),
      { major: "CS", semester: 5, studentType: "advising-student" },
    );

    const summaryRes = await fetch(
      `${server.baseUrl}/api/insights/summaries/probation-current?major=CS`,
    );
    expect(summaryRes.status).toBe(200);
    expect(services.trends.getSummaryDetail).toHaveBeenCalledWith(
      expect.objectContaining({ id: "coord-1" }),
      "probation-current",
      { major: "CS" },
    );

    const groupGetRes = await fetch(`${server.baseUrl}/api/insights/group-analysis?major=CS`);
    expect(groupGetRes.status).toBe(200);
    expect(services.ai.getCachedGroupAnalysis).toHaveBeenCalledOnce();

    const groupPostRes = await fetch(`${server.baseUrl}/api/insights/group-analysis/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify({ major: "CS" }),
    });
    expect(groupPostRes.status).toBe(200);
    expect(services.ai.regenerateGroupAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ id: "coord-1" }),
      { major: "CS" },
      expect.any(AbortSignal),
    );

    const stuGetRes = await fetch(
      `${server.baseUrl}/api/insights/students/58-1001/recommendations`,
    );
    expect(stuGetRes.status).toBe(200);
    expect(services.ai.getStudentRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({ id: "coord-1" }),
      "58-1001",
    );

    const stuPostRes = await fetch(
      `${server.baseUrl}/api/insights/students/58-1001/recommendations/regenerate`,
      {
        method: "POST",
        headers: { Origin: "http://localhost:5173" },
      },
    );
    expect(stuPostRes.status).toBe(200);
    expect(services.ai.regenerateStudentRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({ id: "coord-1" }),
      "58-1001",
      expect.any(AbortSignal),
    );
  });

  it("maps validation errors (400), scope rejections (403/404), AI errors (502/503), and uninitialized AI service (503)", async () => {
    const services = createMockServices();
    services.ai.getStudentRecommendations.mockRejectedValueOnce(
      new InsightsAccessError(
        403,
        "You can only view academic recommendations for students assigned to you.",
      ),
    );
    services.ai.regenerateGroupAnalysis.mockRejectedValueOnce(
      new AiProviderError("Upstream model timeout"),
    );
    services.ai.regenerateStudentRecommendations.mockRejectedValueOnce(new AiNotConfiguredError());

    const server = await startTestServer(
      createMockAuth({
        id: "advisor-1",
        email: "advisor@chronos.example",
        name: "Dr. Advisor",
        role: "advisor",
        active: true,
      }),
      services,
    );
    cleanups.push(server.close);

    // 400 on invalid summaryId
    const badSummary = await fetch(`${server.baseUrl}/api/insights/summaries/not-a-summary`);
    expect(badSummary.status).toBe(400);

    // 400 on invalid semester / academicTermId
    const badFilter = await fetch(
      `${server.baseUrl}/api/insights/trends?semester=99&academicTermId=invalid`,
    );
    expect(badFilter.status).toBe(400);

    // 400 on unexpected body field (strictObject)
    const badBody = await fetch(`${server.baseUrl}/api/insights/group-analysis/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify({ scopeOverride: "university" }),
    });
    expect(badBody.status).toBe(400);

    // 403 on advisor scope rejection
    const forbiddenStudent = await fetch(
      `${server.baseUrl}/api/insights/students/58-9999/recommendations`,
    );
    expect(forbiddenStudent.status).toBe(403);

    // 502 on AiProviderError
    const aiFailure = await fetch(`${server.baseUrl}/api/insights/group-analysis/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify({}),
    });
    expect(aiFailure.status).toBe(502);
    expect(await aiFailure.json()).toEqual({
      message: "Upstream model timeout",
      code: "AI_PROVIDER_ERROR",
    });

    // 503 on AiNotConfiguredError
    const notConfigured = await fetch(
      `${server.baseUrl}/api/insights/students/58-1001/recommendations/regenerate`,
      {
        method: "POST",
        headers: { Origin: "http://localhost:5173" },
      },
    );
    expect(notConfigured.status).toBe(503);
    expect(await notConfigured.json()).toMatchObject({ code: "AI_NOT_CONFIGURED" });
  });
});
