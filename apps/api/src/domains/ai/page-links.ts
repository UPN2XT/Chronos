import type { AiSuggestedPage } from "./contract.js";
import type { ChronosRole } from "./system-prompt.js";

type PageDescriptor = {
  to: string;
  title: string;
  description: string;
  roles: readonly ChronosRole[];
  keywords: readonly string[];
  workflows?: readonly number[];
};

const pages: readonly PageDescriptor[] = [
  {
    to: "/profile",
    title: "Profile",
    description: "Your account details, role, and academic standing.",
    roles: ["normal-student", "advising-student", "advisor", "coordinator", "administrator"],
    keywords: ["profile", "account", "standing", "probation", "advisor"],
    workflows: [4, 15],
  },
  {
    to: "/notifications",
    title: "Notifications",
    description: "In-app notifications and read status.",
    roles: ["normal-student", "advising-student", "advisor", "coordinator", "administrator"],
    keywords: ["notification", "notifications", "inbox", "unread", "alert"],
    workflows: [5, 117, 119, 120, 121],
  },
  {
    to: "/timetable",
    title: "Timetable",
    description: "Weekly lectures, tutorials, and labs with times and locations.",
    roles: ["normal-student", "advising-student", "advisor", "coordinator", "administrator"],
    keywords: ["timetable", "weekly", "schedule", "classes", "sessions", "draft"],
    workflows: [32, 34, 35, 62, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82],
  },
  {
    to: "/schedule",
    title: "Registered schedule",
    description:
      "Registered courses, credit hours, slot-change requests, and Google Calendar sync.",
    roles: ["normal-student", "advising-student"],
    keywords: ["schedule", "course", "slot", "slot-change", "google calendar", "export", "pdf"],
    workflows: [32, 33, 34, 35, 40, 41, 42, 49, 116],
  },
  {
    to: "/requests",
    title: "Swaps",
    description: "Whole-schedule group swap requests for normal students.",
    roles: ["normal-student", "coordinator", "administrator"],
    keywords: ["swap", "swaps", "group swap", "exchange"],
    workflows: [36, 37, 38, 39],
  },
  {
    to: "/academic-history",
    title: "Academic history",
    description: "Completed courses with grades, current courses, and remaining courses.",
    roles: ["advising-student"],
    keywords: ["academic history", "completed", "remaining", "failed", "grades"],
    workflows: [51, 52, 53, 54],
  },
  {
    to: "/transcript",
    title: "Transcript",
    description: "Transcript by attended academic year with PDF download.",
    roles: ["advising-student"],
    keywords: ["transcript", "gpa", "academic year", "grades"],
    workflows: [55, 56],
  },
  {
    to: "/scheduling-preferences",
    title: "Scheduling preferences",
    description: "Preferences your advisor sees while building your schedule.",
    roles: ["advising-student"],
    keywords: ["preference", "preferences", "days off", "morning", "afternoon"],
    workflows: [57],
  },
  {
    to: "/wallet",
    title: "Wallet",
    description: "Wallet balance, extra-hours payments, installments, and receipts.",
    roles: ["advising-student"],
    keywords: ["wallet", "payment", "pay", "receipt", "extra hours", "installment", "defer"],
    workflows: [89, 90, 91, 92, 93, 94, 95],
  },
  {
    to: "/my-graduation-plan",
    title: "Graduation plan",
    description: "Your accepted graduation plan and exit-exam status.",
    roles: ["advising-student"],
    keywords: ["graduation", "plan", "exit exam"],
    workflows: [108, 114],
  },
  {
    to: "/roster",
    title: "Students",
    description: "Student roster with workflow status, search, and filters.",
    roles: ["advisor", "coordinator", "administrator"],
    keywords: ["roster", "student", "students", "workflow", "account", "activate", "deactivate"],
    workflows: [6, 7, 8, 9, 10, 14, 50],
  },
  {
    to: "/advising",
    title: "Advisees",
    description: "Your assigned advising students, details, and requests.",
    roles: ["advisor"],
    keywords: ["advisee", "advisees", "advising", "slot-change", "extra hours"],
    workflows: [43, 44, 45, 46, 47, 48, 58, 61, 83, 84, 96],
  },
  {
    to: "/pending-work",
    title: "Pending work",
    description: "Students and requests waiting on a workflow step.",
    roles: ["coordinator"],
    keywords: ["pending", "pending work", "blocking", "queue"],
    workflows: [69, 122],
  },
  {
    to: "/schedule-history",
    title: "Schedule history",
    description: "Recorded schedule processing and reopening actions.",
    roles: ["coordinator", "administrator"],
    keywords: ["history", "activity", "audit", "processed", "reopened"],
    workflows: [123, 124, 125, 126],
  },
  {
    to: "/graduation-plans",
    title: "Graduation plans",
    description: "Graduation plans and exit-exam requests.",
    roles: ["advisor", "coordinator"],
    keywords: ["graduation", "plan", "plans", "exit exam"],
    workflows: [103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113],
  },
  {
    to: "/courses",
    title: "Courses",
    description: "Course catalogue: create, update, delete, and import courses.",
    roles: ["administrator"],
    keywords: ["course", "courses", "catalogue", "catalog", "import", "csv"],
    workflows: [18, 19, 20, 21],
  },
  {
    to: "/offerings",
    title: "Offerings",
    description: "Course offerings and their lecture, tutorial, and lab slots.",
    roles: ["administrator"],
    keywords: ["offering", "offerings", "slots", "publish", "duplicate"],
    workflows: [22, 23, 24, 25, 26, 27],
  },
  {
    to: "/terms",
    title: "Terms",
    description: "Academic terms with registration and advising-season dates.",
    roles: ["administrator"],
    keywords: ["term", "terms", "semester", "deadline", "dates"],
    workflows: [16, 17],
  },
  {
    to: "/schedule-templates",
    title: "Templates",
    description: "Standard schedules for normal students by major, semester, and group.",
    roles: ["coordinator"],
    keywords: ["template", "templates", "standard schedule", "study group"],
    workflows: [28, 29, 30, 31],
  },
  {
    to: "/accounts/advisors",
    title: "Advisors",
    description: "Add or remove advisors by university email.",
    roles: ["coordinator"],
    keywords: ["advisor", "advisors", "add advisor", "remove advisor"],
    workflows: [11, 12],
  },
  {
    to: "/extra-hours",
    title: "Extra hours",
    description: "Extra-hours requests with search, filters, and decisions.",
    roles: ["coordinator"],
    keywords: ["extra hours", "extra credit", "approve", "reject"],
    workflows: [85, 86, 87, 88],
  },
  {
    to: "/extra-hours/financial-records",
    title: "Extra-hours records",
    description: "Extra-hours payments, deferred charges, and reversals.",
    roles: ["coordinator", "administrator"],
    keywords: ["financial", "records", "refund", "reversal", "payment", "export"],
    workflows: [97, 98, 99, 100, 101, 102],
  },
  {
    to: "/rooms",
    title: "Reserve a room",
    description: "Search free rooms by date, duration, attendance, and facilities, then book.",
    roles: ["normal-student", "advising-student", "advisor"],
    keywords: ["reserve", "book a room", "free room", "available room", "find_available_rooms"],
  },
  {
    to: "/rooms/reservations",
    title: "My reservations",
    description: "Your upcoming room bookings, history, and cancellations.",
    roles: ["normal-student", "advising-student", "advisor"],
    keywords: ["my reservation", "my booking", "reservation", "room_reservation"],
  },
  {
    to: "/rooms/halls",
    title: "Request a hall",
    description: "Search lecture halls and submit a hall request for staff approval.",
    roles: ["normal-student", "advising-student", "advisor"],
    keywords: ["lecture hall", "request a hall", "hall request", "club head"],
  },
  {
    to: "/rooms/hall-requests",
    title: "My hall requests",
    description: "Your pending and decided lecture-hall requests, with withdrawal.",
    roles: ["normal-student", "advising-student", "advisor"],
    keywords: ["hall request", "my hall", "withdraw", "hall_requests"],
  },
  {
    to: "/events",
    title: "Events",
    description:
      "Your events (advisors and club heads): time, hall booking status and attendance list.",
    roles: ["normal-student", "advising-student", "advisor"],
    keywords: ["event", "events", "list_my_events"],
  },
  {
    to: "/room-management/hall-requests",
    title: "Hall requests",
    description: "Approve or reject pending lecture-hall requests.",
    roles: ["coordinator", "administrator"],
    keywords: ["hall request", "lecture hall", "approve hall", "hall_requests"],
  },
  {
    to: "/room-management/reservations",
    title: "Room reservations",
    description: "Every room reservation with organizer details and staff cancellation.",
    roles: ["coordinator", "administrator"],
    keywords: ["reservation", "booking", "room_reservations", "organizer"],
  },
  {
    to: "/room-management/closures",
    title: "Room closures",
    description: "Close a room for a dated interval and cancel affected bookings.",
    roles: ["coordinator", "administrator"],
    keywords: ["closure", "close a room", "maintenance", "block"],
  },
  {
    to: "/clubs",
    title: "Clubs",
    description: "Student clubs and their club heads.",
    roles: ["administrator"],
    keywords: ["club", "clubs", "club head"],
  },
  {
    to: "/mandatory-course-removal-requests",
    title: "Mandatory-course removal requests",
    description: "Review, search, and decide advisors' mandatory-course removal requests.",
    roles: ["coordinator"],
    keywords: ["mandatory", "removal", "mandatory_course_removal"],
    workflows: [65, 66, 67, 68, 69],
  },
  {
    to: "/insights",
    title: "Academic insights",
    description:
      "Scoped per-term academic trends, expandable flagged summaries, and on-demand AI group analysis.",
    roles: ["advisor", "coordinator", "administrator"],
    keywords: [
      "insight",
      "insights",
      "trend",
      "trends",
      "analytics",
      "probation",
      "gpa",
      "recommendation",
      "recommendations",
      "at-risk",
      "progress",
      "bachelor eligibility",
      "out of date",
      "regenerate",
      "get_insights_summary",
      "get_student_recommendations",
      "regenerate_insights_analysis",
    ],
  },
];

export function selectSuggestedPages(options: {
  role: ChronosRole;
  query: string;
  workflowIds: readonly number[];
  toolNames: readonly string[];
  limit?: number;
}): AiSuggestedPage[] {
  const { role, query, workflowIds, toolNames, limit = 3 } = options;
  const workflowSet = new Set(workflowIds);
  const haystack = `${query} ${toolNames.join(" ")}`.toLowerCase();

  const scored: { page: PageDescriptor; score: number; matchedWorkflow: number | undefined }[] = [];
  for (const page of pages) {
    if (!page.roles.includes(role)) continue;
    let score = 0;
    let matchedWorkflow: number | undefined;

    for (const workflowId of page.workflows ?? []) {
      if (workflowSet.has(workflowId)) {
        score += 10;
        if (matchedWorkflow === undefined) matchedWorkflow = workflowId;
      }
    }
    for (const kw of page.keywords) {
      if (haystack.includes(kw)) {
        score += kw.includes(" ") ? 3 : 1.5;
      }
    }

    if (score > 0) {
      scored.push({ page, score, matchedWorkflow });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ page, matchedWorkflow }) => ({
      to: page.to,
      title: page.title,
      description: page.description,
      ...(matchedWorkflow !== undefined ? { workflowId: matchedWorkflow } : {}),
    }));
}
