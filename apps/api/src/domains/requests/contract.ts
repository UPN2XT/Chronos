import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { courseViewSchema } from "../courses/contract.js";
import { calendarSessionSchema } from "../schedules/calendar-contract.js";

export const destinationGroupScheduleSchema = z.object({
  templateId: z.string(),
  groupNumber: z.string(),
  major: z.string(),
  semester: z.number().int().positive(),
  academicTermId: z.string(),
  courseCodes: z.array(z.string()),
  sessions: z.array(calendarSessionSchema),
  daysOff: z.array(z.number().int().min(0).max(6)),
});
export type DestinationGroupSchedule = z.infer<typeof destinationGroupScheduleSchema>;

export const swapDestinationsStudentSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  studentId: z.string().nullable(),
  studentType: z.literal("normal-student"),
  currentGroupNumber: z.string().nullable(),
  registeredCourseCodes: z.array(z.string()),
});

export const swapDestinationsTermSchema = z.object({
  id: z.string(),
  name: z.string(),
  academicYear: z.string(),
  season: z.string(),
  timezone: z.literal("Africa/Cairo"),
  swapDeadline: z.iso.datetime(),
});

export const swapDestinationsViewSchema = z.object({
  student: swapDestinationsStudentSchema,
  term: swapDestinationsTermSchema.nullable(),
  destinationGroups: z.array(destinationGroupScheduleSchema),
});
export type SwapDestinationsView = z.infer<typeof swapDestinationsViewSchema>;

export const swapDestinationsQuerySchema = z.object({
  studentId: z.string().optional(),
});

export const createSwapRequestSchema = z
  .object({
    desiredGroups: z
      .array(z.string().trim().min(1))
      .min(1)
      .refine((groups) => new Set(groups).size === groups.length, {
        message: "Desired group numbers must be unique.",
      }),
  })
  .strict();

export const createSlotChangeRequestSchema = z.strictObject({
  courseCode: z.string().trim().min(1).max(32),
  componentType: z.enum(["lecture", "tutorial", "lab"]),
  currentSlotId: z.string().trim().min(1).max(200),
  preferenceNote: z.string().trim().max(500).optional(),
});

export const slotChangeRequestStatusSchema = z.enum([
  "Pending",
  "Approved",
  "Rejected",
  "Withdrawn",
]);

export const slotChangeRequestSchema = z.object({
  id: z.string(),
  academicTermId: z.string(),
  scheduleId: z.string(),
  scheduleRevision: z.number().int().positive(),
  courseCode: z.string(),
  componentType: z.enum(["lecture", "tutorial", "lab"]),
  currentSlot: calendarSessionSchema,
  preferenceNote: z.string(),
  submittedAt: z.iso.datetime(),
  status: slotChangeRequestStatusSchema,
});
export type CreateSlotChangeRequest = z.infer<typeof createSlotChangeRequestSchema>;
export type SlotChangeRequestView = z.infer<typeof slotChangeRequestSchema>;

export const mySlotChangeRequestSchema = z
  .object({
    id: z.string(),
    academicTermId: z.string(),
    scheduleId: z.string(),
    scheduleRevision: z.number().int().positive(),
    course: z.object({ code: z.string(), name: z.string() }),
    componentType: z.enum(["lecture", "tutorial", "lab"]),
    currentSlot: calendarSessionSchema,
    replacementSlot: calendarSessionSchema.nullable(),
    preferenceNote: z.string(),
    responseNote: z.string().nullable(),
    submittedAt: z.iso.datetime(),
    status: slotChangeRequestStatusSchema,
  })
  .superRefine((request, context) => {
    if (request.status === "Approved" && !request.replacementSlot) {
      context.addIssue({
        code: "custom",
        path: ["replacementSlot"],
        message: "Approved slot-change requests must identify their replacement slot.",
      });
    }
  });

export const mySlotChangeRequestsSchema = z.array(mySlotChangeRequestSchema);
export type MySlotChangeRequestView = z.infer<typeof mySlotChangeRequestSchema>;

export const staffSlotChangeRequestSchema = z
  .object({
    id: z.string(),
    student: z.object({ fullName: z.string(), studentId: z.string().nullable() }),
    course: z.object({ code: z.string(), name: z.string() }),
    componentType: z.enum(["lecture", "tutorial", "lab"]),
    currentSlot: calendarSessionSchema,
    replacementSlot: calendarSessionSchema.nullable(),
    preferenceNote: z.string(),
    responseNote: z.string().nullable(),
    submittedAt: z.iso.datetime(),
    status: slotChangeRequestStatusSchema,
  })
  .superRefine((request, context) => {
    if (request.status === "Approved" && !request.replacementSlot) {
      context.addIssue({
        code: "custom",
        path: ["replacementSlot"],
        message: "Approved slot-change requests must identify their replacement slot.",
      });
    }
  });

export const staffSlotChangeRequestsSchema = z.array(staffSlotChangeRequestSchema);
export type StaffSlotChangeRequestView = z.infer<typeof staffSlotChangeRequestSchema>;

const slotCapacitySchema = z.object({
  maximumCapacity: z.number().int().nonnegative(),
  assignedStudentCount: z.number().int().nonnegative(),
  remainingCapacity: z.number().int().nonnegative(),
});

export const reviewSlotChangeRequestSchema = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("Approved"),
    replacementSlotId: z.string().trim().min(1).max(200),
    responseNote: z.string().trim().max(500).optional(),
  }),
  z.strictObject({
    decision: z.literal("Rejected"),
    responseNote: z.string().trim().max(500).optional(),
  }),
]);
export type ReviewSlotChangeRequestInput = z.infer<typeof reviewSlotChangeRequestSchema>;
export const slotChangeReviewDetailsSchema = staffSlotChangeRequestSchema.safeExtend({
  academicTermId: z.string(),
  scheduleRevision: z.number().int().positive(),
  reviewedAt: z.iso.datetime().nullable(),
  approvalUnavailableReason: z.string().nullable(),
  alternatives: z.array(
    z.object({
      slotId: z.string(),
      slot: calendarSessionSchema,
      remainingCapacity: z.number().int().nonnegative(),
      blockingIssues: z.array(z.string()),
    }),
  ),
});
export type SlotChangeReviewDetails = z.infer<typeof slotChangeReviewDetailsSchema>;
export const slotChangeDecisionSchema = z.object({
  id: z.string(),
  status: z.enum(["Approved", "Rejected"]),
  responseNote: z.string().nullable(),
  replacementSlot: calendarSessionSchema.nullable(),
  reviewedAt: z.iso.datetime(),
  scheduleRevision: z.number().int().positive().nullable(),
});

export const staffSlotChangeRequestDetailSchema = staffSlotChangeRequestSchema.safeExtend({
  academicTermId: z.string(),
  scheduleRevision: z.number().int().positive(),
  course: courseViewSchema,
  currentSlot: calendarSessionSchema.extend({ capacity: slotCapacitySchema.nullable() }),
});
export type StaffSlotChangeRequestDetailView = z.infer<typeof staffSlotChangeRequestDetailSchema>;

export const staffSlotChangeReviewDetailsSchema = staffSlotChangeRequestDetailSchema.safeExtend({
  reviewedAt: slotChangeReviewDetailsSchema.shape.reviewedAt,
  approvalUnavailableReason: slotChangeReviewDetailsSchema.shape.approvalUnavailableReason,
  alternatives: slotChangeReviewDetailsSchema.shape.alternatives,
});

const comparisonMeetingSchema = calendarSessionSchema.extend({
  slotId: z.string(),
  capacity: slotCapacitySchema,
});
const comparisonGroupSchema = z.object({
  groupNumber: z.string(),
  slotIds: z.array(z.string()).min(1),
  meetings: z.array(comparisonMeetingSchema).min(1),
  remainingSeats: z.number().int().nonnegative(),
  hasCapacity: z.boolean(),
});
export const slotChangeComparisonSchema = z.object({
  requestId: z.string(),
  academicTermId: z.string(),
  scheduleRevision: z.number().int().positive(),
  observedAt: z.iso.datetime(),
  course: z.object({ code: z.string(), name: z.string() }),
  componentType: z.enum(["lecture", "tutorial", "lab"]),
  requestedSlotSnapshot: calendarSessionSchema,
  current: comparisonGroupSchema,
  alternatives: z.array(
    comparisonGroupSchema.extend({
      hasClashes: z.boolean(),
      clashes: z.array(
        z.object({
          candidateSlotId: z.string(),
          candidate: calendarSessionSchema,
          conflictingSession: calendarSessionSchema,
        }),
      ),
      usable: z.boolean(),
      unavailableReasons: z.array(z.enum(["full", "timetable-clash"])),
    }),
  ),
});
export type SlotChangeComparison = z.infer<typeof slotChangeComparisonSchema>;

const cairoDateSchema = z.iso.date();
export const staffSlotChangeRequestQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    status: slotChangeRequestStatusSchema.optional(),
    advisor: z
      .string()
      .regex(/^[a-f\d]{24}$/i, "Invalid advisor identifier.")
      .optional(),
    course: z
      .string()
      .regex(/^[a-f\d]{24}$/i, "Invalid course identifier.")
      .optional(),
    date: cairoDateSchema.optional(),
    startDate: cairoDateSchema.optional(),
    endDate: cairoDateSchema.optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (query.date && (query.startDate || query.endDate)) {
      context.addIssue({
        code: "custom",
        path: ["date"],
        message: "Use either date or a startDate/endDate range.",
      });
    }
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      context.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "endDate must be the same as or later than startDate.",
      });
    }
  })
  .transform((query) => ({ ...query, search: query.search || undefined }));
export type StaffSlotChangeRequestFilters = z.infer<typeof staffSlotChangeRequestQuerySchema>;

export const swapRequestScheduleSnapshotSchema = z.object({
  scheduleId: z.string(),
  revision: z.number().int().positive(),
  sessions: z.array(calendarSessionSchema),
  daysOff: z.array(z.number().int().min(0).max(6)),
});

export const swapRequestStatusSchema = z.enum(["Open", "Completed", "Withdrawn", "Expired"]);

export const swapRequestSchema = z.object({
  id: z.string(),
  academicTermId: z.string(),
  currentGroup: z.string(),
  currentSchedule: swapRequestScheduleSnapshotSchema,
  desiredGroups: z.array(z.string()),
  status: swapRequestStatusSchema,
});

export const swapRequestGroupDetailsSchema = z.object({
  templateId: z.string().nullable(),
  groupNumber: z.string(),
  major: z.string().nullable(),
  semester: z.number().int().positive().nullable(),
  courseCodes: z.array(z.string()),
  sessions: z.array(calendarSessionSchema),
  daysOff: z.array(z.number().int().min(0).max(6)),
});

export const mySwapRequestSchema = z.object({
  id: z.string(),
  academicTermId: z.string(),
  currentGroup: swapRequestGroupDetailsSchema,
  desiredGroups: z.array(swapRequestGroupDetailsSchema),
  submittedAt: z.iso.datetime(),
  status: swapRequestStatusSchema,
});

export const mySwapRequestsSchema = z.array(mySwapRequestSchema);

export const swapScheduleAssignmentSchema = z
  .object({
    courseCode: z.string(),
    slotIds: z.array(z.string()),
  })
  .strict();

export const eligibleSwapGroupSchema = z
  .object({
    templateId: z.string().nullable(),
    groupNumber: z.string(),
    major: z.string().nullable(),
    semester: z.number().int().positive().nullable(),
    courseCodes: z.array(z.string()),
    assignments: z.array(swapScheduleAssignmentSchema),
    sessions: z.array(calendarSessionSchema),
    daysOff: z.array(z.number().int().min(0).max(6)),
  })
  .strict();

export const eligibleSwapRequestSchema = z
  .object({
    id: z.string(),
    academicTermId: z.string(),
    currentGroup: eligibleSwapGroupSchema,
    desiredGroups: z.array(eligibleSwapGroupSchema),
    submittedAt: z.iso.datetime(),
    status: z.literal("Open"),
  })
  .strict();

export const eligibleSwapRequestsSchema = z.array(eligibleSwapRequestSchema);

export const withdrawSwapRequestParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid swap request identifier."),
});

export const withdrawSwapRequestSchema = z.object({
  id: z.string(),
  status: z.literal("Withdrawn"),
});

export const withdrawSlotChangeRequestParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid slot-change request identifier."),
});

export const withdrawSlotChangeRequestSchema = z.object({
  id: z.string(),
  status: z.literal("Withdrawn"),
});

export const completeSwapRequestSchema = z.object({
  id: z.string(),
  status: z.literal("Completed"),
  newGroupNumber: z.string(),
});

export type CreateSwapRequest = z.infer<typeof createSwapRequestSchema>;
export type SwapRequestView = z.infer<typeof swapRequestSchema>;
export type MySwapRequestView = z.infer<typeof mySwapRequestSchema>;
export type WithdrawSwapRequestView = z.infer<typeof withdrawSwapRequestSchema>;
export type WithdrawSlotChangeRequestView = z.infer<typeof withdrawSlotChangeRequestSchema>;
export type CompleteSwapRequestView = z.infer<typeof completeSwapRequestSchema>;
export type EligibleSwapRequestView = z.infer<typeof eligibleSwapRequestSchema>;

export function registerRequestsOpenApi(registry: OpenAPIRegistry) {
  registry.register("SlotChangeReviewDetails", slotChangeReviewDetailsSchema);
  const json = (schema: z.ZodType) => ({ "application/json": { schema } });
  const message = json(z.object({ message: z.string() }));

  registry.registerPath({
    method: "patch",
    path: "/api/requests/slot-change-requests/{id}/review",
    summary: "Approve with an exact replacement slot or reject a pending request atomically",
    request: {
      params: withdrawSlotChangeRequestParamsSchema,
      body: { required: true, content: json(reviewSlotChangeRequestSchema) },
    },
    responses: {
      200: {
        description:
          "Recorded decision; approval exchanges seats and changes only one slot, leaving the schedule review-ready",
        content: json(slotChangeDecisionSchema),
      },
      400: { description: "Invalid request, decision or replacement identifier", content: message },
      401: { description: "Authentication required" },
      403: { description: "Advisor or Coordinator role required", content: message },
      404: { description: "Request not found or outside the Advisor's roster", content: message },
      409: {
        description:
          "Terminal request, stale schedule, full slot or timetable clash; no changes committed",
        content: message,
      },
    },
  });
  const errors = {
    400: { description: "Invalid request parameters", content: message },
    401: { description: "Authentication required" },
    403: {
      description: "Whole-schedule swap is only available for normal students",
      content: message,
    },
    404: { description: "Student or term record not found", content: message },
    500: { description: "Service unavailable" },
  };

  registry.registerPath({
    method: "post",
    path: "/api/requests/slot-change-requests",
    summary:
      "Request a change to one assigned slot in an advising schedule ready for student review",
    request: { body: { required: true, content: json(createSlotChangeRequestSchema) } },
    responses: {
      201: {
        description: "Slot-change request created without changing the student's schedule",
        content: json(slotChangeRequestSchema),
      },
      400: { description: "Invalid request or slot reference", content: message },
      401: { description: "Authentication required" },
      403: {
        description: "Only advising students may request a slot change or the deadline passed",
        content: message,
      },
      404: { description: "Student profile or academic term not found", content: message },
      409: {
        description:
          "The schedule is not ready for student review or this slot already has a pending request",
        content: message,
      },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/slot-change-requests",
    summary:
      "Search and filter advising-student slot-change requests within an Advisor's assigned students or system-wide as Coordinator",
    request: { query: staffSlotChangeRequestQuerySchema },
    responses: {
      200: {
        description:
          "Slot-change requests with student, course, status, and submitted-slot details",
        content: json(staffSlotChangeRequestsSchema),
      },
      401: { description: "Authentication required" },
      403: {
        description:
          "Only Advisors and Coordinators may view advising-student slot-change requests; Advisors cannot select another Advisor's students",
        content: message,
      },
      400: { description: "Invalid search or filter parameters", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/slot-change-requests/{id}/comparison",
    summary: "Compare complete replacement component groups without reserving seats",
    request: { params: withdrawSlotChangeRequestParamsSchema },
    responses: {
      200: {
        description:
          "Observed live assignment, historical snapshot, seats and clashes. Availability is not reserved.",
        content: json(slotChangeComparisonSchema),
      },
      400: { description: "Invalid request identifier", content: message },
      401: { description: "Authentication required" },
      403: { description: "Advisor or Coordinator access required", content: message },
      404: { description: "Request missing or outside assigned students", content: message },
      409: {
        description: "Stale request or inconsistent schedule/offering data",
        content: message,
      },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/slot-change-requests/{id}",
    summary: "View full details for an advising-student slot-change request",
    request: { params: withdrawSlotChangeRequestParamsSchema },
    responses: {
      200: {
        description:
          "Request, advising-student identity, full course details, current slot capacity, preference, and status",
        content: json(staffSlotChangeReviewDetailsSchema),
      },
      400: { description: "Invalid slot-change request identifier", content: message },
      401: { description: "Authentication required" },
      403: {
        description: "Only Advisors and Coordinators may view request details",
        content: message,
      },
      404: {
        description: "Request not found or outside the Advisor's assigned students",
        content: message,
      },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/slot-change-requests/mine",
    summary: "View the authenticated advising student's slot-change requests and responses",
    responses: {
      200: {
        description: "The student's slot-change requests, statuses, and staff responses",
        content: json(mySlotChangeRequestsSchema),
      },
      401: { description: "Authentication required" },
      403: {
        description: "Only advising students may view their slot-change requests",
        content: message,
      },
      404: { description: "Student profile not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "patch",
    path: "/api/requests/slot-change-requests/{id}/withdraw",
    summary: "Withdraw an owned pending slot-change request",
    request: { params: withdrawSlotChangeRequestParamsSchema },
    responses: {
      200: {
        description: "The pending slot-change request has been withdrawn",
        content: json(withdrawSlotChangeRequestSchema),
      },
      400: { description: "Invalid slot-change request identifier", content: message },
      401: { description: "Authentication required" },
      403: {
        description: "Only advising students may withdraw slot-change requests",
        content: message,
      },
      404: { description: "Owned slot-change request not found", content: message },
      409: { description: "Only pending slot-change requests may be withdrawn", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/swap-destinations",
    summary:
      "View eligible destination group numbers and complete weekly schedules for a whole-schedule swap",
    request: {
      query: swapDestinationsQuerySchema,
    },
    responses: {
      200: {
        description: "Eligible destination group numbers and their complete schedules",
        content: json(swapDestinationsViewSchema),
      },
      ...errors,
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/requests/swap-requests",
    summary: "Submit a whole-schedule swap request",
    request: { body: { content: json(createSwapRequestSchema) } },
    responses: {
      201: {
        description: "Whole-schedule swap request created",
        content: json(swapRequestSchema),
      },
      409: {
        description: "The student already has an open swap request",
        content: message,
      },
      ...errors,
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/swap-requests/mine",
    summary: "View the authenticated Normal Student's submitted and completed swap requests",
    responses: {
      200: {
        description:
          "The student's swap requests, populated group details, submission dates and statuses",
        content: json(mySwapRequestsSchema),
      },
      ...errors,
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/requests/swap-requests/eligible",
    summary: "View anonymous open swap requests the authenticated Normal Student can complete",
    responses: {
      200: {
        description:
          "Anonymous eligible requests with current and desired group schedules and slot assignments",
        content: json(eligibleSwapRequestsSchema),
      },
      401: { description: "Authentication required" },
      403: {
        description: "Only Normal Students may view eligible open swap requests",
        content: message,
      },
      404: { description: "Student profile not found", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "patch",
    path: "/api/requests/swap-requests/{id}/withdraw",
    summary:
      "Withdraw an open whole-schedule swap request owned by the authenticated Normal Student",
    request: { params: withdrawSwapRequestParamsSchema },
    responses: {
      200: {
        description: "The student's swap request was withdrawn",
        content: json(withdrawSwapRequestSchema),
      },
      400: { description: "Invalid swap request identifier", content: message },
      401: { description: "Authentication required" },
      403: {
        description: "Only Normal Students may withdraw their swap requests",
        content: message,
      },
      404: { description: "Owned swap request not found", content: message },
      409: { description: "Only open swap requests can be withdrawn", content: message },
      500: { description: "Service unavailable" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/requests/swap-requests/{id}/complete",
    summary: "Complete an eligible open whole-schedule swap request",
    request: { params: withdrawSwapRequestParamsSchema },
    responses: {
      200: {
        description: "The whole-schedule swap completed atomically",
        content: json(completeSwapRequestSchema),
      },
      400: { description: "Invalid swap request identifier", content: message },
      401: { description: "Authentication required" },
      403: { description: "Only Normal Students may complete a swap", content: message },
      404: {
        description: "Swap request, student profile or academic term not found",
        content: message,
      },
      409: {
        description: "The request is no longer eligible or was completed concurrently",
        content: message,
      },
      500: { description: "Service unavailable" },
    },
  });
}
