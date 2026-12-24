import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import express from "express";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { createChronosMcpTools } from "./tools/mcp-tools.js";

const student = {
  id: "student-1",
  name: "Salma",
  email: "salma@student.chronos.example",
  role: "normal-student",
  active: true,
};
const advisingStudent = {
  id: "advising-student-1",
  name: "Youssef",
  email: "youssef@student.chronos.example",
  role: "advising-student",
  active: true,
};
const advisor = {
  id: "advisor-1",
  name: "Dr. Karim",
  email: "karim@chronos.example",
  role: "advisor",
  active: true,
};
const coordinator = {
  id: "coordinator-1",
  name: "Hoda",
  email: "hoda@chronos.example",
  role: "coordinator",
  active: true,
};
const administrator = {
  id: "admin-1",
  name: "Mona",
  email: "mona@chronos.example",
  role: "administrator",
  active: true,
};

describe("Chronos MCP over Streamable HTTP", () => {
  const clients: Client[] = [];
  const getOwnProfile = vi.fn();
  let server: ReturnType<typeof createServer>;
  let endpoint: URL;
  let studentSessionActive: boolean;

  beforeEach(async () => {
    studentSessionActive = true;
    getOwnProfile.mockReset().mockImplementation(async ({ id }) => ({ id }));
    const auth = {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          switch (headers.get("cookie")) {
            case "session=student":
              return studentSessionActive ? { user: student } : null;
            case "session=advising-student":
              return { user: advisingStudent };
            case "session=advisor":
              return { user: advisor };
            case "session=coordinator":
              return { user: coordinator };
            case "session=administrator":
              return { user: administrator };
            case "session=inactive":
              return { user: { ...student, active: false } };
            default:
              return null;
          }
        },
      },
    } as unknown as Auth;

    server = createServer(createApp(auth, { profiles: { getOwnProfile } }));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    endpoint = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/mcp`);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()));
    if (server.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  async function connect(account: string) {
    const client = new Client({ name: "chronos-mcp-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Cookie: `session=${account}` } },
      }),
    );
    return client;
  }

  it("discovers read-only tools by role and executes under each caller's session", async () => {
    const [studentClient, advisingStudentClient, advisorClient, coordinatorClient, adminClient] =
      await Promise.all([
        connect("student"),
        connect("advising-student"),
        connect("advisor"),
        connect("coordinator"),
        connect("administrator"),
      ]);
    expect(studentClient.getServerVersion()?.name).toBe("chronos");
    const [studentList, advisingStudentList, advisorList, coordinatorList, adminList] =
      await Promise.all([
        studentClient.listTools(),
        advisingStudentClient.listTools(),
        advisorClient.listTools(),
        coordinatorClient.listTools(),
        adminClient.listTools(),
      ]);

    const expectedStudentTools = [
      "get_my_course_slots",
      "get_my_profile",
      "get_my_schedule",
      "get_my_term_recommendation",
    ];
    expect(studentList.tools.map(({ name }) => name).sort()).toEqual(expectedStudentTools);
    expect(advisingStudentList.tools.map(({ name }) => name).sort()).toEqual(expectedStudentTools);

    const expectedAdvisorAndCoordinatorTools = [
      "get_insights_summary",
      "get_my_profile",
      "get_student_recommendations",
      "list_courses",
    ];
    expect(advisorList.tools.map(({ name }) => name).sort()).toEqual(
      expectedAdvisorAndCoordinatorTools,
    );
    expect(coordinatorList.tools.map(({ name }) => name).sort()).toEqual(
      expectedAdvisorAndCoordinatorTools,
    );
    expect(adminList.tools.map(({ name }) => name).sort()).toEqual([
      "get_insights_summary",
      "get_my_profile",
      "get_student_recommendations",
      "list_courses",
      "list_offerings",
      "list_terms",
    ]);

    const allDiscoveredTools = [
      ...studentList.tools,
      ...advisingStudentList.tools,
      ...advisorList.tools,
      ...coordinatorList.tools,
      ...adminList.tools,
    ];
    expect(allDiscoveredTools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
    expect(allDiscoveredTools.some((tool) => tool.name === "regenerate_insights_analysis")).toBe(
      false,
    );

    const [studentResult, adminResult] = await Promise.all([
      studentClient.callTool({ name: "get_my_profile" }),
      adminClient.callTool({ name: "get_my_profile" }),
    ]);
    expect(studentResult.structuredContent).toEqual({ data: { id: student.id } });
    expect(adminResult.structuredContent).toEqual({ data: { id: administrator.id } });
    expect(getOwnProfile).toHaveBeenCalledWith(student);
    expect(getOwnProfile).toHaveBeenCalledWith(administrator);
  });

  it("rejects hidden, write, generic dispatch, cross-role insights, and invalid tool calls", async () => {
    const [studentClient, advisorClient] = await Promise.all([
      connect("student"),
      connect("advisor"),
    ]);
    for (const name of [
      "list_terms",
      "set_user_account_status",
      "execute_chronos_operation",
      "get_insights_summary",
      "get_student_recommendations",
      "regenerate_insights_analysis",
    ]) {
      expect(await studentClient.callTool({ name })).toMatchObject({ isError: true });
    }
    for (const name of ["get_my_term_recommendation", "regenerate_insights_analysis"]) {
      expect(await advisorClient.callTool({ name })).toMatchObject({ isError: true });
    }
    expect(
      await advisorClient.callTool({
        name: "get_student_recommendations",
        arguments: { studentId: 123 },
      }),
    ).toMatchObject({ isError: true });
    expect(
      await advisorClient.callTool({
        name: "get_insights_summary",
        arguments: { unknownFilter: "bad" },
      }),
    ).toMatchObject({ isError: true });
    expect(
      await studentClient.callTool({ name: "get_my_course_slots", arguments: { courseCode: 123 } }),
    ).toMatchObject({ isError: true });
    expect(
      await studentClient.callTool({ name: "get_my_profile", arguments: { id: administrator.id } }),
    ).toMatchObject({ isError: true });
    expect(getOwnProfile).not.toHaveBeenCalled();
  });

  it("enforces role boundaries and returns freshness metadata when executing insights MCP tools", async () => {
    const app = express();
    app.use(express.json());
    app.get("/api/insights/trends", (_req, res) => {
      res.json({
        scope: {
          role: "advisor",
          scopeType: "advisor-assigned",
          label: "Your assigned students",
          studentCount: 1,
          totalScopeStudentCount: 1,
          filters: { major: null, semester: null, studentType: null, academicTermId: null },
          termCount: 1,
          termsCovered: [],
        },
        gpaTrend: [],
        summaries: [],
        latestRecordAt: "2026-12-10T00:00:00.000Z",
      });
    });
    app.get("/api/insights/group-analysis", (_req, res) => {
      res.json({
        scope: {
          role: "advisor",
          scopeType: "advisor-assigned",
          label: "Your assigned students",
          studentCount: 1,
          filters: { major: null, semester: null, studentType: null, academicTermId: null },
        },
        canRegenerate: true,
        analysis: {
          summary: "Cached group summary.",
          conclusions: [],
          recommendedActions: [],
          scopeKey: "advisor:advisor-1|major=*|semester=*|studentType=*|term=*",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-09T09:00:00.000Z",
          latestRecordAt: "2026-12-10T00:00:00.000Z",
          isStale: true,
          staleReason: "Grades updated.",
          advisoryNotice: "AI-generated advisory guidance.",
        },
      });
    });
    app.get("/api/insights/students/:studentId/recommendations", (req, res) => {
      if (req.params.studentId === "64-99999") {
        res.status(403).json({ message: "Forbidden." });
        return;
      }
      res.json({
        student: { id: "stu-1", studentId: req.params.studentId, fullName: "Assigned" },
        canRegenerate: true,
        rulesContext: { workflowStatus: "awaiting-advisor", blockingStep: null },
        recommendation: {
          assessment: "On track.",
          nextSteps: [],
          scopeKey: "advisor:advisor-1|student=stu-1",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-10T10:00:00.000Z",
          latestRecordAt: "2026-12-10T09:00:00.000Z",
          isStale: false,
          staleReason: null,
          advisoryNotice: "AI-generated advisory guidance.",
        },
        semesterHistory: [],
      });
    });
    app.get("/api/insights/me/term-recommendations", (_req, res) => {
      res.json({
        latest: {
          id: "rec-1",
          academicTermId: "507f1f77bcf86cd799439011",
          termName: "Spring 2026",
          academicYear: "2025/2026",
          termSeason: "spring",
          title: "Spring 2026 advice",
          body: "Review eligible courses.",
          steps: [],
          actionUrl: "/schedule",
          model: "gemini-2.5-flash",
          generatedAt: "2026-12-10T08:00:00.000Z",
          latestRecordAt: "2026-12-09T08:00:00.000Z",
          notifiedAt: "2026-12-10T08:00:01.000Z",
          isStale: false,
          advisoryNotice: "AI-generated advisory guidance.",
        },
        history: [],
      });
    });

    const signal = new AbortController().signal;
    const advisorMcp = createChronosMcpTools(
      { id: advisor.id, role: "advisor", email: advisor.email, name: advisor.name },
      { app, requestContext: { cookieHeader: "session=advisor" } },
    );
    const studentMcp = createChronosMcpTools(
      { id: student.id, role: "normal-student", email: student.email, name: student.name },
      { app, requestContext: { cookieHeader: "session=student" } },
    );

    const summaryCall = await advisorMcp.call("get_insights_summary", {}, signal);
    expect(summaryCall.isError).toBeUndefined();
    expect(summaryCall.structuredContent).toMatchObject({
      data: {
        generatedAt: "2026-12-09T09:00:00.000Z",
        isStale: true,
      },
    });

    const assignedCall = await advisorMcp.call(
      "get_student_recommendations",
      { studentId: "64-10002" },
      signal,
    );
    expect(assignedCall.isError).toBeUndefined();
    expect(assignedCall.structuredContent).toMatchObject({
      data: {
        generatedAt: "2026-12-10T10:00:00.000Z",
        isStale: false,
      },
    });

    // Advisor scope denial returns isError and does not leak data
    const unassignedCall = await advisorMcp.call(
      "get_student_recommendations",
      { studentId: "64-99999" },
      signal,
    );
    expect(unassignedCall.isError).toBe(true);
    expect(unassignedCall.structuredContent).toBeUndefined();

    // Student reads own per-semester recommendation
    const studentRecCall = await studentMcp.call("get_my_term_recommendation", {}, signal);
    expect(studentRecCall.isError).toBeUndefined();
    expect(studentRecCall.structuredContent).toMatchObject({
      data: {
        generatedAt: "2026-12-10T08:00:00.000Z",
        isStale: false,
      },
    });
  });

  it("checks authentication on each request and rejects inactive users", async () => {
    await expect(connect("inactive")).rejects.toMatchObject({ code: 401 });
    const client = await connect("student");
    studentSessionActive = false;
    await expect(client.listTools()).rejects.toMatchObject({ code: 401 });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(response.status).toBe(401);
  });

  it("rejects an untrusted Origin and standalone event streams", async () => {
    const headers = { Cookie: "session=student", Accept: "text/event-stream" };
    const untrusted = await fetch(endpoint, {
      headers: { ...headers, Origin: "https://untrusted.example" },
    });
    expect(untrusted.status).toBe(403);
    const stream = await fetch(endpoint, { headers });
    expect(stream.status).toBe(405);
    expect(stream.headers.get("Allow")).toBe("POST");
  });
});
