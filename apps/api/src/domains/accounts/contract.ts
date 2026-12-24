import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { roles } from "./policy.js";
import { registerAuthOpenApi } from "./auth-contract.js";
import { scheduleSummarySchema } from "../schedules/contract.js";
import { json, accountErrorResponses as errors } from "./contract-responses.js";

export { roles } from "./policy.js";

export { emailSchema, loginSchema, resetSchema } from "./auth-contract.js";

export const sessionSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.email(),
    role: z.enum(roles),
    clubHead: z.object({ clubName: z.string(), clubId: z.string() }).nullable().optional(),
  }),
});
export const advisingReasons = [
  "probation",
  "failed-courses",
  "unattended-courses",
  "undeclared-major",
  "transfer",
] as const;
export type AdvisingReason = (typeof advisingReasons)[number];
const identityFields = { id: z.string(), fullName: z.string(), email: z.email() };
const studentTypeSchema = z.enum(["normal-student", "advising-student"]);
const academicStandingSchema = z.enum(["good-academic-standing", "probation"]).nullable();
const advisorSchema = z.object(identityFields).nullable();
const profileAdvisorSchema = z.object({ fullName: z.string(), email: z.email() }).nullable();
const academicFields = {
  studentId: z.string().nullable(),
  major: z.string().nullable(),
  currentSemester: z.number().int().positive().nullable(),
  academicStanding: academicStandingSchema,
};
const studentFields = {
  studentType: studentTypeSchema,
  ...academicFields,
  assignedAdvisor: advisorSchema,
  schedule: scheduleSummarySchema,
};
const creditHourAllowanceSchema = z
  .object({
    standardHours: z.number().int().positive(),
    allowedHours: z.number().int().positive(),
    reductionPercent: z.union([z.literal(0), z.literal(25)]),
  })
  .nullable();
const bachelorProjectEligibilitySchema = z
  .object({
    eligible: z.boolean(),
    failedCourses: z.array(z.string()),
    missingCourses: z.array(z.string()),
    englishComplete: z.boolean(),
  })
  .nullable();
export const profileSchema = z.object({
  ...identityFields,
  role: z.enum(roles),
  student: z
    .object({
      ...studentFields,
      assignedAdvisor: profileAdvisorSchema,
      faculty: z.string().nullable(),
    })
    .nullable(),
});
export const rosterStudentSchema = z.object({
  ...identityFields,
  ...studentFields,
  academicStanding: academicStandingSchema.optional(),
  accountStatus: z.enum(["active", "inactive"]),
});
export const accountStatusUpdateSchema = z.object({
  active: z.boolean(),
});
export const accountStatusSchema = z.object({
  ...identityFields,
  role: z.enum(roles),
  accountStatus: z.enum(["active", "inactive"]),
});
export const rosterSchema = z.array(rosterStudentSchema);
export const rosterQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  q: z.string().trim().max(100).optional(),
  studentType: studentTypeSchema.optional(),
  assignedAdvisor: z.string().trim().max(100).optional(),
  major: z.string().trim().max(100).optional(),
  currentSemester: z.coerce.number().int().positive().optional(),
  academicStanding: z.enum(["good-academic-standing", "probation"]).optional(),
  workflowStatus: z.string().trim().max(100).optional(),
  blockingStep: z.string().trim().max(100).optional(),
  accountStatus: z.enum(["active", "inactive"]).optional(),
});
export const advisorEmailSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
});
export const addedAdvisorSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  email: z.email(),
});
export const advisorCandidateSchema = z.object({
  fullName: z.string(),
});
export const advisorAssignmentRequestSchema = z.object({
  advisorId: z
    .string()
    .trim()
    .min(1)
    .refine((advisorId) => /^[a-f\d]{24}$/i.test(advisorId), "Select a valid advisor."),
});
export const advisorHistoryEntrySchema = z.object({
  advisorId: z.string(),
  changedAt: z.iso.datetime(),
});
export const advisorOptionsSchema = z.array(z.object(identityFields));
export const eligibleCourseSchema = z.object({
  code: z.string(),
  name: z.string(),
  creditHours: z.number().nullable(),
});
export const eligibleCoursesSchema = z.array(eligibleCourseSchema);
export const advisorAssignmentResponseSchema = z.object({
  studentId: z.string(),
  assignedAdvisor: z.object(identityFields),
  advisorHistory: z.array(advisorHistoryEntrySchema),
});
export const studentDetailsSchema = z.object({
  ...identityFields,
  ...studentFields,
  accountStatus: z.enum(["active", "inactive"]),
  faculty: z.string().nullable(),
  gpa: z.number().nullable(),
  studyGroup: z.string().nullable(),
  enrollmentStatus: z.enum(["active", "inactive"]).nullable(),
  advisingReasons: z.array(z.string()),
  creditHourAllowance: creditHourAllowanceSchema,
  bachelorProjectEligibility: bachelorProjectEligibilitySchema,
});

export function registerAccountsOpenApi(registry: OpenAPIRegistry) {
  registry.registerPath({
    method: "get",
    path: "/api/accounts/advisors/lookup",
    tags: ["Accounts"],
    summary: "Look up an advisor candidate by university email",
    request: { query: advisorEmailSchema },
    responses: {
      200: { description: "Advisor candidate", content: json(advisorCandidateSchema) },
      404: { description: "Account not found" },
      ...errors,
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/accounts/profile",
    summary: "Role-specific profile of the current account only",
    responses: { 200: { description: "Own profile", content: json(profileSchema) }, ...errors },
  });
  registry.registerPath({
    method: "get",
    path: "/api/accounts/session",
    summary: "Current active authenticated account",
    responses: {
      200: { description: "Authenticated account", content: json(sessionSchema) },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/accounts/students",
    summary: "List students and workflow status (Advisors: advising students only)",
    request: { query: rosterQuerySchema },
    responses: {
      200: { description: "List of students", content: json(rosterSchema) },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/accounts/students/{id}",
    summary: "Detailed student record (Advisors: advising students only)",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Student details", content: json(studentDetailsSchema) },
      404: { description: "Student not found" },
      ...errors,
    },
  });
  registry.registerPath({
    method: "patch",
    path: "/api/accounts/users/{id}/status",
    summary: "Activate or deactivate a user account (Administrator only)",
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(accountStatusUpdateSchema) },
    },
    responses: {
      200: { description: "Updated account status", content: json(accountStatusSchema) },
      404: { description: "User not found" },
      ...errors,
    },
  });
  registerAuthOpenApi(registry);

  registry.registerPath({
    method: "get",
    path: "/api/accounts/advisors/options",
    tags: ["Accounts"],
    summary: "List active advisors for coordinator assignment",
    responses: {
      200: { description: "Active advisors", content: json(advisorOptionsSchema) },
      ...errors,
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/accounts/advisors",
    tags: ["Accounts"],
    summary: "Add an advisor using their university email",
    request: {
      body: {
        content: json(advisorEmailSchema),
      },
    },
    responses: {
      201: {
        description: "Advisor added successfully",
        content: json(addedAdvisorSchema),
      },
      ...errors,
    },
  });

  registry.registerPath({
    method: "patch",
    path: "/api/accounts/students/{id}/advisor",
    tags: ["Accounts"],
    summary: "Assign or reassign the advisor for an advising student",
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(advisorAssignmentRequestSchema) },
    },
    responses: {
      200: {
        description: "Advisor assignment updated",
        content: json(advisorAssignmentResponseSchema),
      },
      404: { description: "Student or active advisor not found" },
      409: { description: "Advisor assignment changed concurrently" },
      ...errors,
    },
  });

  registry.registerPath({
    method: "delete",
    path: "/api/accounts/advisors",
    tags: ["Accounts"],
    summary: "Remove an advisor using their university email",
    request: {
      body: { content: json(advisorEmailSchema) },
    },
    responses: {
      200: {
        description: "Advisor removed successfully",
        content: json(addedAdvisorSchema),
      },
      ...errors,
    },
  });
}

export const recordAcademicStandingSchema = z.object({
  studentUserId: z.string().min(1),
  academicTermId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid academic term ID"),
  academicStanding: z.enum(["good-academic-standing", "probation"]),
});
