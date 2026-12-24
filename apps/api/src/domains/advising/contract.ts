import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  advisingReasons,
  advisorOptionsSchema,
  rosterSchema,
  studentDetailsSchema,
} from "../accounts/contract.js";
import { advisingScheduleStatuses } from "../schedules/contract.js";
import { json, accountErrorResponses as errors } from "../accounts/contract-responses.js";

const academicCourseSchema = z.object({
  code: z.string(),
  name: z.string(),
  creditHours: z.number().nullable(),
});
const remainingCourseSchema = academicCourseSchema.extend({
  prerequisites: z.array(z.string()),
  offeringSeasons: z.array(z.enum(["winter", "spring", "summer"])),
});
export const academicHistorySchema = z.object({
  student: z.object({
    id: z.string(),
    fullName: z.string(),
    studentId: z.string(),
    advisor: z.object({ id: z.string(), fullName: z.string(), email: z.email() }).nullable(),
    major: z.string().nullable(),
    gpa: z.number().nullable(),
    completedHours: z.number(),
    currentSemester: z.number().int().positive(),
  }),
  completedCourses: z.array(academicCourseSchema.extend({ grade: z.string() })),
  currentCourses: z.array(academicCourseSchema),
  remainingCourses: z.array(remainingCourseSchema),
});
export type AcademicHistory = z.infer<typeof academicHistorySchema>;

export const advisingStudentsSchema = rosterSchema;
/** Request types an advising student can currently have pending; extend as request workflows are built. */
export const pendingRequestTypes = ["mandatory-course-removal"] as const;
export type PendingRequestType = (typeof pendingRequestTypes)[number];
export const advisingStudentsQuerySchema = z.object({
  q: z
    .string("Invalid advising student search.")
    .trim()
    .max(100, "Invalid advising student search.")
    .optional(),
  assignedAdvisorId: z
    .string("Select a valid advisor.")
    .regex(/^[a-f\d]{24}$/i, "Select a valid advisor.")
    .optional(),
  major: z
    .string("Select a valid major.")
    .trim()
    .min(1, "Select a valid major.")
    .max(100, "Select a valid major.")
    .optional(),
  advisingReason: z.enum(advisingReasons, "Select a valid advising reason.").optional(),
  scheduleStatus: z.enum(advisingScheduleStatuses, "Select a valid schedule status.").optional(),
  pendingRequestType: z
    .enum(pendingRequestTypes, "Select a valid pending-request type.")
    .optional(),
});
export type AdvisingStudentsQuery = z.infer<typeof advisingStudentsQuerySchema>;
export const advisingStudentFilterOptionsSchema = z.object({
  advisors: advisorOptionsSchema,
  majors: z.array(z.string()),
  advisingReasons: z.array(z.enum(advisingReasons)),
  scheduleStatuses: z.array(z.enum(advisingScheduleStatuses)),
  pendingRequestTypes: z.array(z.enum(pendingRequestTypes)),
});
export type AdvisingStudentFilterOptions = z.infer<typeof advisingStudentFilterOptionsSchema>;
export const mandatoryCourseCandidateSchema = z.object({
  courseCode: z.string(),
  courseName: z.string().nullable(),
  creditHours: z.number().nullable(),
  courseType: z.enum(["core", "elective", "huma"]).nullable(),
  sourceStatuses: z.array(z.enum(["failed", "unattended"])),
  latestAcademicTermLabel: z.string().nullable(),
  latestGrade: z.string().nullable(),
  mandatory: z.literal(true),
});
export const mandatoryCourseCandidatesSchema = z.object({
  studentId: z.string(),
  candidates: z.array(mandatoryCourseCandidateSchema),
});

// Coordinator views, searches and decides mandatory-course removal requests.
export const mandatoryCourseRemovalStatuses = ["pending", "approved", "rejected"] as const;
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
export const mandatoryCourseRemovalRequestsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  advisorUserId: z.string().optional(),
  status: z.enum(mandatoryCourseRemovalStatuses).optional(),
  submittedFrom: z.string().regex(isoDatePattern).optional(),
  submittedTo: z.string().regex(isoDatePattern).optional(),
});
export const mandatoryCourseRemovalRequestSchema = z.object({
  id: z.string(),
  studentUserId: z.string(),
  student: z.object({
    fullName: z.string(),
    studentId: z.string().nullable(),
  }),
  advisorUserId: z.string().nullable(),
  advisorName: z.string().nullable(),
  advisorEmail: z.string().nullable(),
  courseCode: z.string(),
  reason: z.string(),
  status: z.enum(mandatoryCourseRemovalStatuses),
  submittedAt: z.iso.datetime(),
  responseNote: z.string().nullish(),
  decidedAt: z.iso.datetime().nullish(),
  decidedBy: z.string().nullish(),
});
export const mandatoryCourseRemovalDecisionInputSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  responseNote: z.string().trim().min(1, "A response note is required."),
});
export const mandatoryCourseRemovalDecisionResultSchema = z.object({
  id: z.string(),
  studentUserId: z.string(),
  courseCode: z.string(),
  status: z.enum(mandatoryCourseRemovalStatuses),
  responseNote: z.string().nullish(),
  decidedAt: z.iso.datetime().nullish(),
  decidedBy: z.string().nullish(),
});

export function registerAdvisingOpenApi(registry: OpenAPIRegistry) {
  // The submit and pending-list routes return this shorter record, not the full request schema.
  const removalRequestSummarySchema = z.object({
    id: z.string(),
    studentUserId: z.string(),
    courseCode: z.string(),
    reason: z.string(),
    status: z.enum(mandatoryCourseRemovalStatuses),
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/academic-history/{id}",
    tags: ["Advising"],
    summary: "View an advising student's academic history",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: {
        description: "Academic history grouped by course progress",
        content: json(academicHistorySchema),
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/students/{id}/mandatory-course-candidates",
    tags: ["Advising"],
    summary: "View failed and unattended courses as mandatory-course candidates",
    request: {
      params: z.object({
        id: z.string(),
      }),
    },
    responses: {
      200: {
        description:
          "Failed and unattended courses that remain mandatory unless an approved removal applies",
        content: json(mandatoryCourseCandidatesSchema),
      },
      404: { description: "Advising student not found" },
      ...errors,
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/advising/students/{id}/mandatory-course-removal-requests",
    tags: ["Advising"],
    summary: "Submit a mandatory-course removal request for an assigned advising student",
    request: {
      params: z.object({ id: z.string() }),
      body: {
        required: true,
        content: json(z.object({ courseCode: z.string(), reason: z.string() })),
      },
    },
    responses: {
      201: {
        description: "The submitted removal request, pending Coordinator review",
        content: json(removalRequestSummarySchema),
      },
      404: { description: "Advising student not found" },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/students/{id}",
    tags: ["Advising"],
    summary: "View an advising student's academic and advising details",
    request: {
      params: z.object({
        id: z.string(),
      }),
    },
    responses: {
      200: {
        description: "Academic and advising details of the selected advising student",
        content: json(studentDetailsSchema),
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/students",
    tags: ["Advising"],
    summary: "List, search and filter all advising students for Advisors",
    description:
      "Selected filters are combined; a student must match every one. Omitted filters match all advising students.",
    request: { query: advisingStudentsQuerySchema },
    responses: {
      200: {
        description: "Advising students with advisors and workflow status",
        content: json(advisingStudentsSchema),
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/student-filter-options",
    tags: ["Advising"],
    summary: "Values Advisors can use to filter advising students",
    responses: {
      200: {
        description:
          "Advisors, majors, advising reasons, schedule statuses and pending-request types",
        content: json(advisingStudentFilterOptionsSchema),
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/mandatory-course-removal-requests/pending",
    tags: ["Advising"],
    summary: "List pending mandatory-course removal requests as the Coordinator",
    responses: {
      200: {
        description: "Pending mandatory-course removal requests",
        content: json(z.array(removalRequestSummarySchema)),
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/mandatory-course-removal-requests",
    tags: ["Advising"],
    summary: "Search and filter mandatory-course removal requests as the Coordinator",
    description:
      "Search matches a student ID, student name, course code or Advisor name or email. Selected filters are combined.",
    request: { query: mandatoryCourseRemovalRequestsQuerySchema },
    responses: {
      200: {
        description: "Matching mandatory-course removal requests, newest first",
        content: json(z.array(mandatoryCourseRemovalRequestSchema)),
      },
      ...errors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/advising/mandatory-course-removal-requests/{requestId}",
    tags: ["Advising"],
    summary: "View a mandatory-course removal request as the Coordinator",
    request: { params: z.object({ requestId: z.string() }) },
    responses: {
      200: {
        description: "Details of the selected removal request",
        content: json(mandatoryCourseRemovalRequestSchema),
      },
      404: { description: "Removal request not found" },
      ...errors,
    },
  });
  registry.registerPath({
    method: "patch",
    path: "/api/advising/mandatory-course-removal-requests/{requestId}/decision",
    tags: ["Advising"],
    summary: "Approve or reject a mandatory-course removal request",
    description:
      "An approval removes the course from the mandatory list and any unprocessed draft schedule. A rejection leaves it mandatory. A response note is required for both decisions.",
    request: {
      params: z.object({ requestId: z.string() }),
      body: { required: true, content: json(mandatoryCourseRemovalDecisionInputSchema) },
    },
    responses: {
      200: {
        description: "The recorded decision",
        content: json(mandatoryCourseRemovalDecisionResultSchema),
      },
      404: { description: "Removal request not found" },
      409: { description: "The request was already decided or the draft schedule changed" },
      ...errors,
    },
  });
}
