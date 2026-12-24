import { randomUUID } from "node:crypto";
import type { Express } from "express";
import type {
  AiCaller,
  AiRole,
  AiToolDefinition,
  AiToolExecutionResult,
} from "../../../infrastructure/ai/types.js";
import {
  ADVISORY_NOTICE,
  type CachedGroupAnalysisResponse,
  type InsightsTrendsResponse,
  type MyTermRecommendationsResponse,
  type StudentInsightsResponse,
} from "../../insights/contract.js";
import { dispatchInternalApiRequest, type InternalRequestContext } from "./internal-dispatch.js";
import {
  discoverOperationsForRole,
  findAllowedOperation,
  getChronosOperationCatalog,
} from "./operation-catalog.js";

export interface ToolRegistryDependencies {
  app: Express;
  requestContext: InternalRequestContext;
  lookupWorkflow: (id: number, role: AiRole) => unknown;
}

const ALL_ROLES: readonly AiRole[] = [
  "normal-student",
  "advising-student",
  "advisor",
  "coordinator",
  "administrator",
];
const STUDENTS: readonly AiRole[] = ["normal-student", "advising-student"];
const STAFF: readonly AiRole[] = ["advisor", "coordinator", "administrator"];
const ADVISOR_AND_COORDINATOR: readonly AiRole[] = ["advisor", "coordinator"];
const COORDINATOR_AND_ADMIN: readonly AiRole[] = ["coordinator", "administrator"];
const STUDENTS_AND_ADVISOR: readonly AiRole[] = ["normal-student", "advising-student", "advisor"];

const cairoDateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const cairoTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "Sun 14 Dec, 10:00–11:00" in Cairo time, or null when either instant is invalid. */
function formatCairoInterval(startsAt: unknown, endsAt: unknown): string | null {
  const start = typeof startsAt === "string" ? new Date(startsAt) : null;
  const end = typeof endsAt === "string" ? new Date(endsAt) : null;
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }
  return `${cairoDateTime.format(start)}–${cairoTime.format(end)}`;
}

function pickQuery(
  args: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  const query: Record<string, unknown> = {};
  for (const key of keys) {
    const value = args[key];
    if (value === undefined || value === null || value === "") continue;
    query[key] = value;
  }
  return Object.keys(query).length > 0 ? query : undefined;
}

const ISO_INSTANT_DESCRIPTION =
  "ISO 8601 instant with an offset, e.g. 2026-12-14T10:00:00+02:00 for 10:00 Cairo time.";

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function extractErrorMessage(data: unknown, status: number): string {
  if (data && typeof data === "object" && "message" in data) {
    const msg = (data as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim().length > 0) return msg.trim();
  }
  if (typeof data === "string" && data.trim().length > 0) {
    return data.trim();
  }
  return `Chronos API request failed with HTTP ${status}.`;
}

/** Catalog summary for a concrete method and path, regardless of the caller's role. */
function findOperationSummary(method: string, concretePath: string): string | undefined {
  const pathname = concretePath.split("?")[0]?.replace(/\/+$/, "") ?? "";
  const segments = pathname.split("/").filter(Boolean);
  let best: { summary: string; path: string; staticCount: number } | undefined;
  for (const op of getChronosOperationCatalog()) {
    if (op.method !== method) continue;
    const template = op.path.split("/").filter(Boolean);
    if (template.length !== segments.length) continue;
    if (!template.every((part, i) => part.startsWith("{") || part === segments[i])) continue;
    // Prefer the most specific template, as findAllowedOperation does.
    const staticCount = template.filter((part) => !part.startsWith("{")).length;
    if (!best || staticCount > best.staticCount) {
      best = { summary: op.summary, path: op.path, staticCount };
    }
  }
  // The catalog falls back to "METHOD /path" when OpenAPI has no summary.
  return best && best.summary !== `${method} ${best.path}` ? best.summary : undefined;
}

async function callChronosApi(
  deps: ToolRegistryDependencies,
  options: {
    method: string;
    path: string;
    query?: Record<string, unknown>;
    body?: unknown;
  },
  successSummary: string,
): Promise<AiToolExecutionResult> {
  try {
    const result = await dispatchInternalApiRequest(deps.app, {
      ...options,
      context: deps.requestContext,
    });

    if (result.ok) {
      return {
        ok: true,
        data: result.data,
        summary: successSummary,
      };
    }

    const error = extractErrorMessage(result.data, result.status);
    return {
      ok: false,
      error,
      data: result.data,
      summary: `Failed (${result.status}): ${error}`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal API dispatch failed.";
    return {
      ok: false,
      error: message,
      summary: `Error: ${message}`,
    };
  }
}

function buildAllToolDefinitions(deps: ToolRegistryDependencies): AiToolDefinition[] {
  return [
    // =========================================================================
    // 1. Universal Discovery & Execution Tools (all roles, role-scoped)
    // =========================================================================
    {
      name: "lookup_workflow",
      label: "Check workflow rules",
      description:
        "Look up the academic rules for a Chronos workflow by the workflow ID returned from discover_chronos_operations, including whether the caller's role is permitted and matching API operations.",
      allowedRoles: ALL_ROLES,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          workflowId: {
            type: "integer",
            description: "Internal workflow ID.",
          },
        },
        required: ["workflowId"],
      },
      execute: async (args, context) => {
        const workflowId = asNumber(args.workflowId);
        if (!workflowId || !Number.isInteger(workflowId) || workflowId < 1) {
          return {
            ok: false,
            error: "Please provide a valid positive integer workflowId.",
          };
        }
        const workflow = deps.lookupWorkflow(workflowId, context.caller.role);
        const matchingOperations = discoverOperationsForRole(context.caller.role, {
          workflowId,
          limit: 15,
        }).map((op) => ({
          key: op.key,
          method: op.method,
          path: op.path,
          summary: op.summary,
          mutatesData: op.mutatesData,
          parametersSchema: op.parametersSchema,
          ...(op.requestBodySchema ? { requestBodySchema: op.requestBodySchema } : {}),
        }));

        return {
          ok: true,
          data: {
            workflowId,
            callerRole: context.caller.role,
            workflow,
            matchingOperations,
          },
          summary: `Checked workflow rules (${matchingOperations.length} permitted operations)`,
        };
      },
    },
    {
      name: "discover_chronos_operations",
      label: "Discover Chronos operations",
      description:
        "Search Chronos API operations permitted for the caller's role by task description or workflow ID. Returns exact HTTP method, path template, parameters schema, and request body schema.",
      allowedRoles: ALL_ROLES,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Task description or keywords (e.g. 'create draft schedule', 'extra hours').",
          },
          workflowId: {
            type: "integer",
            description: "Optional workflow ID to filter matching endpoints.",
          },
          limit: {
            type: "integer",
            description: "Maximum number of operations to return (1–25, default 12).",
          },
        },
      },
      execute: async (args, context) => {
        const query = asString(args.query);
        const workflowId = asNumber(args.workflowId);
        const limit = Math.min(25, Math.max(1, asNumber(args.limit) ?? 12));

        const operations = discoverOperationsForRole(context.caller.role, {
          ...(query !== undefined ? { query } : {}),
          ...(workflowId !== undefined ? { workflowId: Math.trunc(workflowId) } : {}),
          limit,
        }).map((op) => ({
          key: op.key,
          method: op.method,
          path: op.path,
          summary: op.summary,
          workflowIds: op.workflowIds,
          mutatesData: op.mutatesData,
          parametersSchema: op.parametersSchema,
          ...(op.requestBodySchema ? { requestBodySchema: op.requestBodySchema } : {}),
        }));

        return {
          ok: true,
          data: {
            callerRole: context.caller.role,
            count: operations.length,
            operations,
          },
          summary: `Found ${operations.length} permitted Chronos operation(s)`,
        };
      },
    },
    {
      name: "execute_chronos_operation",
      label: "Execute Chronos operation",
      description:
        "Execute any allowlisted Chronos API operation permitted for the caller's role. Call discover_chronos_operations first if you are unsure of the exact method, concrete path, query params, or JSON body.",
      allowedRoles: ALL_ROLES,
      mutatesData: true,
      requiresConfirmation: (args) => asString(args.method)?.toUpperCase() !== "GET",
      describeCall: (args) => {
        const method = asString(args.method)?.toUpperCase() ?? "";
        const path = asString(args.path) ?? "";
        return findOperationSummary(method, path) ?? `${method} ${path}`;
      },
      parametersJsonSchema: {
        type: "object",
        properties: {
          method: {
            type: "string",
            enum: ["GET", "POST", "PUT", "PATCH", "DELETE"],
            description: "HTTP method of the Chronos API endpoint.",
          },
          path: {
            type: "string",
            description:
              "Concrete API path starting with /api/ (e.g. '/api/accounts/students/123').",
          },
          query: {
            type: "object",
            description: "Optional query parameters key-value map.",
          },
          body: {
            type: "object",
            description: "Optional JSON request body for POST, PUT, PATCH, or DELETE operations.",
          },
        },
        required: ["method", "path"],
      },
      execute: async (args, context) => {
        const method = asString(args.method)?.toUpperCase();
        const path = asString(args.path);
        if (!method || !path) {
          return {
            ok: false,
            error: "Both method and path are required.",
          };
        }

        const matchedOp = findAllowedOperation(context.caller.role, method, path);
        if (!matchedOp) {
          return {
            ok: false,
            error: `Operation ${method} ${path} is not permitted for role "${context.caller.role}" or does not exist in the Chronos API catalog.`,
            summary: `Blocked: ${method} ${path} not permitted for ${context.caller.role}`,
          };
        }
        // Defense in depth: catalog resolution already filters chatExecutable=false,
        // but never dispatch marketplace (or other) non-chat mutations.
        if (!matchedOp.chatExecutable) {
          return {
            ok: false,
            error: `Operation ${method} ${path} cannot be executed through the chatbot. Use the Chronos application UI instead.`,
            summary: `Blocked: ${method} ${path} is not chatbot-executable`,
          };
        }

        const query = asRecord(args.query);
        return callChronosApi(
          deps,
          {
            method: matchedOp.method,
            path,
            ...(query ? { query } : {}),
            ...(args.body !== undefined ? { body: args.body } : {}),
          },
          `${matchedOp.method} ${path} succeeded`,
        );
      },
    },

    // =========================================================================
    // 2. Curated High-Frequency Direct Tools — All Roles
    // =========================================================================
    {
      name: "get_my_profile",
      label: "Get my profile",
      description: "Retrieve the signed-in user's role-specific profile details.",
      allowedRoles: ALL_ROLES,
      workflowIds: [4, 15],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/accounts/profile" }, "Loaded profile"),
    },
    {
      name: "list_notifications",
      label: "List notifications",
      description: "List the signed-in user's in-app notifications, newest first.",
      allowedRoles: ALL_ROLES,
      workflowIds: [5],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          unreadOnly: {
            type: "boolean",
            description: "If true, return only unread notifications.",
          },
        },
      },
      execute: async (args) => {
        const unreadOnly = asBoolean(args.unreadOnly);
        return callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/notifications",
            ...(unreadOnly !== undefined ? { query: { unreadOnly } } : {}),
          },
          "Loaded notifications",
        );
      },
    },
    {
      name: "mark_notification_read",
      label: "Mark notification read",
      description: "Mark one of the signed-in user's in-app notifications as read.",
      allowedRoles: ALL_ROLES,
      workflowIds: [5],
      mutatesData: true,
      // Marking one of your own notifications read is low-impact; it runs without a prompt.
      requiresConfirmation: () => false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          notificationId: {
            type: "string",
            description: "The ID of the notification to mark as read.",
          },
        },
        required: ["notificationId"],
      },
      execute: async (args) => {
        const notificationId = asString(args.notificationId);
        if (!notificationId) {
          return { ok: false, error: "notificationId is required." };
        }
        return callChronosApi(
          deps,
          {
            method: "PATCH",
            path: `/api/notifications/${encodeURIComponent(notificationId)}/read`,
          },
          `Marked notification ${notificationId} as read`,
        );
      },
    },

    // =========================================================================
    // 3. Students (Normal & Advising)
    // =========================================================================
    {
      name: "get_my_schedule",
      label: "Get my schedule",
      description: "View the signed-in student's current weekly schedule and registered courses.",
      allowedRoles: STUDENTS,
      workflowIds: [31, 32],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/schedules/me" }, "Loaded my schedule"),
    },
    {
      name: "get_my_course_slots",
      label: "Get course slot details",
      description:
        "View the assigned lecture, tutorial, and lab slot details for one of the student's registered courses.",
      allowedRoles: STUDENTS,
      workflowIds: [33],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          courseCode: {
            type: "string",
            description: "Registered course code (e.g. 'CSEN401').",
          },
        },
        required: ["courseCode"],
      },
      execute: async (args) => {
        const courseCode = asString(args.courseCode);
        if (!courseCode) {
          return { ok: false, error: "courseCode is required." };
        }
        return callChronosApi(
          deps,
          {
            method: "GET",
            path: `/api/schedules/my-schedule/courses/${encodeURIComponent(courseCode)}`,
          },
          `Loaded slots for ${courseCode}`,
        );
      },
    },
    {
      name: "get_google_calendar_status",
      label: "Get Google Calendar status",
      description: "Check the signed-in student's Google Calendar connection and sync status.",
      allowedRoles: STUDENTS,
      workflowIds: [116],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/calendar/google/status" },
          "Loaded Google Calendar status",
        ),
    },

    // =========================================================================
    // 4. Normal Students
    // =========================================================================
    {
      name: "list_swap_destinations",
      label: "List swap destinations",
      description:
        "View eligible destination group numbers and complete weekly schedules for a whole-schedule swap.",
      allowedRoles: ["normal-student"],
      workflowIds: [34],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/requests/swap-destinations" },
          "Loaded swap destinations",
        ),
    },
    {
      name: "list_my_swap_requests",
      label: "List my swap requests",
      description:
        "View the signed-in normal student's submitted and completed whole-schedule swap requests.",
      allowedRoles: ["normal-student"],
      workflowIds: [38],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/requests/swap-requests/mine" },
          "Loaded my swap requests",
        ),
    },
    {
      name: "list_eligible_swap_requests",
      label: "List eligible swap requests",
      description:
        "View anonymous open whole-schedule swap requests the signed-in normal student is eligible to complete.",
      allowedRoles: ["normal-student"],
      workflowIds: [36],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/requests/swap-requests/eligible" },
          "Loaded eligible swap requests",
        ),
    },

    // =========================================================================
    // 5. Advising Students
    // =========================================================================
    {
      name: "get_my_academic_history",
      label: "Get my academic history",
      description:
        "View the signed-in advising student's academic history (completed, failed, and unattended courses).",
      allowedRoles: ["advising-student"],
      workflowIds: [54],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async (_args, context) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: `/api/advising/academic-history/${encodeURIComponent(context.caller.id)}`,
          },
          "Loaded my academic history",
        ),
    },
    {
      name: "get_my_transcript",
      label: "Get my transcript",
      description:
        "List attended academic years or view recorded course and makeup results for a specific academic year.",
      allowedRoles: ["advising-student"],
      workflowIds: [55],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          academicYear: {
            type: "string",
            description:
              "Optional academic year (e.g. '2025/2026'). If omitted, returns the list of attended academic years.",
          },
        },
      },
      execute: async (args) => {
        const academicYear = asString(args.academicYear);
        if (!academicYear) {
          return callChronosApi(
            deps,
            { method: "GET", path: "/api/transcripts/me/academic-years" },
            "Loaded attended academic years",
          );
        }
        return callChronosApi(
          deps,
          { method: "GET", path: "/api/transcripts/me", query: { academicYear } },
          `Loaded transcript for ${academicYear}`,
        );
      },
    },
    {
      name: "get_my_scheduling_preferences",
      label: "Get my scheduling preferences",
      description:
        "Read the signed-in advising student's current-term ranked scheduling preferences.",
      allowedRoles: ["advising-student"],
      workflowIds: [57],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/advising/preferences" },
          "Loaded scheduling preferences",
        ),
    },
    {
      name: "save_my_scheduling_preferences",
      label: "Save my scheduling preferences",
      description:
        "Submit or update the signed-in advising student's ranked scheduling preferences before the advising deadline.",
      allowedRoles: ["advising-student"],
      workflowIds: [57],
      mutatesData: true,
      describeCall: () => "Save your ranked scheduling preferences",
      parametersJsonSchema: {
        type: "object",
        properties: {
          preferences: {
            type: "object",
            description:
              "The scheduling preferences payload matching PUT /api/advising/preferences.",
          },
        },
        required: ["preferences"],
      },
      execute: async (args) => {
        const body = asRecord(args.preferences) ?? args;
        return callChronosApi(
          deps,
          { method: "PUT", path: "/api/advising/preferences", body },
          "Saved scheduling preferences",
        );
      },
    },
    {
      name: "get_my_wallet",
      label: "Get my wallet",
      description:
        "View the signed-in advising student's wallet balance and wallet transaction history.",
      allowedRoles: ["advising-student"],
      workflowIds: [89],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/finance/wallet" }, "Loaded wallet"),
    },
    {
      name: "list_my_slot_change_requests",
      label: "List my slot-change requests",
      description:
        "View the signed-in advising student's slot-change requests, statuses, and staff responses.",
      allowedRoles: ["advising-student"],
      workflowIds: [41],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/requests/slot-change-requests/mine" },
          "Loaded my slot-change requests",
        ),
    },
    {
      name: "get_my_graduation_plan",
      label: "Get my graduation plan",
      description:
        "View the signed-in advising student's accepted graduation plan (null if not yet accepted by the Coordinator).",
      allowedRoles: ["advising-student"],
      workflowIds: [114],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async (_args, context) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: `/api/graduation/students/${encodeURIComponent(context.caller.id)}/plan`,
          },
          "Loaded my graduation plan",
        ),
    },

    // =========================================================================
    // 6. Staff (Advisor, Coordinator, Administrator)
    // =========================================================================
    {
      name: "list_or_search_students",
      label: "List or search students",
      description:
        "List, search, or filter students and their workflow status (Advisors see advising students only).",
      allowedRoles: STAFF,
      workflowIds: [6, 7, 8],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          search: {
            type: "string",
            description: "Search by student ID, full name, or university email.",
          },
          studentType: {
            type: "string",
            enum: ["normal-student", "advising-student"],
            description: "Filter by student type.",
          },
          advisorId: { type: "string", description: "Filter by assigned advisor ID." },
          major: { type: "string", description: "Filter by major." },
          semester: { type: "integer", description: "Filter by current semester." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/accounts/students",
            query: {
              search: asString(args.search),
              studentType: asString(args.studentType),
              advisorId: asString(args.advisorId),
              major: asString(args.major),
              semester: asNumber(args.semester),
            },
          },
          "Loaded students",
        ),
    },
    {
      name: "get_student_details",
      label: "Get student details",
      description:
        "View detailed record for a specific student (Advisors may view advising students only).",
      allowedRoles: STAFF,
      workflowIds: [9],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          studentId: { type: "string", description: "The student's user ID." },
        },
        required: ["studentId"],
      },
      execute: async (args) => {
        const studentId = asString(args.studentId);
        if (!studentId) return { ok: false, error: "studentId is required." };
        return callChronosApi(
          deps,
          { method: "GET", path: `/api/accounts/students/${encodeURIComponent(studentId)}` },
          `Loaded student ${studentId}`,
        );
      },
    },
    {
      name: "get_student_schedule",
      label: "Get student schedule",
      description: "View an authorized student's current weekly schedule.",
      allowedRoles: STAFF,
      workflowIds: [31, 62],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          studentId: { type: "string", description: "The student's user ID." },
        },
        required: ["studentId"],
      },
      execute: async (args) => {
        const studentId = asString(args.studentId);
        if (!studentId) return { ok: false, error: "studentId is required." };
        return callChronosApi(
          deps,
          { method: "GET", path: `/api/schedules/students/${encodeURIComponent(studentId)}` },
          `Loaded schedule for student ${studentId}`,
        );
      },
    },
    {
      name: "list_courses",
      label: "List courses",
      description: "List or search courses in the Chronos course catalogue.",
      allowedRoles: STAFF,
      workflowIds: [19],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          search: {
            type: "string",
            description: "Optional search string for course code or name.",
          },
          type: { type: "string", description: "Optional course type filter." },
          season: { type: "string", description: "Optional offering season filter." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/courses",
            query: {
              search: asString(args.search),
              type: asString(args.type),
              season: asString(args.season),
            },
          },
          "Loaded course catalogue",
        ),
    },
    {
      name: "list_terms",
      label: "List academic terms",
      description:
        "List academic terms with registration and advising-season dates (Administrator only).",
      allowedRoles: ["administrator"],
      workflowIds: [16, 17],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/terms" }, "Loaded academic terms"),
    },
    {
      name: "list_offerings",
      label: "List course offerings",
      description:
        "List course offerings for one academic term (Administrator only). Get the term ID from list_terms.",
      allowedRoles: ["administrator"],
      workflowIds: [23],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          academicTermId: {
            type: "string",
            description: "Academic term ID returned by list_terms.",
          },
        },
        required: ["academicTermId"],
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/offerings",
            query: { academicTermId: asString(args.academicTermId) },
          },
          "Loaded course offerings",
        ),
    },

    // =========================================================================
    // 7. Advisor & Coordinator
    // =========================================================================
    {
      name: "list_slot_change_requests",
      label: "List slot-change requests",
      description:
        "Search and filter advising-student slot-change requests (Advisor: assigned students; Coordinator: system-wide).",
      allowedRoles: ADVISOR_AND_COORDINATOR,
      workflowIds: [43, 44, 45],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          search: { type: "string", description: "Search by student ID, name, or course." },
          status: { type: "string", description: "Filter by request status." },
          advisorId: { type: "string", description: "Filter by advisor ID." },
          courseCode: { type: "string", description: "Filter by course code." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/requests/slot-change-requests",
            query: {
              search: asString(args.search),
              status: asString(args.status),
              advisorId: asString(args.advisorId),
              courseCode: asString(args.courseCode),
            },
          },
          "Loaded slot-change requests",
        ),
    },
    {
      name: "list_graduation_plans",
      label: "List graduation plans",
      description:
        "List, search, and filter graduation plans visible to the Advisor or Coordinator.",
      allowedRoles: ADVISOR_AND_COORDINATOR,
      workflowIds: [110, 111, 112],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          status: { type: "string", description: "Filter by plan status." },
          advisorId: { type: "string", description: "Filter by creating advisor ID." },
          search: { type: "string", description: "Search by student ID or advisor name/email." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/graduation/plans",
            query: {
              status: asString(args.status),
              advisorId: asString(args.advisorId),
              search: asString(args.search),
            },
          },
          "Loaded graduation plans",
        ),
    },

    // =========================================================================
    // 8. Coordinator
    // =========================================================================
    {
      name: "list_pending_work",
      label: "List pending work",
      description:
        "View the Coordinator pending-work dashboard showing every student's workflow status and blockers.",
      allowedRoles: ["coordinator"],
      workflowIds: [122],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/schedules/pending-work" },
          "Loaded Coordinator pending work",
        ),
    },
    {
      name: "list_extra_hours_requests",
      label: "List extra-hours requests",
      description: "List, search, and filter all extra credit hours requests as Coordinator.",
      allowedRoles: ["coordinator"],
      workflowIds: [84, 85, 86],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          studentId: { type: "string", description: "Optional student ID search filter." },
          advisorId: { type: "string", description: "Optional requesting advisor ID filter." },
          decision: { type: "string", description: "Optional Coordinator decision filter." },
          settlementStatus: { type: "string", description: "Optional settlement status filter." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/finance/extra-hours",
            query: {
              studentId: asString(args.studentId),
              advisorId: asString(args.advisorId),
              decision: asString(args.decision),
              settlementStatus: asString(args.settlementStatus),
            },
          },
          "Loaded extra-hours requests",
        ),
    },

    // =========================================================================
    // 9. Coordinator & Administrator
    // =========================================================================
    {
      name: "list_schedule_history",
      label: "List schedule activity history",
      description: "View, search, and filter schedule processing and reopening history.",
      allowedRoles: COORDINATOR_AND_ADMIN,
      workflowIds: [123, 124, 125],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          search: { type: "string", description: "Search by student ID or staff member." },
          actionType: { type: "string", description: "Filter by action type." },
          from: { type: "string", description: "Optional start date filter (ISO)." },
          to: { type: "string", description: "Optional end date filter (ISO)." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/schedules/history",
            query: {
              search: asString(args.search),
              actionType: asString(args.actionType),
              from: asString(args.from),
              to: asString(args.to),
            },
          },
          "Loaded schedule activity history",
        ),
    },
    {
      name: "list_financial_records",
      label: "List financial records",
      description:
        "List, search, and filter extra-hours financial records (Coordinator or Administrator).",
      allowedRoles: COORDINATOR_AND_ADMIN,
      workflowIds: [98, 99, 100],
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          search: {
            type: "string",
            description: "Search by student ID, request ID, or transaction.",
          },
          settlementOption: { type: "string", description: "Filter by settlement option." },
          status: { type: "string", description: "Filter by financial status." },
          from: { type: "string", description: "Optional start date filter." },
          to: { type: "string", description: "Optional end date filter." },
        },
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/finance/extra-hours/financial-records",
            query: {
              search: asString(args.search),
              settlementOption: asString(args.settlementOption),
              status: asString(args.status),
              from: asString(args.from),
              to: asString(args.to),
            },
          },
          "Loaded financial records",
        ),
    },

    // =========================================================================
    // 10. Rooms, lecture halls, advisor events and clubs
    // =========================================================================
    {
      name: "find_available_rooms",
      label: "Find available rooms",
      description:
        "Search bookable ordinary rooms with free intervals on a Cairo date. Results are advisory and do not hold a room; booking rechecks availability.",
      allowedRoles: STUDENTS_AND_ADVISOR,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          date: { type: "string", description: "Cairo date in YYYY-MM-DD format." },
          durationMinutes: {
            type: "number",
            description: "Booking length in minutes (policy default: 30-minute steps, max 120).",
          },
          attendance: { type: "number", description: "Number of people attending." },
          facilities: {
            type: "array",
            items: { type: "string" },
            description: "Required facilities, e.g. Projector or Whiteboard.",
          },
        },
        required: ["date"],
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "GET",
            path: "/api/rooms/availability",
            query: pickQuery(args, ["date", "durationMinutes", "attendance", "facilities"]) ?? {},
          },
          "Loaded available rooms",
        ),
    },
    {
      name: "list_my_room_reservations",
      label: "List my room reservations",
      description:
        "List the signed-in student's or advisor's own room reservations, including confirmed hall bookings.",
      allowedRoles: STUDENTS_AND_ADVISOR,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          view: {
            type: "string",
            enum: ["upcoming", "history", "all"],
            description: "Upcoming (default), past and cancelled history, or all.",
          },
          dateFrom: { type: "string", description: "Optional Cairo start date (YYYY-MM-DD)." },
          dateTo: { type: "string", description: "Optional Cairo end date (YYYY-MM-DD)." },
        },
      },
      execute: async (args) => {
        const query = pickQuery(args, ["view", "dateFrom", "dateTo"]);
        return callChronosApi(
          deps,
          { method: "GET", path: "/api/rooms/reservations", ...(query ? { query } : {}) },
          "Loaded your room reservations",
        );
      },
    },
    {
      name: "reserve_room",
      label: "Reserve a room",
      description:
        "Book an ordinary room for the signed-in student or advisor. Use a roomId and free interval from find_available_rooms. Confirms instantly when booking limits and availability allow.",
      allowedRoles: STUDENTS_AND_ADVISOR,
      mutatesData: true,
      describeCall: (args) => {
        const room = asString(args.roomCode) ?? "the selected room";
        const when = formatCairoInterval(args.startsAt, args.endsAt);
        const attendance = asNumber(args.attendance);
        const purpose = asString(args.purpose);
        return [
          `Reserve ${room}`,
          when ? ` on ${when} (Cairo)` : "",
          attendance ? ` for ${attendance} ${attendance === 1 ? "person" : "people"}` : "",
          purpose ? ` — ${purpose}` : "",
        ].join("");
      },
      parametersJsonSchema: {
        type: "object",
        properties: {
          roomId: { type: "string", description: "Room ID from find_available_rooms." },
          roomCode: {
            type: "string",
            description: "Room code shown to the user, e.g. C7.201. Used only in the summary.",
          },
          startsAt: { type: "string", description: ISO_INSTANT_DESCRIPTION },
          endsAt: { type: "string", description: ISO_INSTANT_DESCRIPTION },
          purpose: { type: "string", description: "Short purpose of the booking." },
          attendance: { type: "number", description: "Number of people attending." },
        },
        required: ["roomId", "startsAt", "endsAt", "purpose", "attendance"],
      },
      execute: async (args) =>
        callChronosApi(
          deps,
          {
            method: "POST",
            path: "/api/rooms/reservations",
            body: {
              roomId: asString(args.roomId),
              startsAt: asString(args.startsAt),
              endsAt: asString(args.endsAt),
              purpose: asString(args.purpose),
              attendance: asNumber(args.attendance),
              // One key per confirmed run; the booking service deduplicates retries by key.
              requestKey: randomUUID(),
            },
          },
          "Reserved the room",
        ),
    },
    {
      name: "cancel_my_room_reservation",
      label: "Cancel my room reservation",
      description:
        "Cancel one of the signed-in user's own future room reservations. Find the reservationId with list_my_room_reservations.",
      allowedRoles: STUDENTS_AND_ADVISOR,
      mutatesData: true,
      describeCall: (args) => {
        const room = asString(args.roomCode);
        const when = formatCairoInterval(args.startsAt, args.endsAt);
        return [
          "Cancel your reservation",
          room ? ` of ${room}` : "",
          when ? ` on ${when} (Cairo)` : "",
        ].join("");
      },
      parametersJsonSchema: {
        type: "object",
        properties: {
          reservationId: { type: "string", description: "Reservation ID to cancel." },
          reason: { type: "string", description: "Optional cancellation reason." },
          roomCode: { type: "string", description: "Room code, used only in the summary." },
          startsAt: { type: "string", description: "Reservation start, used only in the summary." },
          endsAt: { type: "string", description: "Reservation end, used only in the summary." },
        },
        required: ["reservationId"],
      },
      execute: async (args) => {
        const reservationId = asString(args.reservationId);
        if (!reservationId) return { ok: false, error: "reservationId is required." };
        const reason = asString(args.reason);
        return callChronosApi(
          deps,
          {
            method: "POST",
            path: `/api/rooms/reservations/${encodeURIComponent(reservationId)}/cancel`,
            body: reason ? { reason } : {},
          },
          "Cancelled the reservation",
        );
      },
    },
    {
      name: "list_hall_requests",
      label: "List hall requests",
      description:
        "List lecture-hall requests: the signed-in advisor's or club head's own requests, or the approval queue for coordinators and administrators.",
      allowedRoles: ALL_ROLES,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["all", "pending", "approved", "rejected", "withdrawn", "expired"],
            description: "Filter by request status (default all).",
          },
        },
      },
      execute: async (args) => {
        const query = pickQuery(args, ["status"]);
        return callChronosApi(
          deps,
          { method: "GET", path: "/api/rooms/hall-requests", ...(query ? { query } : {}) },
          "Loaded hall requests",
        );
      },
    },
    {
      name: "list_my_events",
      label: "List my events",
      description:
        "List the signed-in advisor's events with each event's hall booking status and available actions.",
      allowedRoles: ["advisor"],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/events" }, "Loaded your events"),
    },
    {
      name: "get_my_club",
      label: "Get my club",
      description:
        "Show the club the signed-in student heads, if any. Club heads can request lecture halls.",
      allowedRoles: STUDENTS,
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(deps, { method: "GET", path: "/api/clubs/my" }, "Loaded club assignment"),
    },
    {
      name: "list_room_reservations",
      label: "List room reservations",
      description:
        "Staff oversight of all room reservations with organizer details, filtered by status and Cairo dates.",
      allowedRoles: COORDINATOR_AND_ADMIN,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["all", "upcoming", "ongoing", "completed", "cancelled"],
            description: "Filter by reservation status (default all).",
          },
          roomId: { type: "string", description: "Optional room ID." },
          dateFrom: { type: "string", description: "Optional Cairo start date (YYYY-MM-DD)." },
          dateTo: { type: "string", description: "Optional Cairo end date (YYYY-MM-DD)." },
        },
      },
      execute: async (args) => {
        const query = pickQuery(args, ["status", "roomId", "dateFrom", "dateTo"]);
        return callChronosApi(
          deps,
          { method: "GET", path: "/api/rooms/staff/reservations", ...(query ? { query } : {}) },
          "Loaded room reservations",
        );
      },
    },
    {
      name: "list_pending_mandatory_course_removals",
      label: "List pending mandatory-course removals",
      description:
        "List pending mandatory-course removal requests submitted by advisors, awaiting the Coordinator's decision.",
      allowedRoles: ["coordinator"],
      workflowIds: [65],
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () =>
        callChronosApi(
          deps,
          { method: "GET", path: "/api/advising/mandatory-course-removal-requests/pending" },
          "Loaded pending mandatory-course removal requests",
        ),
    },

    // =========================================================================
    // 11. Academic insights and AI recommendations
    // =========================================================================
    {
      name: "get_insights_summary",
      label: "Get academic insights summary",
      description:
        "Read scoped per-term academic trends and the cached AI group analysis for the signed-in staff member (Advisors: assigned students only; Coordinators: all normal and advising students; Administrators: whole university). Always surfaces generatedAt and isStale freshness fields.",
      allowedRoles: STAFF,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          major: {
            type: "string",
            description: "Optional major filter (narrows scope only, e.g. 'CS').",
          },
          semester: {
            type: "integer",
            description: "Optional current semester filter (1–12).",
          },
          studentType: {
            type: "string",
            enum: ["normal-student", "advising-student"],
            description: "Optional student type filter.",
          },
          academicTermId: {
            type: "string",
            description: "Optional 24-character academic term ID filter.",
          },
        },
      },
      execute: async (args) => {
        const major = asString(args.major);
        const semester = asNumber(args.semester);
        const studentType = asString(args.studentType);
        const academicTermId = asString(args.academicTermId);
        const query = pickQuery({ major, semester, studentType, academicTermId }, [
          "major",
          "semester",
          "studentType",
          "academicTermId",
        ]);

        try {
          const [trendsRes, analysisRes] = await Promise.all([
            dispatchInternalApiRequest(deps.app, {
              method: "GET",
              path: "/api/insights/trends",
              ...(query ? { query } : {}),
              context: deps.requestContext,
            }),
            dispatchInternalApiRequest(deps.app, {
              method: "GET",
              path: "/api/insights/group-analysis",
              ...(query ? { query } : {}),
              context: deps.requestContext,
            }),
          ]);

          if (!trendsRes.ok) {
            const error = extractErrorMessage(trendsRes.data, trendsRes.status);
            return {
              ok: false,
              error,
              summary: `Failed (${trendsRes.status}): ${error}`,
            };
          }
          if (!analysisRes.ok) {
            const error = extractErrorMessage(analysisRes.data, analysisRes.status);
            return {
              ok: false,
              error,
              summary: `Failed (${analysisRes.status}): ${error}`,
            };
          }

          const trends = trendsRes.data as Partial<InsightsTrendsResponse> | null;
          const analysisResp = analysisRes.data as Partial<CachedGroupAnalysisResponse> | null;
          const cached = analysisResp?.analysis ?? null;
          const gpaTrend = Array.isArray(trends?.gpaTrend) ? trends.gpaTrend : [];
          const latestGpaTrendPoint =
            gpaTrend.length > 0 ? (gpaTrend[gpaTrend.length - 1] ?? null) : null;

          return {
            ok: true,
            data: {
              scope: trends?.scope ?? analysisResp?.scope ?? null,
              trendsSummary: {
                termCount: trends?.scope?.termCount ?? gpaTrend.length,
                studentCount: trends?.scope?.studentCount ?? analysisResp?.scope?.studentCount ?? 0,
                latestGpaTrendPoint,
                summaries: trends?.summaries ?? [],
                latestRecordAt: trends?.latestRecordAt ?? null,
              },
              cachedAnalysis: cached,
              canRegenerate: analysisResp?.canRegenerate ?? true,
              generatedAt: cached?.generatedAt ?? null,
              isStale: cached?.isStale ?? false,
              staleReason: cached?.staleReason ?? null,
              model: cached?.model ?? null,
              advisoryNotice: cached?.advisoryNotice ?? ADVISORY_NOTICE,
            },
            summary: cached
              ? `Loaded academic insights (${cached.isStale ? "out of date" : "current"}, generated ${cached.generatedAt})`
              : "Loaded academic insights trends (no cached group analysis yet)",
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : "Internal API dispatch failed.";
          return { ok: false, error: message, summary: `Error: ${message}` };
        }
      },
    },
    {
      name: "get_student_recommendations",
      label: "Get student recommendations",
      description:
        "Read a scoped student's academic rule context, cached AI recommendation (with generatedAt and isStale freshness metadata), and per-semester notification history. Advisors may only access students assigned to them.",
      allowedRoles: STAFF,
      mutatesData: false,
      parametersJsonSchema: {
        type: "object",
        properties: {
          studentId: {
            type: "string",
            description: "Student MongoDB user ID or student ID (e.g. '64-10002').",
          },
        },
        required: ["studentId"],
      },
      execute: async (args) => {
        const studentId = asString(args.studentId);
        if (!studentId) {
          return { ok: false, error: "studentId is required." };
        }

        try {
          const res = await dispatchInternalApiRequest(deps.app, {
            method: "GET",
            path: `/api/insights/students/${encodeURIComponent(studentId)}/recommendations`,
            context: deps.requestContext,
          });

          if (!res.ok) {
            const error = extractErrorMessage(res.data, res.status);
            return {
              ok: false,
              error,
              summary: `Failed (${res.status}): ${error}`,
            };
          }

          const payload = res.data as Partial<StudentInsightsResponse> | null;
          const recommendation = payload?.recommendation ?? null;

          return {
            ok: true,
            data: {
              student: payload?.student ?? null,
              canRegenerate: payload?.canRegenerate ?? true,
              rulesContext: payload?.rulesContext ?? null,
              recommendation,
              semesterHistory: payload?.semesterHistory ?? [],
              generatedAt: recommendation?.generatedAt ?? null,
              isStale: recommendation?.isStale ?? false,
              staleReason: recommendation?.staleReason ?? null,
              model: recommendation?.model ?? null,
              advisoryNotice: recommendation?.advisoryNotice ?? ADVISORY_NOTICE,
            },
            summary: recommendation
              ? `Loaded recommendations for student ${studentId} (${recommendation.isStale ? "out of date" : "current"})`
              : `Loaded rule context for student ${studentId} (no cached recommendation yet)`,
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : "Internal API dispatch failed.";
          return { ok: false, error: message, summary: `Error: ${message}` };
        }
      },
    },
    {
      name: "get_my_term_recommendation",
      label: "Get my semester recommendation",
      description:
        "Read the signed-in student's own latest and historical per-semester AI advisory recommendations, including generatedAt and isStale freshness metadata.",
      allowedRoles: STUDENTS,
      mutatesData: false,
      parametersJsonSchema: { type: "object", properties: {} },
      execute: async () => {
        try {
          const res = await dispatchInternalApiRequest(deps.app, {
            method: "GET",
            path: "/api/insights/me/term-recommendations",
            context: deps.requestContext,
          });

          if (!res.ok) {
            const error = extractErrorMessage(res.data, res.status);
            return {
              ok: false,
              error,
              summary: `Failed (${res.status}): ${error}`,
            };
          }

          const payload = res.data as Partial<MyTermRecommendationsResponse> | null;
          const latest = payload?.latest ?? null;
          const history = Array.isArray(payload?.history) ? payload.history : [];

          return {
            ok: true,
            data: {
              latest,
              history,
              generatedAt: latest?.generatedAt ?? null,
              isStale: latest?.isStale ?? false,
              model: latest?.model ?? null,
              advisoryNotice: latest?.advisoryNotice ?? ADVISORY_NOTICE,
            },
            summary: latest
              ? `Loaded semester recommendation for ${latest.termName} (${latest.isStale ? "out of date" : "current"})`
              : "No per-semester recommendation available yet",
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : "Internal API dispatch failed.";
          return { ok: false, error: message, summary: `Error: ${message}` };
        }
      },
    },
    {
      name: "regenerate_insights_analysis",
      label: "Regenerate insights analysis",
      description:
        "Regenerate the cached AI group insights analysis for your current scope/filters or regenerate a scoped student's AI recommendation. Replaces the cached entry and always requires user confirmation before running.",
      allowedRoles: STAFF,
      mutatesData: true,
      requiresConfirmation: () => true,
      describeCall: (args) => {
        const target = asString(args.target);
        if (target === "student") {
          const studentId = asString(args.studentId) ?? "the selected student";
          return `Regenerate AI recommendations for student ${studentId}`;
        }
        const filterParts: string[] = [];
        const major = asString(args.major);
        const semester = asNumber(args.semester);
        const studentType = asString(args.studentType);
        const academicTermId = asString(args.academicTermId);
        if (major) filterParts.push(`major: ${major}`);
        if (semester !== undefined) filterParts.push(`semester: ${semester}`);
        if (studentType) filterParts.push(`studentType: ${studentType}`);
        if (academicTermId) filterParts.push(`term: ${academicTermId}`);
        return filterParts.length > 0
          ? `Regenerate AI group insights analysis for your current scope (${filterParts.join(", ")})`
          : "Regenerate AI group insights analysis for your current scope";
      },
      parametersJsonSchema: {
        type: "object",
        properties: {
          target: {
            type: "string",
            enum: ["group", "student"],
            description:
              "Set to 'group' to regenerate the scoped group analysis, or 'student' to regenerate one student's recommendations.",
          },
          studentId: {
            type: "string",
            description:
              "Required when target is 'student'. Student MongoDB user ID or student ID (e.g. '64-10002').",
          },
          major: {
            type: "string",
            description: "Optional major filter when target is 'group'.",
          },
          semester: {
            type: "integer",
            description: "Optional current semester filter (1–12) when target is 'group'.",
          },
          studentType: {
            type: "string",
            enum: ["normal-student", "advising-student"],
            description: "Optional student type filter when target is 'group'.",
          },
          academicTermId: {
            type: "string",
            description: "Optional 24-character academic term ID filter when target is 'group'.",
          },
        },
        required: ["target"],
      },
      execute: async (args) => {
        const target = asString(args.target);
        if (target !== "group" && target !== "student") {
          return { ok: false, error: "target must be 'group' or 'student'." };
        }

        try {
          if (target === "student") {
            const studentId = asString(args.studentId);
            if (!studentId) {
              return { ok: false, error: "studentId is required when target is 'student'." };
            }
            const res = await dispatchInternalApiRequest(deps.app, {
              method: "POST",
              path: `/api/insights/students/${encodeURIComponent(studentId)}/recommendations/regenerate`,
              context: deps.requestContext,
            });
            if (!res.ok) {
              const error = extractErrorMessage(res.data, res.status);
              return {
                ok: false,
                error,
                summary: `Failed (${res.status}): ${error}`,
              };
            }
            const payload = res.data as Partial<StudentInsightsResponse> | null;
            const recommendation = payload?.recommendation ?? null;
            return {
              ok: true,
              data: {
                target: "student",
                student: payload?.student ?? null,
                rulesContext: payload?.rulesContext ?? null,
                recommendation,
                semesterHistory: payload?.semesterHistory ?? [],
                generatedAt: recommendation?.generatedAt ?? null,
                isStale: recommendation?.isStale ?? false,
                staleReason: recommendation?.staleReason ?? null,
                model: recommendation?.model ?? null,
                advisoryNotice: recommendation?.advisoryNotice ?? ADVISORY_NOTICE,
              },
              summary: `Regenerated AI recommendations for student ${studentId}`,
            };
          }

          const body: Record<string, unknown> = {};
          const major = asString(args.major);
          const semester = asNumber(args.semester);
          const studentType = asString(args.studentType);
          const academicTermId = asString(args.academicTermId);
          if (major !== undefined) body.major = major;
          if (semester !== undefined) body.semester = semester;
          if (studentType !== undefined) body.studentType = studentType;
          if (academicTermId !== undefined) body.academicTermId = academicTermId;

          const res = await dispatchInternalApiRequest(deps.app, {
            method: "POST",
            path: "/api/insights/group-analysis/regenerate",
            body,
            context: deps.requestContext,
          });
          if (!res.ok) {
            const error = extractErrorMessage(res.data, res.status);
            return {
              ok: false,
              error,
              summary: `Failed (${res.status}): ${error}`,
            };
          }
          const payload = res.data as Partial<CachedGroupAnalysisResponse> | null;
          const analysis = payload?.analysis ?? null;
          return {
            ok: true,
            data: {
              target: "group",
              scope: payload?.scope ?? null,
              analysis,
              generatedAt: analysis?.generatedAt ?? null,
              isStale: analysis?.isStale ?? false,
              staleReason: analysis?.staleReason ?? null,
              model: analysis?.model ?? null,
              advisoryNotice: analysis?.advisoryNotice ?? ADVISORY_NOTICE,
            },
            summary: "Regenerated AI group insights analysis",
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : "Internal API dispatch failed.";
          return { ok: false, error: message, summary: `Error: ${message}` };
        }
      },
    },

    // =========================================================================
    // 12. Administrator
    // =========================================================================
    {
      name: "set_user_account_status",
      label: "Set user account status",
      description: "Activate or deactivate a user account (Administrator only).",
      allowedRoles: ["administrator"],
      workflowIds: [10],
      mutatesData: true,
      describeCall: (args) => {
        const userId = asString(args.userId) ?? "the selected user";
        return `${asBoolean(args.active) ? "Activate" : "Deactivate"} the account of user ${userId}`;
      },
      parametersJsonSchema: {
        type: "object",
        properties: {
          userId: { type: "string", description: "Target user account ID." },
          active: {
            type: "boolean",
            description: "True to activate the account, false to deactivate it.",
          },
        },
        required: ["userId", "active"],
      },
      execute: async (args) => {
        const userId = asString(args.userId);
        const active = asBoolean(args.active);
        if (!userId || active === undefined) {
          return { ok: false, error: "Both userId and boolean active are required." };
        }
        return callChronosApi(
          deps,
          {
            method: "PATCH",
            path: `/api/accounts/users/${encodeURIComponent(userId)}/status`,
            body: { active },
          },
          `${active ? "Activated" : "Deactivated"} user account ${userId}`,
        );
      },
    },
  ];
}

/**
 * Builds the strictly role-filtered list of AI tools for an authenticated caller.
 */
export function buildToolsForCaller(
  caller: AiCaller,
  deps: ToolRegistryDependencies,
): AiToolDefinition[] {
  return buildAllToolDefinitions(deps).filter((tool) => tool.allowedRoles.includes(caller.role));
}
