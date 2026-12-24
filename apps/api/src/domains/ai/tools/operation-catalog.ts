import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AiRole } from "../../../infrastructure/ai/types.js";

export type { AiRole };

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ChronosOperation {
  key: string;
  method: HttpMethod;
  path: string;
  summary: string;
  description?: string;
  allowedRoles: readonly AiRole[];
  workflowIds: readonly number[];
  mutatesData: boolean;
  /**
   * When false, the operation remains in the catalog for completeness/role mapping
   * but must not be discovered, resolved or executed by chatbot tools.
   * Ordinary HTTP API access is unaffected.
   */
  chatExecutable: boolean;
  parametersSchema: Record<string, unknown>;
  requestBodySchema?: Record<string, unknown>;
}

interface OperationMeta {
  allowedRoles: readonly AiRole[];
  workflowIds: readonly number[];
  /** Defaults to true. Set false for operations that stay in the application UI. */
  chatExecutable?: boolean;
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
const ADVISING_STUDENT_AND_ADVISING_STAFF: readonly AiRole[] = [
  "advising-student",
  "advisor",
  "coordinator",
];

const EXCLUDED_EXACT_PATHS = new Set([
  "/api/health",
  "/api/ready",
  "/api/finance/extra-hours/sync-checkout",
  "/api/finance/stripe/webhook",
  "/api/calendar/google/callback",
  // Room catalogue setup stays in the Room management screens.
  "/api/rooms/{roomId}/permissions",
]);

const EXCLUDED_PREFIXES = ["/api/auth", "/api/ai"];

/**
 * Authoritative role and workflow mapping for every Chronos OpenAPI endpoint.
 * Role sets are verified against each domain's Express routes and policies and are
 * strictly fail-closed: any unmapped endpoint receives `allowedRoles: []`.
 */
const OPERATION_METADATA: Record<string, OperationMeta> = {
  // Accounts
  "GET /api/accounts/session": {
    allowedRoles: ALL_ROLES,
    workflowIds: [1, 4],
  },
  "GET /api/accounts/profile": {
    allowedRoles: ALL_ROLES,
    workflowIds: [4, 15],
  },
  "GET /api/accounts/students": {
    allowedRoles: STAFF,
    workflowIds: [6, 7, 8],
  },
  "GET /api/accounts/students/{id}": {
    allowedRoles: STAFF,
    workflowIds: [9, 59],
  },
  "PATCH /api/accounts/users/{id}/status": {
    allowedRoles: ["administrator"],
    workflowIds: [10],
  },
  "GET /api/accounts/advisors/lookup": {
    allowedRoles: ["coordinator"],
    workflowIds: [11, 12],
  },
  "GET /api/accounts/advisors/options": {
    allowedRoles: ["coordinator"],
    workflowIds: [14],
  },
  "POST /api/accounts/advisors": {
    allowedRoles: ["coordinator"],
    workflowIds: [11, 13],
  },
  "DELETE /api/accounts/advisors": {
    allowedRoles: ["coordinator"],
    workflowIds: [12, 13],
  },
  "PATCH /api/accounts/students/{id}/advisor": {
    allowedRoles: ["coordinator"],
    workflowIds: [14, 119],
  },

  // Notifications
  "GET /api/notifications": {
    allowedRoles: ALL_ROLES,
    workflowIds: [5, 117, 119, 120, 121],
  },
  "GET /api/notifications/unread-count": {
    allowedRoles: ALL_ROLES,
    workflowIds: [5],
  },
  "PATCH /api/notifications/{notificationId}/read": {
    allowedRoles: ALL_ROLES,
    workflowIds: [5],
  },

  // Terms
  "POST /api/terms": {
    allowedRoles: ["administrator"],
    workflowIds: [16],
  },
  "GET /api/terms": {
    allowedRoles: ["administrator"],
    workflowIds: [16, 17],
  },
  "PATCH /api/terms/{termId}": {
    allowedRoles: ["administrator"],
    workflowIds: [17],
  },

  // Courses
  "POST /api/courses": {
    allowedRoles: ["administrator"],
    workflowIds: [18],
  },
  "GET /api/courses": {
    allowedRoles: ALL_ROLES,
    workflowIds: [19],
  },
  "PATCH /api/courses/{courseId}": {
    allowedRoles: ["administrator"],
    workflowIds: [20],
  },
  "DELETE /api/courses/{courseId}": {
    allowedRoles: ["administrator"],
    workflowIds: [21],
  },
  "GET /api/courses/import/template": {
    allowedRoles: ["administrator"],
    workflowIds: [128],
  },
  "POST /api/courses/import/preview": {
    allowedRoles: ["administrator"],
    workflowIds: [128],
  },
  "POST /api/courses/import": {
    allowedRoles: ["administrator"],
    workflowIds: [128],
  },

  // Offerings
  "POST /api/offerings": {
    allowedRoles: ["administrator"],
    workflowIds: [22],
  },
  "GET /api/offerings": {
    allowedRoles: ["administrator"],
    workflowIds: [23],
  },
  "GET /api/offerings/{offeringId}": {
    allowedRoles: ["administrator"],
    workflowIds: [23],
  },
  "POST /api/offerings/duplications": {
    allowedRoles: ["administrator"],
    workflowIds: [24],
  },
  "PATCH /api/offerings/{offeringId}": {
    allowedRoles: ["administrator"],
    workflowIds: [25],
  },
  "DELETE /api/offerings/{offeringId}": {
    allowedRoles: ["administrator"],
    workflowIds: [26],
  },
  "DELETE /api/offerings/{offeringId}/slots/{slotId}": {
    allowedRoles: ["administrator"],
    workflowIds: [26],
  },
  "PATCH /api/offerings/{offeringId}/publication": {
    allowedRoles: ["administrator"],
    workflowIds: [27],
  },

  // Room catalogue: staff HTTP access only until chatbot workflows are reviewed.
  "GET /api/rooms": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/rooms": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "GET /api/rooms/discovery": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "GET /api/rooms/policy": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "PUT /api/rooms/policy": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "GET /api/rooms/{roomId}": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "PATCH /api/rooms/{roomId}": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/rooms/{roomId}/review": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
    chatExecutable: false,
  },

  // Schedules
  "POST /api/schedules/standard-templates": {
    allowedRoles: ["coordinator"],
    workflowIds: [28],
  },
  "GET /api/schedules/standard-templates/creation-options": {
    allowedRoles: ["coordinator"],
    workflowIds: [28],
  },
  "GET /api/schedules/standard-templates": {
    allowedRoles: ["coordinator"],
    workflowIds: [28, 29],
  },
  "PUT /api/schedules/standard-templates": {
    allowedRoles: ["coordinator"],
    workflowIds: [29],
  },
  "PUT /api/schedules/standard-group": {
    allowedRoles: ["coordinator"],
    workflowIds: [30],
  },
  "GET /api/schedules/me": {
    allowedRoles: STUDENTS,
    workflowIds: [31, 32],
  },
  "GET /api/schedules/me/export": {
    allowedRoles: STUDENTS,
    workflowIds: [49],
  },
  "GET /api/schedules/my-schedule": {
    allowedRoles: STUDENTS,
    workflowIds: [31, 32],
  },
  "GET /api/schedules/my-schedule/courses/{courseCode}": {
    allowedRoles: STUDENTS,
    workflowIds: [33],
  },
  "GET /api/schedules/students": {
    allowedRoles: STAFF,
    workflowIds: [31],
  },
  "GET /api/schedules/students/{studentId}": {
    allowedRoles: STAFF,
    workflowIds: [31, 73],
  },
  "POST /api/schedules/students/{studentId}/draft": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [62],
  },
  "PUT /api/schedules/students/{studentId}/draft": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [74],
  },
  "GET /api/schedules/students/{studentId}/draft-timetable-builder": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/schedules/students/{studentId}/draft-timetable-builder": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [],
    chatExecutable: false,
  },
  "GET /api/schedules/students/{studentId}/eligible-draft-courses": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [70, 73],
  },
  "POST /api/schedules/students/{studentId}/draft-courses": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [71, 73],
  },
  "DELETE /api/schedules/students/{studentId}/draft-courses/{courseCode}": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [72, 73],
  },
  "GET /api/schedules/students/{studentId}/draft-courses/{courseCode}/slots": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [75],
  },
  "POST /api/schedules/students/{studentId}/draft-courses/{courseCode}/slots": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [76],
  },
  "PUT /api/schedules/students/{studentId}/draft-courses/{courseCode}/slots": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [77],
  },
  "DELETE /api/schedules/students/{studentId}/draft-courses/{courseCode}/slots/{component}": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [78],
  },
  "GET /api/schedules/students/{studentId}/validation": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [79],
  },
  "POST /api/schedules/students/{studentId}/review-ready": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [80],
  },
  "POST /api/schedules/students/{studentId}/process": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [81],
  },
  "POST /api/schedules/students/{studentId}/reopen": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [82],
  },
  "GET /api/schedules/pending-work": {
    allowedRoles: ["coordinator"],
    workflowIds: [122],
  },
  "GET /api/schedules/history": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [123, 124, 125],
  },
  "GET /api/schedules/history/export": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [126],
  },

  // Requests (Swaps & Slot-Change)
  "GET /api/requests/swap-destinations": {
    allowedRoles: ["normal-student", "coordinator"],
    workflowIds: [34],
  },
  "POST /api/requests/swap-requests": {
    allowedRoles: ["normal-student"],
    workflowIds: [35],
  },
  "GET /api/requests/swap-requests/eligible": {
    allowedRoles: ["normal-student"],
    workflowIds: [36],
  },
  "POST /api/requests/swap-requests/{id}/complete": {
    allowedRoles: ["normal-student"],
    workflowIds: [37],
  },
  "GET /api/requests/swap-requests/mine": {
    allowedRoles: ["normal-student"],
    workflowIds: [38],
  },
  "PATCH /api/requests/swap-requests/{id}/withdraw": {
    allowedRoles: ["normal-student"],
    workflowIds: [39],
  },
  "POST /api/requests/slot-change-requests": {
    allowedRoles: ["advising-student"],
    workflowIds: [40],
  },
  "GET /api/requests/slot-change-requests/mine": {
    allowedRoles: ["advising-student"],
    workflowIds: [41],
  },
  "PATCH /api/requests/slot-change-requests/{id}/withdraw": {
    allowedRoles: ["advising-student"],
    workflowIds: [42],
  },
  "GET /api/requests/slot-change-requests": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [43, 44, 45],
  },
  "GET /api/requests/slot-change-requests/{id}": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [46],
  },
  "GET /api/requests/slot-change-requests/{id}/comparison": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [47],
  },
  "PATCH /api/requests/slot-change-requests/{id}/review": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [48],
  },
  "GET /api/requests/marketplace/matches/mine": {
    allowedRoles: ["normal-student"],
    workflowIds: [],
  },
  "GET /api/requests/marketplace/matches/{id}": {
    allowedRoles: ["normal-student"],
    workflowIds: [],
  },
  // Marketplace mutations stay role-mapped for catalogue completeness but are
  // explicitly non-chat-executable. Confirm/decline/scan must use the ordinary UI/API.
  "POST /api/requests/marketplace/matches/{id}/confirm": {
    allowedRoles: ["normal-student"],
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/requests/marketplace/matches/{id}/decline": {
    allowedRoles: ["normal-student"],
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/requests/marketplace/scan": {
    allowedRoles: ["normal-student"],
    workflowIds: [],
    chatExecutable: false,
  },
  "GET /api/requests/marketplace/oversight": {
    allowedRoles: ["coordinator"],
    workflowIds: [],
  },

  // Advising
  "GET /api/advising/students": {
    allowedRoles: ["advisor"],
    workflowIds: [50, 51, 52],
  },
  "GET /api/advising/student-filter-options": {
    allowedRoles: ["advisor"],
    workflowIds: [52],
  },
  "GET /api/advising/students/{id}": {
    allowedRoles: ["advisor"],
    workflowIds: [53, 59],
  },
  "GET /api/advising/academic-history/{id}": {
    allowedRoles: ADVISING_STUDENT_AND_ADVISING_STAFF,
    workflowIds: [54],
  },
  "GET /api/advising/preferences": {
    allowedRoles: ["advising-student"],
    workflowIds: [57],
  },
  "PUT /api/advising/preferences": {
    allowedRoles: ["advising-student"],
    workflowIds: [57],
  },
  "GET /api/advising/students/{studentId}/preferences": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [58],
  },
  "GET /api/advising/students/{id}/mandatory-course-candidates": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [61, 63],
  },

  // Transcripts
  "GET /api/transcripts/me/academic-years": {
    allowedRoles: ["advising-student"],
    workflowIds: [55],
  },
  "GET /api/transcripts/me": {
    allowedRoles: ["advising-student"],
    workflowIds: [55],
  },
  "GET /api/transcripts/me/pdf": {
    allowedRoles: ["advising-student"],
    workflowIds: [56],
  },
  "GET /api/transcripts/students/{studentId}/academic-years": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [55],
  },
  "GET /api/transcripts/students/{studentId}": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [55],
  },
  "GET /api/transcripts/students/{studentId}/pdf": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [56],
  },

  // Finance (Extra Credit Hours & Wallet)
  "GET /api/finance/extra-hours/context": {
    allowedRoles: ["advisor"],
    workflowIds: [83],
  },
  "POST /api/finance/extra-hours": {
    allowedRoles: ["advisor"],
    workflowIds: [83],
  },
  "GET /api/finance/extra-hours/mine": {
    allowedRoles: ["advisor"],
    workflowIds: [95, 96],
  },
  "POST /api/finance/extra-hours/{id}/withdraw": {
    allowedRoles: ["advisor"],
    workflowIds: [96],
  },
  "GET /api/finance/extra-hours": {
    allowedRoles: ["coordinator"],
    workflowIds: [84, 85, 86, 95],
  },
  "GET /api/finance/extra-hours/advisors": {
    allowedRoles: ["coordinator"],
    workflowIds: [86],
  },
  "POST /api/finance/extra-hours/{id}/decision": {
    allowedRoles: ["coordinator"],
    workflowIds: [87],
  },
  "GET /api/finance/extra-hours/approved": {
    allowedRoles: ["advising-student"],
    workflowIds: [88, 90],
  },
  "GET /api/finance/wallet": {
    allowedRoles: ["advising-student"],
    workflowIds: [89],
  },
  "POST /api/finance/extra-hours/{id}/pay": {
    allowedRoles: ["advising-student"],
    workflowIds: [90, 91, 93],
  },
  "POST /api/finance/extra-hours/{id}/defer": {
    allowedRoles: ["advising-student"],
    workflowIds: [90, 92],
  },
  "POST /api/finance/extra-hours/{id}/cancel-checkout": {
    allowedRoles: ["advising-student"],
    workflowIds: [93],
  },
  "GET /api/finance/extra-hours/{id}/receipt": {
    allowedRoles: ["advising-student"],
    workflowIds: [94],
  },
  "GET /api/finance/extra-hours/{id}/receipt.pdf": {
    allowedRoles: ["advising-student"],
    workflowIds: [94],
  },
  "GET /api/finance/extra-hours/history": {
    allowedRoles: ["advising-student"],
    workflowIds: [95, 97],
  },
  "GET /api/finance/extra-hours/financial-records": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [98, 99, 100],
  },
  "GET /api/finance/extra-hours/finance-summary": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [98, 99, 100],
  },
  "GET /api/finance/extra-hours/financial-records/{requestId}": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [101],
  },
  "POST /api/finance/extra-hours/financial-records/{requestId}/reversal": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [102],
  },

  // Graduation
  "POST /api/graduation/plans": {
    allowedRoles: ["advisor"],
    workflowIds: [103, 106],
  },
  "PUT /api/graduation/plans/{planId}": {
    allowedRoles: ["advisor"],
    workflowIds: [104, 106],
  },
  "DELETE /api/graduation/plans/{planId}": {
    allowedRoles: ["advisor"],
    workflowIds: [105],
  },
  "POST /api/graduation/plans/{planId}/submit": {
    allowedRoles: ["advisor"],
    workflowIds: [107],
  },
  "POST /api/graduation/students/{studentUserId}/exit-exam-requests": {
    allowedRoles: ["advisor"],
    workflowIds: [108],
  },
  "POST /api/graduation/students/{studentUserId}/exit-exam-requests/{requestId}/decision": {
    allowedRoles: ["coordinator"],
    workflowIds: [109],
  },
  "GET /api/graduation/plans": {
    allowedRoles: ADVISOR_AND_COORDINATOR,
    workflowIds: [110, 111, 112],
  },
  "POST /api/graduation/plans/{planId}/decision": {
    allowedRoles: ["coordinator"],
    workflowIds: [113],
  },
  "GET /api/graduation/students/{studentUserId}/plan-context": {
    allowedRoles: ADVISING_STUDENT_AND_ADVISING_STAFF,
    workflowIds: [103, 104],
  },
  "GET /api/graduation/students/{studentUserId}/plan": {
    allowedRoles: ADVISING_STUDENT_AND_ADVISING_STAFF,
    workflowIds: [110, 114],
  },
  "GET /api/graduation/students/{studentUserId}/exit-exam-requests": {
    allowedRoles: ADVISING_STUDENT_AND_ADVISING_STAFF,
    workflowIds: [108, 115],
  },

  // Room search and personal reservations (role checks in rooms/*-routes.ts)
  "GET /api/rooms/availability": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "GET /api/rooms/booking-policy": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "GET /api/rooms/facilities": {
    allowedRoles: ALL_ROLES,
    workflowIds: [],
  },
  "GET /api/rooms/reservations": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "POST /api/rooms/reservations": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "POST /api/rooms/reservations/{reservationId}/cancel": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },

  // Lecture-hall requests. Students also need an active club-head assignment,
  // which the hall request service checks.
  "GET /api/rooms/hall-requests/availability": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "POST /api/rooms/hall-requests": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "GET /api/rooms/hall-requests": {
    allowedRoles: ALL_ROLES,
    workflowIds: [],
  },
  "POST /api/rooms/hall-requests/{requestId}/withdraw": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
  },
  "POST /api/rooms/hall-requests/{requestId}/decision": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },

  // Staff reservation oversight and closures
  "GET /api/rooms/{roomId}/calculated-availability": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "GET /api/rooms/{roomId}/weekly-availability": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "GET /api/rooms/staff/reservations": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "POST /api/rooms/staff/reservations/{reservationId}/cancel": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "GET /api/rooms/staff/blocks": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "POST /api/rooms/staff/blocks": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },
  "POST /api/rooms/staff/blocks/{blockId}/remove": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [],
  },

  // Advisor events
  "GET /api/events": {
    allowedRoles: ["advisor"],
    workflowIds: [],
  },
  "POST /api/events": {
    allowedRoles: ["advisor"],
    workflowIds: [],
  },
  "GET /api/events/{eventId}": {
    allowedRoles: ["advisor"],
    workflowIds: [],
  },
  "PATCH /api/events/{eventId}": {
    allowedRoles: ["advisor"],
    workflowIds: [],
  },
  // These event workflows require an active advisor or club head and stay in the Events UI.
  "PUT /api/events/{eventId}/schedule": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
    chatExecutable: false,
  },
  "POST /api/events/{eventId}/attendees": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
    chatExecutable: false,
  },
  "PATCH /api/events/{eventId}/attendees/{attendeeId}": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
    chatExecutable: false,
  },
  "DELETE /api/events/{eventId}/attendees/{attendeeId}": {
    allowedRoles: STUDENTS_AND_ADVISOR,
    workflowIds: [],
    chatExecutable: false,
  },

  // Student clubs
  "GET /api/clubs/my": {
    allowedRoles: STUDENTS,
    workflowIds: [],
  },
  "GET /api/clubs": {
    allowedRoles: ["administrator"],
    workflowIds: [],
  },
  "POST /api/clubs": {
    allowedRoles: ["administrator"],
    workflowIds: [],
  },
  "PUT /api/clubs/{clubId}/head": {
    allowedRoles: ["administrator"],
    workflowIds: [],
  },
  "DELETE /api/clubs/{clubId}/head": {
    allowedRoles: ["administrator"],
    workflowIds: [],
  },

  // Mandatory-course removal requests
  "POST /api/advising/students/{id}/mandatory-course-removal-requests": {
    allowedRoles: ["advisor"],
    workflowIds: [64],
  },
  "GET /api/advising/mandatory-course-removal-requests/pending": {
    allowedRoles: ["coordinator"],
    workflowIds: [65],
  },
  "GET /api/advising/mandatory-course-removal-requests": {
    allowedRoles: ["coordinator"],
    workflowIds: [66, 67],
  },
  "GET /api/advising/mandatory-course-removal-requests/{requestId}": {
    allowedRoles: ["coordinator"],
    workflowIds: [68],
  },
  "PATCH /api/advising/mandatory-course-removal-requests/{requestId}/decision": {
    allowedRoles: ["coordinator"],
    workflowIds: [69],
  },

  // Extra-hours reversal requests
  "POST /api/finance/extra-hours/{id}/request-reversal": {
    allowedRoles: ["advisor"],
    workflowIds: [96, 102],
  },
  "POST /api/finance/extra-hours/financial-records/{requestId}/reversal-request/decline": {
    allowedRoles: COORDINATOR_AND_ADMIN,
    workflowIds: [102],
  },

  // Academic insights and AI recommendations
  "GET /api/insights/trends": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "GET /api/insights/summaries/{summaryId}": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "GET /api/insights/group-analysis": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "POST /api/insights/group-analysis/regenerate": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "GET /api/insights/students/{studentId}/recommendations": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "POST /api/insights/students/{studentId}/recommendations/regenerate": {
    allowedRoles: STAFF,
    workflowIds: [],
  },
  "GET /api/insights/me/term-recommendations": {
    allowedRoles: STUDENTS,
    workflowIds: [],
  },

  // Calendar
  "GET /api/calendar/google/status": {
    allowedRoles: STUDENTS,
    workflowIds: [116],
  },
  "POST /api/calendar/google/connect": {
    allowedRoles: STUDENTS,
    workflowIds: [116],
  },
  "POST /api/calendar/google/sync": {
    allowedRoles: STUDENTS,
    workflowIds: [116],
  },
  "POST /api/calendar/google/disconnect": {
    allowedRoles: STUDENTS,
    workflowIds: [116],
  },
};

function isExcludedPath(path: string): boolean {
  if (EXCLUDED_EXACT_PATHS.has(path)) return true;
  return EXCLUDED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function makeOperationKey(method: HttpMethod, path: string): string {
  const slug = path
    .replace(/^\/api\//, "")
    .replace(/\{([^}]+)\}/g, "by_$1")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return `${method.toLowerCase()}_${slug}`;
}

function resolveSchemaRef(
  schema: unknown,
  componentsSchemas: Record<string, unknown> | undefined,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!schema || typeof schema !== "object" || depth > 5) return undefined;
  const obj = schema as Record<string, unknown>;
  if (typeof obj.$ref === "string" && componentsSchemas) {
    const refName = obj.$ref.replace(/^#\/components\/schemas\//, "");
    const target = componentsSchemas[refName];
    if (target && typeof target === "object") {
      return resolveSchemaRef(target, componentsSchemas, depth + 1);
    }
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "properties" && v && typeof v === "object") {
      const resolvedProps: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(v as Record<string, unknown>)) {
        resolvedProps[propKey] = resolveSchemaRef(propVal, componentsSchemas, depth + 1) ?? propVal;
      }
      cloned.properties = resolvedProps;
    } else if (k === "items" && v && typeof v === "object") {
      cloned.items = resolveSchemaRef(v, componentsSchemas, depth + 1) ?? v;
    } else {
      cloned[k] = v;
    }
  }
  return cloned;
}

function buildParametersSchema(
  parameters: unknown,
  componentsSchemas: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const pathProperties: Record<string, unknown> = {};
  const pathRequired: string[] = [];
  const queryProperties: Record<string, unknown> = {};
  const queryRequired: string[] = [];

  if (Array.isArray(parameters)) {
    for (const rawParam of parameters) {
      if (!rawParam || typeof rawParam !== "object") continue;
      const param = rawParam as {
        name?: string;
        in?: string;
        required?: boolean;
        description?: string;
        schema?: unknown;
      };
      if (!param.name) continue;
      const resolved = resolveSchemaRef(param.schema, componentsSchemas) ?? { type: "string" };
      if (param.description && !resolved.description) {
        resolved.description = param.description;
      }
      if (param.in === "path") {
        pathProperties[param.name] = resolved;
        if (param.required) pathRequired.push(param.name);
      } else if (param.in === "query") {
        queryProperties[param.name] = resolved;
        if (param.required) queryRequired.push(param.name);
      }
    }
  }

  const schema: Record<string, unknown> = { type: "object", properties: {} };
  const props = schema.properties as Record<string, unknown>;
  if (Object.keys(pathProperties).length > 0) {
    props.path = {
      type: "object",
      properties: pathProperties,
      ...(pathRequired.length > 0 ? { required: pathRequired } : {}),
    };
  }
  if (Object.keys(queryProperties).length > 0) {
    props.query = {
      type: "object",
      properties: queryProperties,
      ...(queryRequired.length > 0 ? { required: queryRequired } : {}),
    };
  }
  return schema;
}

let cachedCatalog: ChronosOperation[] | null = null;

function loadOpenApiDocument(): {
  paths?: Record<string, Record<string, Record<string, unknown>>>;
  components?: { schemas?: Record<string, unknown> };
} {
  const candidates = [
    path.resolve(import.meta.dirname, "../../../../openapi.json"),
    path.resolve(import.meta.dirname, "../../../../../openapi.json"),
    path.resolve(process.cwd(), "openapi.json"),
    path.resolve(process.cwd(), "apps/api/openapi.json"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return JSON.parse(readFileSync(candidate, "utf8")) as {
        paths?: Record<string, Record<string, Record<string, unknown>>>;
        components?: { schemas?: Record<string, unknown> };
      };
    }
  }
  return {};
}

export function getChronosOperationCatalog(): ChronosOperation[] {
  if (cachedCatalog) return cachedCatalog;

  const doc = loadOpenApiDocument();
  const componentsSchemas = doc.components?.schemas;
  const operations: ChronosOperation[] = [];
  const supportedMethods: readonly HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

  for (const [path, pathItem] of Object.entries(doc.paths ?? {})) {
    if (isExcludedPath(path)) continue;

    for (const method of supportedMethods) {
      const op = pathItem[method.toLowerCase()];
      if (!op || typeof op !== "object") continue;

      const metaKey = `${method} ${path}`;
      const meta = OPERATION_METADATA[metaKey];

      const requestBody = op.requestBody as
        | { content?: Record<string, { schema?: unknown }> }
        | undefined;
      const rawBodySchema = requestBody?.content?.["application/json"]?.schema;
      const requestBodySchema = rawBodySchema
        ? resolveSchemaRef(rawBodySchema, componentsSchemas)
        : undefined;

      const description = typeof op.description === "string" ? op.description.trim() : undefined;

      operations.push({
        key: makeOperationKey(method, path),
        method,
        path,
        summary: typeof op.summary === "string" && op.summary.trim() ? op.summary.trim() : metaKey,
        ...(description ? { description } : {}),
        allowedRoles: meta ? [...meta.allowedRoles] : [],
        workflowIds: meta ? [...meta.workflowIds] : [],
        mutatesData: method !== "GET",
        chatExecutable: meta?.chatExecutable !== false,
        parametersSchema: buildParametersSchema(op.parameters, componentsSchemas),
        ...(requestBodySchema ? { requestBodySchema } : {}),
      });
    }
  }

  cachedCatalog = operations;
  return cachedCatalog;
}

/** Test helper: drop the cached OpenAPI-derived catalog. */
export function clearChronosOperationCatalogCache() {
  cachedCatalog = null;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
}

export function discoverOperationsForRole(
  role: AiRole,
  options: { query?: string; workflowId?: number; limit?: number } = {},
): ChronosOperation[] {
  const limit = Math.max(1, Math.min(options.limit ?? 15, 50));
  let candidates = getChronosOperationCatalog().filter(
    (op) => op.chatExecutable && op.allowedRoles.includes(role),
  );

  if (options.workflowId !== undefined) {
    candidates = candidates.filter((op) => op.workflowIds.includes(options.workflowId!));
  }

  const query = options.query?.trim();
  if (!query) {
    return candidates.slice(0, limit);
  }

  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return candidates.slice(0, limit);
  }

  const scored = candidates
    .map((op) => {
      const haystack =
        `${op.key} ${op.method} ${op.path} ${op.summary} ${op.description ?? ""}`.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (op.path.toLowerCase().includes(token)) score += 4;
        if (op.summary.toLowerCase().includes(token)) score += 3;
        if (op.key.toLowerCase().includes(token)) score += 2;
        if (haystack.includes(token)) score += 1;
      }
      return { op, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.op.path.localeCompare(b.op.path));

  return scored.slice(0, limit).map((entry) => entry.op);
}

function normalizeConcretePath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  const queryIdx = trimmed.indexOf("?");
  const pathname = queryIdx >= 0 ? trimmed.slice(0, queryIdx) : trimmed;
  if (!pathname.startsWith("/api/")) return null;
  return pathname.replace(/\/+/g, "/").replace(/\/+$/, "");
}

function matchPathTemplate(
  template: string,
  concrete: string,
): { matched: boolean; staticCount: number } {
  const templateSegments = template.split("/").filter(Boolean);
  const concreteSegments = concrete.split("/").filter(Boolean);
  if (templateSegments.length !== concreteSegments.length) {
    return { matched: false, staticCount: 0 };
  }

  let staticCount = 0;
  for (let i = 0; i < templateSegments.length; i += 1) {
    const tSeg = templateSegments[i]!;
    const cSeg = concreteSegments[i]!;
    if (tSeg.startsWith("{") && tSeg.endsWith("}")) {
      if (!cSeg) return { matched: false, staticCount: 0 };
      continue;
    }
    if (tSeg !== cSeg) {
      return { matched: false, staticCount: 0 };
    }
    staticCount += 1;
  }

  return { matched: true, staticCount };
}

export function findAllowedOperation(
  role: AiRole,
  method: string,
  path: string,
): ChronosOperation | null {
  const normalizedMethod = method.trim().toUpperCase();
  const concretePath = normalizeConcretePath(path);
  if (!concretePath) return null;

  let bestMatch: { op: ChronosOperation; staticCount: number } | null = null;
  for (const op of getChronosOperationCatalog()) {
    if (op.method !== normalizedMethod) continue;
    const match = matchPathTemplate(op.path, concretePath);
    if (!match.matched) continue;
    if (!bestMatch || match.staticCount > bestMatch.staticCount) {
      bestMatch = { op, staticCount: match.staticCount };
    }
  }

  if (!bestMatch) return null;
  if (!bestMatch.op.chatExecutable) return null;
  if (!bestMatch.op.allowedRoles.includes(role)) return null;
  return bestMatch.op;
}
