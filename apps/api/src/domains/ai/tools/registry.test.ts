import express from "express";
import { describe, expect, it, vi } from "vitest";
import type { AiCaller } from "../../../infrastructure/ai/types.js";
import { isTrustedRequestOrigin } from "../../../infrastructure/request-origin.js";
import * as internalDispatch from "./internal-dispatch.js";
import { dispatchInternalApiRequest } from "./internal-dispatch.js";
import {
  discoverOperationsForRole,
  findAllowedOperation,
  getChronosOperationCatalog,
} from "./operation-catalog.js";
import { offeringTermQuerySchema } from "../../offerings/contract.js";
import { selectSuggestedPages } from "../page-links.js";
import { buildChronosSystemPrompt } from "../system-prompt.js";
import { buildToolsForCaller } from "./registry.js";

function createTestExpressApp() {
  const app = express();
  app.use(express.json());

  app.get("/api/accounts/profile", (req, res) => {
    res.json({
      cookie: req.headers.cookie ?? null,
      origin: req.get("origin") ?? null,
      trustedOrigin: isTrustedRequestOrigin(req.get("origin")),
    });
  });

  app.get("/api/accounts/students", (req, res) => {
    res.json({
      search: req.query.search ?? null,
      studentType: req.query.studentType ?? null,
      students: [{ id: "stu-1", name: "Nour Hassan" }],
    });
  });

  app.patch("/api/accounts/users/:id/status", (req, res) => {
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }
    res.json({
      id: req.params.id,
      active: req.body?.active,
      cookie: req.headers.cookie ?? null,
    });
  });

  app.get("/api/notifications", (_req, res) => {
    res.status(401).json({ message: "Authentication required." });
  });

  return app;
}

describe("internal-dispatch", () => {
  it("dispatches GET with query params, cookie header, and default trusted origin against Express 5", async () => {
    const app = createTestExpressApp();
    const res = await dispatchInternalApiRequest(app, {
      method: "GET",
      path: "/api/accounts/profile",
      context: { cookieHeader: "better-auth.session_token=test-token" },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      cookie: "better-auth.session_token=test-token",
      origin: "http://localhost:5173",
      trustedOrigin: true,
    });
  });

  it("forwards query params cleanly", async () => {
    const app = createTestExpressApp();
    const res = await dispatchInternalApiRequest(app, {
      method: "GET",
      path: "/api/accounts/students",
      query: { search: "Nour", studentType: "advising-student", ignored: undefined },
      context: { cookieHeader: "session=abc" },
    });

    expect(res.ok).toBe(true);
    expect(res.data).toEqual({
      search: "Nour",
      studentType: "advising-student",
      students: [{ id: "stu-1", name: "Nour Hassan" }],
    });
  });

  it("parses JSON body with express.json() and forwards explicit Origin header", async () => {
    const app = createTestExpressApp();
    const res = await dispatchInternalApiRequest(app, {
      method: "PATCH",
      path: "/api/accounts/users/usr-42/status",
      body: { active: false },
      context: {
        cookieHeader: "better-auth.session_token=admin-token",
        origin: "http://localhost:5173",
      },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      id: "usr-42",
      active: false,
      cookie: "better-auth.session_token=admin-token",
    });
  });

  it("returns ok: false with status and JSON error body on 4xx responses", async () => {
    const app = createTestExpressApp();
    const res = await dispatchInternalApiRequest(app, {
      method: "GET",
      path: "/api/notifications",
      context: {},
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(res.data).toEqual({ message: "Authentication required." });
  });

  it("blocks forbidden paths including /api/auth/*, /api/ai/*, webhook, oauth callback, and traversal", async () => {
    const app = createTestExpressApp();
    const forbiddenPaths = [
      "/api/auth/sign-in/email",
      "/api/auth/sign-out",
      "/api/ai/chat",
      "/api/ai/conversations",
      "/api/finance/stripe/webhook",
      "/api/calendar/google/callback",
      "/api/accounts/../auth/sign-out",
      "/not-api/secret",
    ];

    for (const path of forbiddenPaths) {
      await expect(
        dispatchInternalApiRequest(app, {
          method: "POST",
          path,
          context: { cookieHeader: "session=abc" },
        }),
      ).rejects.toThrow();
    }
  });
});

describe("operation-catalog", () => {
  it("excludes internal and callback routes and maps all included routes", () => {
    const catalog = getChronosOperationCatalog();
    expect(catalog.length).toBeGreaterThan(80);

    for (const op of catalog) {
      expect(op.path.startsWith("/api/auth")).toBe(false);
      expect(op.path.startsWith("/api/ai")).toBe(false);
      expect(op.path).not.toBe("/api/finance/extra-hours/sync-checkout");
      expect(op.path).not.toBe("/api/finance/stripe/webhook");
      expect(op.path).not.toBe("/api/calendar/google/callback");
      expect(op.path).not.toBe("/api/health");
      expect(op.allowedRoles.length, `${op.method} ${op.path}`).toBeGreaterThan(0);
      expect(typeof op.chatExecutable, `${op.method} ${op.path}`).toBe("boolean");
    }
  });

  it("keeps the timetable builder preview and confirmation in the advising UI", () => {
    const path = "/api/schedules/students/{studentId}/draft-timetable-builder";
    const operations = getChronosOperationCatalog().filter((operation) => operation.path === path);
    expect(operations.map(({ method }) => method).sort()).toEqual(["GET", "POST"]);
    for (const operation of operations) {
      expect(operation.allowedRoles).toEqual(["advisor", "coordinator"]);
      expect(operation.chatExecutable).toBe(false);
      expect(
        findAllowedOperation(
          "advisor",
          operation.method,
          path.replace("{studentId}", "507f1f77bcf86cd799439011"),
        ),
      ).toBeNull();
    }
  });

  it.each([
    ["PUT", "/api/events/{eventId}/schedule"],
    ["POST", "/api/events/{eventId}/attendees"],
    ["PATCH", "/api/events/{eventId}/attendees/{attendeeId}"],
    ["DELETE", "/api/events/{eventId}/attendees/{attendeeId}"],
  ] as const)("role-maps %s %s and keeps it in the Events UI", (method, path) => {
    const operation = getChronosOperationCatalog().find(
      (op) => op.method === method && op.path === path,
    );
    expect(operation?.allowedRoles).toEqual(["normal-student", "advising-student", "advisor"]);
    expect(operation?.chatExecutable).toBe(false);
    expect(
      findAllowedOperation("advisor", method, path.replace(/\{\w+\}/g, "507f1f77bcf86cd799439011")),
    ).toBeNull();
  });

  it("keeps marketplace mutations role-mapped but not chatbot-executable", () => {
    const catalog = getChronosOperationCatalog();
    const confirm = catalog.find(
      (op) => op.method === "POST" && op.path === "/api/requests/marketplace/matches/{id}/confirm",
    );
    const decline = catalog.find(
      (op) => op.method === "POST" && op.path === "/api/requests/marketplace/matches/{id}/decline",
    );
    const scan = catalog.find(
      (op) => op.method === "POST" && op.path === "/api/requests/marketplace/scan",
    );
    const mine = catalog.find(
      (op) => op.method === "GET" && op.path === "/api/requests/marketplace/matches/mine",
    );
    expect(confirm?.allowedRoles).toEqual(["normal-student"]);
    expect(decline?.allowedRoles).toEqual(["normal-student"]);
    expect(scan?.allowedRoles).toEqual(["normal-student"]);
    expect(confirm?.chatExecutable).toBe(false);
    expect(decline?.chatExecutable).toBe(false);
    expect(scan?.chatExecutable).toBe(false);
    expect(mine?.chatExecutable).toBe(true);

    expect(
      findAllowedOperation(
        "normal-student",
        "POST",
        "/api/requests/marketplace/matches/507f1f77bcf86cd799439011/confirm",
      ),
    ).toBeNull();
    expect(
      findAllowedOperation(
        "normal-student",
        "POST",
        "/api/requests/marketplace/matches/507f1f77bcf86cd799439011/decline",
      ),
    ).toBeNull();
    expect(
      findAllowedOperation("normal-student", "POST", "/api/requests/marketplace/scan"),
    ).toBeNull();
    expect(
      findAllowedOperation("normal-student", "GET", "/api/requests/marketplace/matches/mine"),
    ).not.toBeNull();

    const discovered = discoverOperationsForRole("normal-student", {
      query: "marketplace confirm decline scan",
      limit: 50,
    });
    expect(
      discovered.some(
        (op) =>
          op.path.includes("/marketplace/") &&
          (op.path.endsWith("/confirm") ||
            op.path.endsWith("/decline") ||
            op.path.endsWith("/scan")),
      ),
    ).toBe(false);
  });

  it("enforces strict role-based filtering and concrete path matching", () => {
    // normal-student cannot discover or execute staff/admin endpoints
    expect(
      findAllowedOperation("normal-student", "PATCH", "/api/accounts/users/123/status"),
    ).toBeNull();
    expect(findAllowedOperation("normal-student", "GET", "/api/schedules/pending-work")).toBeNull();
    expect(findAllowedOperation("normal-student", "GET", "/api/accounts/students")).toBeNull();

    // advisor cannot execute admin-only account status or course deletion
    expect(findAllowedOperation("advisor", "PATCH", "/api/accounts/users/123/status")).toBeNull();
    expect(findAllowedOperation("advisor", "DELETE", "/api/courses/crs-1")).toBeNull();
    expect(findAllowedOperation("advisor", "POST", "/api/terms")).toBeNull();
    expect(findAllowedOperation("advisor", "GET", "/api/schedules/pending-work")).toBeNull();

    // administrator can execute admin endpoints
    const adminStatusOp = findAllowedOperation(
      "administrator",
      "PATCH",
      "/api/accounts/users/123/status",
    );
    expect(adminStatusOp?.path).toBe("/api/accounts/users/{id}/status");
    expect(adminStatusOp?.workflowIds).toContain(10);

    // static segment /mine takes precedence over /{id}
    const studentMineOp = findAllowedOperation(
      "advising-student",
      "GET",
      "/api/requests/slot-change-requests/mine",
    );
    expect(studentMineOp?.path).toBe("/api/requests/slot-change-requests/mine");
    expect(
      findAllowedOperation("advising-student", "GET", "/api/requests/slot-change-requests/req-99"),
    ).toBeNull();
  });

  it("resolves workflow IDs to real Chronos endpoints", () => {
    const cases: Array<{
      workflowId: number;
      role: AiCaller["role"];
      expectedMethod: string;
      expectedPath: string;
    }> = [
      {
        workflowId: 4,
        role: "normal-student",
        expectedMethod: "GET",
        expectedPath: "/api/accounts/profile",
      },
      {
        workflowId: 6,
        role: "coordinator",
        expectedMethod: "GET",
        expectedPath: "/api/accounts/students",
      },
      {
        workflowId: 10,
        role: "administrator",
        expectedMethod: "PATCH",
        expectedPath: "/api/accounts/users/{id}/status",
      },
      {
        workflowId: 18,
        role: "administrator",
        expectedMethod: "POST",
        expectedPath: "/api/courses",
      },
      {
        workflowId: 40,
        role: "advising-student",
        expectedMethod: "POST",
        expectedPath: "/api/requests/slot-change-requests",
      },
      {
        workflowId: 77,
        role: "advisor",
        expectedMethod: "PUT",
        expectedPath: "/api/schedules/students/{studentId}/draft-courses/{courseCode}/slots",
      },
      {
        workflowId: 83,
        role: "advisor",
        expectedMethod: "POST",
        expectedPath: "/api/finance/extra-hours",
      },
      {
        workflowId: 102,
        role: "administrator",
        expectedMethod: "POST",
        expectedPath: "/api/finance/extra-hours/financial-records/{requestId}/reversal",
      },
      {
        workflowId: 113,
        role: "coordinator",
        expectedMethod: "POST",
        expectedPath: "/api/graduation/plans/{planId}/decision",
      },
      {
        workflowId: 122,
        role: "coordinator",
        expectedMethod: "GET",
        expectedPath: "/api/schedules/pending-work",
      },
    ];

    for (const c of cases) {
      const ops = discoverOperationsForRole(c.role, { workflowId: c.workflowId });
      expect(
        ops.some((op) => op.method === c.expectedMethod && op.path === c.expectedPath),
        `Expected workflow ${c.workflowId} for ${c.role} to include ${c.expectedMethod} ${c.expectedPath}`,
      ).toBe(true);
    }
  });
});

describe("tool registry", () => {
  it("filters curated tools strictly by role and executes allowlisted operations end-to-end", async () => {
    const app = createTestExpressApp();
    const lookupWorkflow = vi.fn((id: number, role: AiCaller["role"]) => ({
      id,
      role,
      title: `Workflow ${id}`,
    }));

    const studentCaller: AiCaller = {
      id: "stu-1",
      role: "normal-student",
      email: "nour@student.chronos.example",
      name: "Nour",
    };

    const studentTools = buildToolsForCaller(studentCaller, {
      app,
      requestContext: { cookieHeader: "session=student" },
      lookupWorkflow,
    });
    const studentToolNames = studentTools.map((t) => t.name);

    expect(studentToolNames).toContain("get_my_profile");
    expect(studentToolNames).toContain("list_swap_destinations");
    expect(studentToolNames).not.toContain("set_user_account_status");
    expect(studentToolNames).not.toContain("list_pending_work");
    expect(studentToolNames).not.toContain("get_my_wallet");

    // Student cannot use execute_chronos_operation to call an admin endpoint
    const execTool = studentTools.find((t) => t.name === "execute_chronos_operation")!;
    const blocked = await execTool.execute(
      { method: "PATCH", path: "/api/accounts/users/usr-42/status", body: { active: false } },
      { caller: studentCaller },
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain("not permitted");

    // Marketplace mutations cannot be resolved or executed through the chatbot,
    // including concrete match IDs and alternate operation identifiers.
    const marketplaceMutations = [
      {
        method: "POST",
        path: "/api/requests/marketplace/matches/507f1f77bcf86cd799439011/confirm",
      },
      {
        method: "POST",
        path: "/api/requests/marketplace/matches/507f1f77bcf86cd799439011/decline",
      },
      { method: "POST", path: "/api/requests/marketplace/scan" },
      {
        method: "post",
        path: "/api/requests/marketplace/matches/507f1f77bcf86cd799439011/confirm/",
      },
    ] as const;
    const dispatchSpy = vi.spyOn(internalDispatch, "dispatchInternalApiRequest");
    for (const attempt of marketplaceMutations) {
      dispatchSpy.mockClear();
      const result = await execTool.execute(
        { method: attempt.method, path: attempt.path, body: {} },
        { caller: studentCaller },
      );
      expect(result.ok, `${attempt.method} ${attempt.path}`).toBe(false);
      expect(result.error).toMatch(/not permitted|not chatbot-executable|does not exist/i);
      expect(dispatchSpy, `${attempt.method} ${attempt.path}`).not.toHaveBeenCalled();
    }
    dispatchSpy.mockRestore();

    // Administrator can execute PATCH /api/accounts/users/:id/status via both curated and universal tool
    const adminCaller: AiCaller = {
      id: "adm-1",
      role: "administrator",
      email: "admin@chronos.example",
      name: "Admin",
    };
    const adminTools = buildToolsForCaller(adminCaller, {
      app,
      requestContext: { cookieHeader: "session=admin" },
      lookupWorkflow,
    });

    const statusTool = adminTools.find((t) => t.name === "set_user_account_status")!;
    const result = await statusTool.execute(
      { userId: "usr-42", active: true },
      { caller: adminCaller },
    );
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({
      id: "usr-42",
      active: true,
      cookie: "session=admin",
    });

    // lookup_workflow returns the workflow rules + matching role-scoped operations
    const lookupTool = adminTools.find((t) => t.name === "lookup_workflow")!;
    const activation = await lookupTool.execute({ workflowId: 10 }, { caller: adminCaller });
    expect(activation.ok).toBe(true);
    expect(lookupWorkflow).toHaveBeenCalledWith(10, "administrator");
    expect(
      (activation.data as { matchingOperations: Array<{ path: string }> }).matchingOperations,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/api/accounts/users/{id}/status" }),
      ]),
    );
  });
});

describe("list_offerings tool", () => {
  it("sends the academic term ID the offerings route requires", async () => {
    const app = express();
    app.get("/api/offerings", (req, res) => {
      const parsed = offeringTermQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ message: "Invalid academic term identifier." });
        return;
      }
      res.json([{ academicTermId: parsed.data.academicTermId }]);
    });
    const caller: AiCaller = {
      id: "adm-1",
      role: "administrator",
      email: "admin@chronos.example",
      name: "Admin",
    };
    const tool = buildToolsForCaller(caller, {
      app,
      requestContext: {},
      lookupWorkflow: () => undefined,
    }).find((entry) => entry.name === "list_offerings")!;

    expect(tool.parametersJsonSchema).toMatchObject({ required: ["academicTermId"] });
    const termId = "507f1f77bcf86cd799439011";
    const result = await tool.execute({ academicTermId: termId }, { caller });
    expect(result).toMatchObject({ ok: true, data: [{ academicTermId: termId }] });
  });
});

describe("academic insights operation catalog, tools, page links, and system prompt", () => {
  const allCallers: Record<AiCaller["role"], AiCaller> = {
    "normal-student": {
      id: "stu-norm-1",
      role: "normal-student",
      email: "norm@student.chronos.example",
      name: "Normal Student",
    },
    "advising-student": {
      id: "stu-adv-1",
      role: "advising-student",
      email: "advstu@student.chronos.example",
      name: "Advising Student",
    },
    advisor: {
      id: "adv-1",
      role: "advisor",
      email: "advisor@chronos.example",
      name: "Advisor One",
    },
    coordinator: {
      id: "coord-1",
      role: "coordinator",
      email: "coord@chronos.example",
      name: "Coordinator",
    },
    administrator: {
      id: "adm-1",
      role: "administrator",
      email: "admin@chronos.example",
      name: "Administrator",
    },
  };

  function createInsightsMockApp() {
    const app = express();
    app.use(express.json());

    app.get("/api/insights/trends", (req, res) => {
      res.json({
        scope: {
          role: "advisor",
          scopeType: "advisor-assigned",
          label: "Your assigned students",
          studentCount: 2,
          totalScopeStudentCount: 3,
          filters: {
            major: req.query.major ?? null,
            semester: req.query.semester ? Number(req.query.semester) : null,
            studentType: req.query.studentType ?? null,
            academicTermId: req.query.academicTermId ?? null,
          },
          termCount: 2,
          termsCovered: [],
        },
        filterOptions: { majors: ["CS"], semesters: [5], terms: [], studentTypes: [] },
        gpaTrend: [
          {
            academicTermId: "507f1f77bcf86cd799439011",
            termName: "Winter 2025",
            academicYear: "2025/2026",
            season: "winter",
            startsAt: "2025-09-20T00:00:00.000Z",
            averageGpa: 2.85,
            studentCount: 2,
            probationCount: 1,
            goodStandingCount: 1,
          },
        ],
        standingTransitions: [],
        courseRates: [],
        progress: {
          evaluatedStudentCount: 2,
          missingDataCount: 0,
          onTrackCount: 1,
          behindCount: 1,
          averageCompletedHours: 70,
          averageExpectedHours: 80,
          buckets: [],
        },
        bachelorEligibility: {
          evaluatedStudentCount: 2,
          eligibleCount: 0,
          ineligibleCount: 2,
          notApplicableCount: 0,
          missingSem1To6Count: 2,
          missingEnglishRpwCount: 1,
          failedLimitExceededCount: 0,
        },
        advising: {
          advisingStudentCount: 2,
          reasonBreakdown: [],
          workflowStatuses: [],
          blockingSteps: [],
        },
        summaries: [
          {
            id: "probation-current",
            category: "gpa-probation",
            title: "1 student currently on probation",
            description: "Students with GPA >= 3.70.",
            count: 1,
            severity: "warning",
          },
        ],
        latestRecordAt: "2026-12-10T12:00:00.000Z",
      });
    });

    app.get("/api/insights/group-analysis", (req, res) => {
      res.json({
        scope: {
          role: "advisor",
          scopeType: "advisor-assigned",
          label: "Your assigned students",
          studentCount: 2,
          filters: {
            major: req.query.major ?? null,
            semester: req.query.semester ? Number(req.query.semester) : null,
            studentType: req.query.studentType ?? null,
            academicTermId: req.query.academicTermId ?? null,
          },
        },
        canRegenerate: true,
        analysis: {
          summary: "One assigned student is on probation.",
          conclusions: [
            {
              text: "Probation concentration in semester 5.",
              citedMetric: "probationCount=1",
              isHypothesis: false,
            },
          ],
          recommendedActions: [],
          scopeKey: "advisor:adv-1|major=*|semester=*|studentType=*|term=*",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-09T10:00:00.000Z",
          latestRecordAt: "2026-12-10T12:00:00.000Z",
          isStale: true,
          staleReason: "New course results were recorded after this analysis was generated.",
          advisoryNotice:
            "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
        },
      });
    });

    app.post("/api/insights/group-analysis/regenerate", (req, res) => {
      res.json({
        scope: {
          role: "advisor",
          scopeType: "advisor-assigned",
          label: "Your assigned students",
          studentCount: 2,
          filters: {
            major: req.body?.major ?? null,
            semester: req.body?.semester ?? null,
            studentType: req.body?.studentType ?? null,
            academicTermId: req.body?.academicTermId ?? null,
          },
        },
        canRegenerate: true,
        analysis: {
          summary: "Refreshed group analysis.",
          conclusions: [],
          recommendedActions: [],
          scopeKey: "advisor:adv-1|major=CS|semester=*|studentType=*|term=*",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-11T15:00:00.000Z",
          latestRecordAt: "2026-12-10T12:00:00.000Z",
          isStale: false,
          staleReason: null,
          advisoryNotice:
            "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
        },
      });
    });

    app.get("/api/insights/students/:studentId/recommendations", (req, res) => {
      if (req.params.studentId === "64-99999") {
        res.status(403).json({
          message: "You can only view academic recommendations for students assigned to you.",
        });
        return;
      }
      res.json({
        student: {
          id: "stu-assigned-1",
          studentId: req.params.studentId,
          fullName: "Assigned Student",
          studentType: "advising-student",
          major: "CS",
          currentSemester: 5,
          academicStanding: "probation",
        },
        canRegenerate: true,
        rulesContext: {
          targetTerm: null,
          creditHourAllowance: { standardHours: 24, allowedHours: 18, reductionPercent: 25 },
          eligibleCourses: [],
          bachelorEligibility: null,
          workflowStatus: "awaiting-advisor",
          blockingStep: "advisor-draft",
        },
        recommendation: {
          assessment: "Prioritize mandatory repeats within the 18-hour probation cap.",
          nextSteps: [],
          scopeKey: "advisor:adv-1|student=stu-assigned-1",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-08T08:00:00.000Z",
          latestRecordAt: "2026-12-09T09:00:00.000Z",
          isStale: true,
          staleReason: "Standing changed after generation.",
          advisoryNotice:
            "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
        },
        semesterHistory: [],
      });
    });

    app.post("/api/insights/students/:studentId/recommendations/regenerate", (req, res) => {
      if (req.params.studentId === "64-99999") {
        res.status(403).json({
          message: "You can only view academic recommendations for students assigned to you.",
        });
        return;
      }
      res.json({
        student: {
          id: "stu-assigned-1",
          studentId: req.params.studentId,
          fullName: "Assigned Student",
          studentType: "advising-student",
          major: "CS",
          currentSemester: 5,
          academicStanding: "probation",
        },
        canRegenerate: true,
        rulesContext: {
          targetTerm: null,
          creditHourAllowance: { standardHours: 24, allowedHours: 18, reductionPercent: 25 },
          eligibleCourses: [],
          bachelorEligibility: null,
          workflowStatus: "awaiting-advisor",
          blockingStep: "advisor-draft",
        },
        recommendation: {
          assessment: "Freshly regenerated recommendation.",
          nextSteps: [],
          scopeKey: "advisor:adv-1|student=stu-assigned-1",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-11T16:00:00.000Z",
          latestRecordAt: "2026-12-09T09:00:00.000Z",
          isStale: false,
          staleReason: null,
          advisoryNotice:
            "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
        },
        semesterHistory: [],
      });
    });

    app.get("/api/insights/me/term-recommendations", (_req, res) => {
      const latest = {
        id: "rec-term-1",
        academicTermId: "507f1f77bcf86cd799439011",
        termName: "Spring 2026",
        academicYear: "2025/2026",
        termSeason: "spring",
        title: "Spring 2026 academic next steps",
        body: "Focus on your eligible core courses this term.",
        steps: [
          {
            summary: "Complete RPW",
            detail: "Complete RPW to meet bachelor project eligibility.",
            factBasis: "RPW not yet completed",
            actionUrl: "/academic-history",
          },
        ],
        actionUrl: "/academic-history",
        model: "gemini-2.5-flash",
        generatedAt: "2026-12-10T06:00:00.000Z",
        latestRecordAt: "2026-12-09T12:00:00.000Z",
        notifiedAt: "2026-12-10T06:00:05.000Z",
        isStale: false,
        advisoryNotice:
          "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
      };
      res.json({ latest, history: [latest] });
    });

    return app;
  }

  it("maps all 7 /api/insights/* endpoints in the operation catalog with exact roles and mutation flags", () => {
    const staffRoles: AiCaller["role"][] = ["advisor", "coordinator", "administrator"];
    const studentRoles: AiCaller["role"][] = ["normal-student", "advising-student"];

    const staffEndpoints = [
      { method: "GET", path: "/api/insights/trends", mutates: false },
      { method: "GET", path: "/api/insights/summaries/probation-current", mutates: false },
      { method: "GET", path: "/api/insights/group-analysis", mutates: false },
      { method: "POST", path: "/api/insights/group-analysis/regenerate", mutates: true },
      { method: "GET", path: "/api/insights/students/64-10002/recommendations", mutates: false },
      {
        method: "POST",
        path: "/api/insights/students/64-10002/recommendations/regenerate",
        mutates: true,
      },
    ] as const;

    for (const ep of staffEndpoints) {
      for (const role of staffRoles) {
        const op = findAllowedOperation(role, ep.method, ep.path);
        expect(op, `${role} ${ep.method} ${ep.path}`).not.toBeNull();
        expect(op?.mutatesData).toBe(ep.mutates);
      }
      for (const role of studentRoles) {
        expect(
          findAllowedOperation(role, ep.method, ep.path),
          `student ${role} must not access ${ep.method} ${ep.path}`,
        ).toBeNull();
      }
    }

    for (const role of studentRoles) {
      const op = findAllowedOperation(role, "GET", "/api/insights/me/term-recommendations");
      expect(op, `${role} GET /api/insights/me/term-recommendations`).not.toBeNull();
      expect(op?.mutatesData).toBe(false);
    }
    for (const role of staffRoles) {
      expect(
        findAllowedOperation(role, "GET", "/api/insights/me/term-recommendations"),
        `staff ${role} must not access student term recommendations`,
      ).toBeNull();
    }
  });

  it("exposes exact insights tool lists per role", () => {
    const app = createInsightsMockApp();
    const toolNamesFor = (role: AiCaller["role"]) =>
      buildToolsForCaller(allCallers[role], {
        app,
        requestContext: { cookieHeader: `session=${role}` },
        lookupWorkflow: () => undefined,
      }).map((t) => t.name);

    for (const studentRole of ["normal-student", "advising-student"] as const) {
      const names = toolNamesFor(studentRole);
      expect(names).toContain("get_my_term_recommendation");
      expect(names).not.toContain("get_insights_summary");
      expect(names).not.toContain("get_student_recommendations");
      expect(names).not.toContain("regenerate_insights_analysis");
    }

    for (const staffRole of ["advisor", "coordinator", "administrator"] as const) {
      const names = toolNamesFor(staffRole);
      expect(names).toContain("get_insights_summary");
      expect(names).toContain("get_student_recommendations");
      expect(names).toContain("regenerate_insights_analysis");
      expect(names).not.toContain("get_my_term_recommendation");
    }
  });

  it("surfaces generatedAt and isStale in get_insights_summary, get_student_recommendations, and get_my_term_recommendation", async () => {
    const app = createInsightsMockApp();
    const advisorTools = buildToolsForCaller(allCallers.advisor, {
      app,
      requestContext: { cookieHeader: "session=advisor" },
      lookupWorkflow: () => undefined,
    });

    const summaryTool = advisorTools.find((t) => t.name === "get_insights_summary")!;
    expect(summaryTool.mutatesData).toBe(false);
    const summaryRes = await summaryTool.execute(
      { major: "CS", semester: 5 },
      { caller: allCallers.advisor },
    );
    expect(summaryRes.ok).toBe(true);
    expect(summaryRes.data).toMatchObject({
      generatedAt: "2026-12-09T10:00:00.000Z",
      isStale: true,
      staleReason: "New course results were recorded after this analysis was generated.",
      model: "gemini-2.5-flash",
      trendsSummary: {
        termCount: 2,
        studentCount: 2,
        latestGpaTrendPoint: expect.objectContaining({ termName: "Winter 2025", averageGpa: 2.85 }),
      },
    });

    const studentRecTool = advisorTools.find((t) => t.name === "get_student_recommendations")!;
    expect(studentRecTool.mutatesData).toBe(false);
    const studentRecRes = await studentRecTool.execute(
      { studentId: "64-10002" },
      { caller: allCallers.advisor },
    );
    expect(studentRecRes.ok).toBe(true);
    expect(studentRecRes.data).toMatchObject({
      generatedAt: "2026-12-08T08:00:00.000Z",
      isStale: true,
      staleReason: "Standing changed after generation.",
      model: "gemini-2.5-flash",
      student: expect.objectContaining({ studentId: "64-10002" }),
    });

    // Scope enforcement: 403 for unassigned student returns ok: false and leaks no student data
    const forbiddenRes = await studentRecTool.execute(
      { studentId: "64-99999" },
      { caller: allCallers.advisor },
    );
    expect(forbiddenRes.ok).toBe(false);
    expect(forbiddenRes.error).toMatch(/assigned to you/i);
    expect(forbiddenRes.data).toBeUndefined();

    // Student term recommendation tool
    const studentTools = buildToolsForCaller(allCallers["normal-student"], {
      app,
      requestContext: { cookieHeader: "session=student" },
      lookupWorkflow: () => undefined,
    });
    const myTermTool = studentTools.find((t) => t.name === "get_my_term_recommendation")!;
    expect(myTermTool.mutatesData).toBe(false);
    const myTermRes = await myTermTool.execute({}, { caller: allCallers["normal-student"] });
    expect(myTermRes.ok).toBe(true);
    expect(myTermRes.data).toMatchObject({
      generatedAt: "2026-12-10T06:00:00.000Z",
      isStale: false,
      model: "gemini-2.5-flash",
      latest: expect.objectContaining({ termName: "Spring 2026" }),
    });
  });

  it("requires confirmation for regenerate_insights_analysis and dispatches both group and student targets", async () => {
    const app = createInsightsMockApp();
    const advisorTools = buildToolsForCaller(allCallers.advisor, {
      app,
      requestContext: { cookieHeader: "session=advisor" },
      lookupWorkflow: () => undefined,
    });
    const regenTool = advisorTools.find((t) => t.name === "regenerate_insights_analysis")!;

    expect(regenTool.mutatesData).toBe(true);
    expect(regenTool.requiresConfirmation?.({ target: "group" })).toBe(true);
    expect(regenTool.requiresConfirmation?.({ target: "student", studentId: "64-10002" })).toBe(
      true,
    );
    expect(regenTool.describeCall?.({ target: "group", major: "CS" })).toBe(
      "Regenerate AI group insights analysis for your current scope (major: CS)",
    );
    expect(regenTool.describeCall?.({ target: "student", studentId: "64-10002" })).toBe(
      "Regenerate AI recommendations for student 64-10002",
    );

    const groupRes = await regenTool.execute(
      { target: "group", major: "CS" },
      { caller: allCallers.advisor },
    );
    expect(groupRes.ok).toBe(true);
    expect(groupRes.data).toMatchObject({
      target: "group",
      generatedAt: "2026-12-11T15:00:00.000Z",
      isStale: false,
      model: "gemini-2.5-flash",
    });

    const studentRes = await regenTool.execute(
      { target: "student", studentId: "64-10002" },
      { caller: allCallers.advisor },
    );
    expect(studentRes.ok).toBe(true);
    expect(studentRes.data).toMatchObject({
      target: "student",
      generatedAt: "2026-12-11T16:00:00.000Z",
      isStale: false,
      model: "gemini-2.5-flash",
    });

    const missingStudentId = await regenTool.execute(
      { target: "student" },
      { caller: allCallers.advisor },
    );
    expect(missingStudentId.ok).toBe(false);

    const forbiddenStudent = await regenTool.execute(
      { target: "student", studentId: "64-99999" },
      { caller: allCallers.advisor },
    );
    expect(forbiddenStudent.ok).toBe(false);
    expect(forbiddenStudent.data).toBeUndefined();
  });

  it("suggests /insights only for staff roles and never for students", () => {
    const query = "show academic insights, gpa trend, probation trend, and at-risk recommendations";
    for (const staffRole of ["advisor", "coordinator", "administrator"] as const) {
      const pages = selectSuggestedPages({
        role: staffRole,
        query,
        workflowIds: [],
        toolNames: ["get_insights_summary"],
      });
      expect(
        pages.some((p) => p.to === "/insights"),
        `expected /insights for ${staffRole}`,
      ).toBe(true);
    }

    for (const studentRole of ["normal-student", "advising-student"] as const) {
      const pages = selectSuggestedPages({
        role: studentRole,
        query,
        workflowIds: [],
        toolNames: ["get_my_term_recommendation"],
      });
      expect(
        pages.some((p) => p.to === "/insights"),
        `must never suggest /insights for ${studentRole}`,
      ).toBe(false);
    }
  });

  it("includes freshness disclosure, staleness regeneration, advisory-only, and scope rules in the system prompt", () => {
    const prompt = buildChronosSystemPrompt({
      caller: allCallers.advisor,
      retrievedContext: "",
    });
    expect(prompt).toContain("## Academic Insights & Freshness Rules");
    expect(prompt).toContain("generatedAt");
    expect(prompt).toContain("isStale");
    expect(prompt).toContain("regenerate_insights_analysis");
    expect(prompt).toMatch(/never regenerate silently/i);
    expect(prompt).toMatch(/advisory only/i);
  });
});
