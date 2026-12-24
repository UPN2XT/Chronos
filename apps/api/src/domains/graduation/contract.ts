import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { seasons } from "../terms/contract.js";
import { json } from "../accounts/contract-responses.js";

export const planTermInputSchema = z.object({
  termId: z.string().optional().nullable(),
  season: z.enum(seasons),
  academicYear: z
    .string()
    .trim()
    .regex(/^\d{4}\/\d{4}$/, "Academic year must look like 2026/2027."),
  courseCodes: z
    .array(z.string().trim().min(1, "Course code cannot be empty."))
    .min(1, "Each planned term must contain at least one course."),
});
export type PlanTermInput = z.infer<typeof planTermInputSchema>;

export const createGraduationPlanSchema = z.object({
  studentUserId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid student identifier."),
  terms: z
    .array(planTermInputSchema)
    .min(1, "A graduation plan must contain at least one term.")
    .max(
      3,
      "A graduation plan can contain at most three terms (the next Winter, Spring or Summer terms).",
    ),
  exitExamCourseCode: z.string().trim().min(1).optional().nullable(),
  approvedCreditHourLimit: z
    .number()
    .int("Please enter an appropriate credit hour limit.")
    .positive("Please enter an appropriate credit hour limit.")
    .max(
      34,
      "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
    )
    .optional()
    .nullable(),
  // When true, the plan may be saved as a private draft even if
  // some remaining courses are not yet assigned to a term.
  isDraft: z.boolean().optional(),
});
export type CreateGraduationPlanInput = z.infer<typeof createGraduationPlanSchema>;

export const updateGraduationPlanSchema = z.object({
  terms: z
    .array(planTermInputSchema)
    .min(1, "A graduation plan must contain at least one term.")
    .max(
      3,
      "A graduation plan can contain at most three terms (the next Winter, Spring or Summer terms).",
    ),
  exitExamCourseCode: z.string().trim().min(1).optional().nullable(),
  approvedCreditHourLimit: z
    .number()
    .int("Please enter an appropriate credit hour limit.")
    .positive("Please enter an appropriate credit hour limit.")
    .max(
      34,
      "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
    )
    .optional()
    .nullable(),
  // When true, the draft may be updated even if some remaining
  // courses are not yet assigned to a term.
  isDraft: z.boolean().optional(),
});
export type UpdateGraduationPlanInput = z.infer<typeof updateGraduationPlanSchema>;

export const graduationCourseSchema = z.object({
  code: z.string(),
  name: z.string(),
  creditHours: z.number().nullable(),
  prerequisites: z.array(z.string()),
  offeringSeasons: z.array(z.enum(seasons)),
});
export type GraduationCourse = z.infer<typeof graduationCourseSchema>;

export const graduationPlanTermViewSchema = z.object({
  termId: z.string().nullable(),
  season: z.enum(seasons),
  academicYear: z.string(),
  courses: z.array(graduationCourseSchema),
  totalCreditHours: z.number(),
  maxCreditHours: z.number(),
});
export type GraduationPlanTermView = z.infer<typeof graduationPlanTermViewSchema>;

export const graduationPlanViewSchema = z.object({
  id: z.string(),
  studentUserId: z.string(),
  advisorUserId: z.string(),
  status: z.enum(["draft", "submitted", "accepted", "rejected"]),
  terms: z.array(graduationPlanTermViewSchema),
  totalCreditHours: z.number(),
  exitExamCourseCode: z.string().nullable(),
  exitExamCourse: graduationCourseSchema.nullable().optional(),
  responseNote: z.string().nullable(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GraduationPlanView = z.infer<typeof graduationPlanViewSchema>;

export const graduationPlanListItemSchema = z.object({
  id: z.string(),
  studentUserId: z.string(),
  student: z.object({
    fullName: z.string(),
    studentId: z.string().nullable(),
  }),
  advisorUserId: z.string(),
  advisorName: z.string().nullable(),
  status: z.enum(["draft", "submitted", "accepted", "rejected"]),
  totalCreditHours: z.number(),
  termCount: z.number().int().nonnegative(),
  exitExamCourseCode: z.string().nullable(),
  responseNote: z.string().nullable(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type GraduationPlanListItem = z.infer<typeof graduationPlanListItemSchema>;

// An Advisor requests an exit exam for an advising student who
// has exactly one remaining failed course that cannot be repeated before
// graduation. The request identifies the course and explains why it cannot be
// placed in the next Winter, Spring or Summer term.
export const createExitExamRequestSchema = z.object({
  courseCode: z
    .string()
    .trim()
    .min(1, "Identify the failed course to replace with an exit exam.")
    .max(32, "Course code is too long."),
  reason: z
    .string()
    .trim()
    .min(10, "Explain why the course cannot be placed in the next Winter, Spring or Summer term.")
    .max(1000, "Keep the explanation under 1000 characters."),
  // The term rows the advisor is planning against. When provided, eligibility
  // is validated against these rows instead of the full academic term list, so
  // removing a season from the plan (e.g. Spring) can unlock an exit exam for
  // a failed course that can only be taken in that season.
  planTerms: z
    .array(
      z.object({
        season: z.enum(seasons),
        academicYear: z.string().trim().min(1).max(16),
      }),
    )
    .max(10, "Too many plan terms.")
    .optional(),
});
export type CreateExitExamRequestInput = z.infer<typeof createExitExamRequestSchema>;

// A Coordinator approves or rejects a pending exit-exam request
// and provides a response note for the Advisor. Approval allows the course to be
// represented by an exit exam in the graduation plan; rejection requires the
// Advisor to place the course in a valid term before submitting the plan.
export const decideExitExamRequestSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"], { error: "Select approve or reject." }),
  responseNote: z
    .string()
    .trim()
    .min(1, "Enter a response note.")
    .max(500, "Enter a response note of at most 500 characters."),
});
export type DecideExitExamRequestInput = z.infer<typeof decideExitExamRequestSchema>;

export const exitExamRequestViewSchema = z.object({
  id: z.string(),
  studentUserId: z.string(),
  advisorUserId: z.string(),
  courseCode: z.string(),
  course: graduationCourseSchema.nullable(),
  status: z.enum(["pending", "approved", "rejected"]),
  reason: z.string(),
  responseNote: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
});
export type ExitExamRequestView = z.infer<typeof exitExamRequestViewSchema>;

// A Coordinator accepts or rejects a submitted graduation plan
// and provides a response note. Acceptance confirms that the student can
// complete the remaining graduation requirements within one year; rejection
// returns the plan to its creating Advisor as a private draft that can be
// corrected and resubmitted.
export const decideGraduationPlanSchema = z.strictObject({
  decision: z.enum(["accepted", "rejected"], { error: "Select accept or reject." }),
  responseNote: z
    .string()
    .trim()
    .min(1, "Enter a response note.")
    .max(500, "Enter a response note of at most 500 characters."),
});
export type DecideGraduationPlanInput = z.infer<typeof decideGraduationPlanSchema>;

export const graduationPlanContextSchema = z.object({
  student: z.object({
    id: z.string(),
    fullName: z.string(),
    studentId: z.string(),
    advisor: z.object({ id: z.string(), fullName: z.string(), email: z.email() }).nullable(),
    major: z.string().nullable(),
    gpa: z.number().nullable(),
    completedHours: z.number(),
    currentSemester: z.number().int().positive(),
    academicStanding: z.enum(["good-academic-standing", "probation"]).nullable(),
    standardCreditHours: z.number(),
    allowedCreditHours: z.number(),
    reductionPercent: z.number(),
  }),
  remainingCourses: z.array(graduationCourseSchema),
  completedCourses: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      creditHours: z.number().nullable(),
      grade: z.string(),
    }),
  ),
  currentCourses: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      creditHours: z.number().nullable(),
    }),
  ),
  approvedExitExam: z
    .object({
      courseCode: z.string(),
      reason: z.string(),
      decidedAt: z.string().nullable(),
    })
    .nullable(),
  // Remaining courses that have a recorded failed attempt, and
  // whether the student is eligible for an exit-exam request (exactly one failed
  // remaining course that cannot be placed in the next Winter, Spring or Summer
  // term). `exitExamRequest` is the student's latest exit-exam request.
  failedRemainingCourses: z.array(graduationCourseSchema),
  exitExamEligibility: z.object({
    eligible: z.boolean(),
    blockedReason: z.string().nullable(),
    unplaceableReasons: z.array(z.string()),
  }),
  exitExamRequest: exitExamRequestViewSchema.nullable(),
  approvedCreditHourLimit: z.number().nullable(),
  existingPlan: graduationPlanViewSchema.nullable(),
  availableTerms: z.array(
    z.object({
      id: z.string().optional(),
      name: z.string(),
      academicYear: z.string(),
      season: z.enum(seasons),
    }),
  ),
});
export type GraduationPlanContext = z.infer<typeof graduationPlanContextSchema>;

export const graduationPlanStatuses = ["draft", "submitted", "accepted", "rejected"] as const;

// Optional filters for the graduation plan list. A Coordinator
// can narrow the submitted plans by status, Advisor and submission date range.
// An optional search term matches a student ID, an Advisor's
// name or a university email. Private drafts are still excluded because they are
// visible only to their creating Advisor.
export const graduationPlansQuerySchema = z.object({
  status: z.enum(graduationPlanStatuses, "Select a valid plan status.").optional(),
  search: z
    .string("Enter a search term.")
    .trim()
    .min(1, "Enter a search term.")
    .max(120, "Keep the search term under 120 characters.")
    .optional(),
  advisorUserId: z
    .string("Select a valid advisor.")
    .regex(/^[a-f\d]{24}$/i, "Select a valid advisor.")
    .optional(),
  submittedFrom: z
    .string("Enter a valid submission start date.")
    .refine((value) => !Number.isNaN(Date.parse(value)), "Enter a valid submission start date.")
    .optional(),
  submittedTo: z
    .string("Enter a valid submission end date.")
    .refine((value) => !Number.isNaN(Date.parse(value)), "Enter a valid submission end date.")
    .optional(),
});
export type GraduationPlansQuery = z.infer<typeof graduationPlansQuerySchema>;

export function registerGraduationOpenApi(registry: OpenAPIRegistry) {
  const message = json(z.object({ message: z.string() }));

  registry.registerPath({
    method: "get",
    path: "/api/graduation/plans",
    summary:
      "List graduation plans visible to the caller with optional filters and search. An Advisor sees the plans they created, including private drafts. A Coordinator sees every submitted, accepted or rejected plan from all advisors and can filter by status, Advisor and submission date, or search by student ID, Advisor name or university email. Private drafts remain visible only to their creating Advisor.",
    description:
      "Omitted filters match every plan the caller can already see. Filters are combined with AND semantics. The search term matches a student ID, an Advisor's name or a university email (OR semantics within the term).",
    request: { query: graduationPlansQuerySchema },
    responses: {
      200: {
        description: "Graduation plans visible to the caller",
        content: json(z.array(graduationPlanListItemSchema)),
      },
      401: { description: "Unauthenticated" },
      403: { description: "Advisor or Coordinator role required", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/graduation/plans",
    summary:
      "Create a graduation plan for an advising student. Pass isDraft=true to save an unfinished plan as a private draft visible only to this advisor",
    request: { body: { required: true, content: json(createGraduationPlanSchema) } },
    responses: {
      201: {
        description: "Graduation plan created successfully",
        content: json(graduationPlanViewSchema),
      },
      400: { description: "Validation issue with the graduation plan", content: message },
      401: { description: "Unauthenticated" },
      403: { description: "Advisor role required", content: message },
      404: { description: "Student not found or not an advising student", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "put",
    path: "/api/graduation/plans/{planId}",
    summary:
      "Update a graduation plan in draft status created by this advisor. Pass isDraft=true to keep it an unfinished private draft",
    parameters: [
      {
        name: "planId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    request: { body: { required: true, content: json(updateGraduationPlanSchema) } },
    responses: {
      200: {
        description: "Graduation plan updated successfully",
        content: json(graduationPlanViewSchema),
      },
      400: { description: "Validation issue or plan cannot be updated", content: message },
      401: { description: "Unauthenticated" },
      403: {
        description: "Only the creating advisor can update a draft plan",
        content: message,
      },
      404: { description: "Graduation plan not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/graduation/plans/{planId}/submit",
    summary:
      "Submit a finalized graduation plan for the Coordinator's decision. Allowed only when every remaining course is assigned to the next Winter, Spring or Summer term, or the only unassigned failed course has an approved exit-exam request. The plan becomes read-only while awaiting the decision.",
    parameters: [
      {
        name: "planId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      200: {
        description: "Graduation plan submitted successfully",
        content: json(graduationPlanViewSchema),
      },
      400: {
        description: "Validation issue or the plan is not a complete draft awaiting submission",
        content: message,
      },
      401: { description: "Unauthenticated" },
      403: {
        description: "Only the creating advisor can submit a draft plan",
        content: message,
      },
      404: { description: "Graduation plan not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/graduation/plans/{planId}/decision",
    summary:
      "Accept or reject a submitted graduation plan with a response note. Acceptance confirms that the student can complete the remaining graduation requirements within one year. Rejection returns the plan to its creating Advisor as a private draft that can be corrected and resubmitted.",
    parameters: [
      {
        name: "planId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    request: { body: { required: true, content: json(decideGraduationPlanSchema) } },
    responses: {
      200: {
        description: "Graduation plan decided successfully",
        content: json(graduationPlanViewSchema),
      },
      400: {
        description: "Validation issue or the plan is not a submitted plan awaiting a decision",
        content: message,
      },
      401: { description: "Unauthenticated" },
      403: { description: "Coordinator role required", content: message },
      404: { description: "Graduation plan not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/graduation/students/{studentUserId}/plan-context",
    summary: "Get graduation plan context, remaining courses, and terms for an advising student",
    parameters: [
      {
        name: "studentUserId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      200: { description: "Graduation plan context", content: json(graduationPlanContextSchema) },
      401: { description: "Unauthenticated" },
      403: { description: "Advisor or Coordinator role required", content: message },
      404: { description: "Student not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/graduation/students/{studentUserId}/plan",
    summary:
      "Get the graduation plan for an advising student. An Advisor sees their own plans (private drafts included) and a Coordinator sees every non-draft plan. The advising student themself only sees the plan after Coordinator acceptance; otherwise the response is null.",
    parameters: [
      {
        name: "studentUserId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      200: {
        description: "Graduation plan view, or null when no plan is visible to the caller",
        content: json(graduationPlanViewSchema.nullable()),
      },
      401: { description: "Unauthenticated" },
      403: {
        description: "Advisor, Coordinator or the advising student themself required",
        content: message,
      },
      404: { description: "Student or plan not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/graduation/students/{studentUserId}/exit-exam-requests",
    summary:
      "Request an exit exam for an advising student. Allowed only when the student has exactly one remaining failed course that cannot be placed in the next Winter, Spring or Summer term. The request identifies the course and explains why it cannot be placed; it stays pending until the Coordinator decides.",
    parameters: [
      {
        name: "studentUserId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    request: { body: { required: true, content: json(createExitExamRequestSchema) } },
    responses: {
      201: {
        description: "Exit-exam request created successfully",
        content: json(exitExamRequestViewSchema),
      },
      400: {
        description:
          "Validation issue, the student is not eligible for an exit exam, or a pending/approved request already exists",
        content: message,
      },
      401: { description: "Unauthenticated" },
      403: { description: "Advisor role required", content: message },
      404: { description: "Student not found or not an advising student", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/graduation/students/{studentUserId}/exit-exam-requests/{requestId}/decision",
    summary:
      "Approve or reject a pending exit-exam request with a response note. Approval allows the course to be represented by an exit exam in the graduation plan. Rejection requires the Advisor to place the course in a valid term before submitting the plan.",
    parameters: [
      {
        name: "studentUserId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
      {
        name: "requestId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    request: { body: { required: true, content: json(decideExitExamRequestSchema) } },
    responses: {
      200: {
        description: "Exit-exam request decided successfully",
        content: json(exitExamRequestViewSchema),
      },
      400: {
        description: "Validation issue or the request has already been decided",
        content: message,
      },
      401: { description: "Unauthenticated" },
      403: { description: "Coordinator role required", content: message },
      404: { description: "Student or exit-exam request not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/graduation/students/{studentUserId}/exit-exam-requests",
    summary:
      "List an advising student's exit-exam requests. Advisors and Coordinators may view any advising student; the student themself may view their own requests.",
    parameters: [
      {
        name: "studentUserId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      200: {
        description: "Exit-exam requests, newest first",
        content: json(z.array(exitExamRequestViewSchema)),
      },
      401: { description: "Unauthenticated" },
      403: {
        description: "Advisor, Coordinator or the student themself required",
        content: message,
      },
      404: { description: "Student not found or not an advising student", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "delete",
    path: "/api/graduation/plans/{planId}",
    summary: "Delete a graduation plan draft created by the advisor",
    parameters: [
      {
        name: "planId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      200: {
        description: "Graduation plan deleted successfully",
        content: json(
          z.object({
            message: z.string(),
            id: z.string(),
          }),
        ),
      },
      400: { description: "Validation issue or plan cannot be deleted", content: message },
      401: { description: "Unauthenticated" },
      403: {
        description: "Only the creating advisor can delete a draft plan",
        content: message,
      },
      404: { description: "Graduation plan not found", content: message },
      500: { description: "Service unavailable" },
    },
  });
}
