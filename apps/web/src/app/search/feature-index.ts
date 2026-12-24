import type { Icon } from "../../shared/ui/Icon";

/*
 * Hand-maintained index for the search. Pages come from the role navigation
 * (`workspaceNavigation`) plus the few destinations reached outside the sidebar.
 * Tasks describe what a role can do and link to the page where it does it.
 */

export type Role =
  | "normal-student"
  | "advising-student"
  | "advisor"
  | "coordinator"
  | "administrator";
export type IconName = Parameters<typeof Icon>[0]["name"];

export type PageLink = { to: string; label: string; icon: IconName };

type PageDetails = { description: string; keywords: string[] };

/** Descriptions and synonyms for every page a role can reach. Keyed by path. */
const pageDetails: Record<string, PageDetails> = {
  "/rooms/halls": {
    description: "Find free lecture halls and request staff approval.",
    keywords: ["hall", "lecture", "request", "approval"],
  },
  "/rooms/hall-requests": {
    description: "Track hall requests and withdraw pending requests.",
    keywords: ["hall", "pending", "withdraw", "history"],
  },
  "/room-management/hall-requests": {
    description: "Inspect hall availability and approve or reject advisor requests.",
    keywords: ["hall", "advisor", "approve", "reject", "availability"],
  },
  "/room-management": {
    description: "Review teaching-room labels, edit room details and enable booking.",
    keywords: ["room", "capacity", "opening hours", "archive", "discovery", "review"],
  },
  "/room-management/reservations": {
    description: "Review student room bookings and explicitly cancel future reservations.",
    keywords: ["room", "booking", "cancel", "organizer", "conflict"],
  },
  "/room-management/closures": {
    description: "Create dated closures and retain room-block history.",
    keywords: ["room", "closure", "block", "maintenance"],
  },
  "/room-management/policy": {
    description: "Configure booking increments, duration, horizon and student limits.",
    keywords: ["room", "policy", "booking limits"],
  },
  "/rooms": {
    description: "Find and reserve a room by date, capacity and facilities.",
    keywords: [
      "room",
      "study room",
      "classroom",
      "reservation",
      "booking",
      "project meeting",
      "facilities",
      "availability",
    ],
  },
  "/rooms/reservations": {
    description: "View your room bookings and cancel future reservations.",
    keywords: ["room", "booking", "reservation", "cancel", "history"],
  },
  "/events": {
    description: "Plan events, set their time, request a hall and keep attendance.",
    keywords: ["event", "hall", "seminar", "workshop", "attendance", "attendees", "csv"],
  },
  "/": {
    description: "Today's classes, open work and term dates.",
    keywords: ["dashboard", "overview", "today", "start"],
  },
  "/timetable": {
    description: "Weekly lectures, tutorials and labs with times and locations.",
    keywords: ["weekly schedule", "calendar", "week", "classes", "sessions", "draft schedule"],
  },
  "/schedule": {
    description: "Registered courses, credit hours and slot details.",
    keywords: ["registered courses", "credit hours", "courses", "slot change", "google calendar"],
  },
  "/requests": {
    description: "Whole-schedule group swap requests and Smart Schedule Swap Marketplace matches.",
    keywords: [
      "swap",
      "swaps",
      "group swap",
      "exchange group",
      "whole-schedule",
      "marketplace",
      "smart swap",
      "smart schedule swap",
      "circular exchange",
      "direct exchange",
    ],
  },
  "/academic-history": {
    description: "Completed courses with grades, current and remaining courses.",
    keywords: ["grades", "completed courses", "remaining courses", "record"],
  },
  "/my-graduation-plan": {
    description: "Your accepted graduation plan and exit-exam status.",
    keywords: ["graduation", "plan", "exit exam", "remaining terms"],
  },
  "/transcript": {
    description: "Transcript by attended academic year, with PDF download.",
    keywords: ["grades", "gpa", "pdf", "academic year"],
  },
  "/scheduling-preferences": {
    description: "Preferences your advisor sees while building your schedule.",
    keywords: ["preferences", "advising", "days off", "time preferences"],
  },
  "/wallet": {
    description: "Wallet balance, extra-hours payments and receipts.",
    keywords: ["balance", "payment", "pay", "receipt", "extra hours", "installment"],
  },
  "/roster": {
    description: "Students with workflow status, search and filters.",
    keywords: ["roster", "students", "search students", "student details"],
  },
  "/insights": {
    description: "Scoped academic trends, flagged student groups and on-demand AI analysis.",
    keywords: [
      "insights",
      "academic insights",
      "trends",
      "analytics",
      "gpa trend",
      "probation",
      "pass rate",
      "bachelor eligibility",
      "ai analysis",
      "recommendations",
      "at-risk",
    ],
  },
  "/pending-work": {
    description: "Students and requests waiting on a workflow step.",
    keywords: ["dashboard", "blocking step", "awaiting action", "queue"],
  },
  "/schedule-history": {
    description: "Recorded schedule processing and reopening actions.",
    keywords: ["activity", "history", "audit", "log", "processed", "reopened"],
  },
  "/advising": {
    description: "Your advising students, their details and requests.",
    keywords: ["advisees", "advising students", "student details"],
  },
  "/graduation-plans": {
    description: "Graduation plans and their decision status.",
    keywords: ["graduation", "plans", "submitted plans", "exit exam"],
  },
  "/courses": {
    description: "Course catalogue: create, edit, delete and import courses.",
    keywords: ["catalogue", "catalog", "course", "import", "csv"],
  },
  "/offerings": {
    description: "Course offerings and their lecture, tutorial and lab slots.",
    keywords: ["offering", "slots", "sections", "publish", "duplicate"],
  },
  "/terms": {
    description: "Academic terms with registration and advising-season dates.",
    keywords: ["term", "semester", "deadline", "dates", "advising season"],
  },
  "/schedule-templates": {
    description: "Standard schedules for normal students by major, semester and group.",
    keywords: ["template", "templates", "standard schedule", "study group"],
  },
  "/accounts/advisors": {
    description: "Add or remove advisors by university email.",
    keywords: ["advisor", "advisors", "add advisor", "remove advisor", "staff"],
  },
  "/extra-hours": {
    description: "Extra-hours requests with search, filters and decisions.",
    keywords: ["extra credit hours", "extra hours", "approve", "reject", "requests"],
  },
  "/extra-hours/financial-records": {
    description: "Extra-hours payments, deferred charges and reversals.",
    keywords: ["finance", "financial", "payments", "refund", "export", "records"],
  },
  "/extra-hours/finance-summary": {
    description:
      "Per-term extra-hours income: billed, collected, outstanding deferrals with due-date aging and reversals.",
    keywords: [
      "finance",
      "summary",
      "term",
      "billed",
      "collected",
      "outstanding",
      "deferred",
      "aging",
      "receivable",
    ],
  },
  "/profile": {
    description: "Your account details and academic standing.",
    keywords: ["account", "profile", "me", "academic standing", "probation", "advisor"],
  },
  "/ai-agents": {
    description: "Connect your own AI agent, such as Claude, to read your Chronos information.",
    keywords: ["ai", "agent", "mcp", "claude", "assistant", "integration", "connect", "chatbot"],
  },
  "/notifications": {
    description: "In-app notifications and their read status.",
    keywords: ["inbox", "alerts", "messages", "unread", "reminders"],
  },
  "/slot-change-requests": {
    description: "Advising students' slot-change requests awaiting review.",
    keywords: ["slot change", "requests", "review", "approve", "reject"],
  },
  "/mandatory-course-removal-requests": {
    description:
      "Advisors' requests to remove mandatory courses, with approve and reject decisions.",
    keywords: ["mandatory", "removal", "requests", "approve", "reject", "response note"],
  },
};

/** Destinations outside the sidebar: the account menu, the bell and page links. */
function extraPages(role: string | undefined, clubHead: boolean): PageLink[] {
  const pages: PageLink[] = [
    { to: "/profile", label: "My profile", icon: "person" },
    { to: "/notifications", label: "Notifications", icon: "bell" },
    { to: "/ai-agents", label: "Connect an AI agent", icon: "sparkles" },
  ];
  if (role === "administrator" || role === "coordinator")
    pages.push(
      { to: "/room-management/reservations", label: "Room reservations", icon: "calendar" },
      { to: "/room-management/hall-requests", label: "Hall approval requests", icon: "location" },
      { to: "/room-management/closures", label: "Room closures", icon: "location" },
      { to: "/room-management/policy", label: "Room booking limits", icon: "sliders" },
    );
  if (role === "advisor" || role === "normal-student" || role === "advising-student")
    pages.push({ to: "/rooms/reservations", label: "My reservations", icon: "calendar" });
  if (role === "advisor" || clubHead)
    pages.push({ to: "/events", label: "Events", icon: "calendar" });
  if (role === "advisor" || clubHead)
    pages.push(
      { to: "/rooms/halls", label: "Request a hall", icon: "location" },
      { to: "/rooms/hall-requests", label: "My hall requests", icon: "location" },
    );
  if (role === "advisor" || role === "coordinator")
    pages.push({ to: "/slot-change-requests", label: "Slot-change requests", icon: "swap" });
  if (role === "coordinator")
    pages.push({
      to: "/mandatory-course-removal-requests",
      label: "Mandatory-course removal requests",
      icon: "list",
    });
  if (role === "advisor") pages.push({ to: "/roster", label: "Students", icon: "users" });
  if (role === "coordinator" || role === "administrator")
    pages.push(
      {
        to: "/extra-hours/financial-records",
        label: "Extra-hours financial records",
        icon: "wallet",
      },
      { to: "/extra-hours/finance-summary", label: "Extra-hours finance summary", icon: "list" },
    );
  return pages;
}

type Destination = string | { to: string; where: string };

type TaskFeature = {
  id: number;
  title: string;
  keywords: string[];
  /** The page each permitted role opens; `where` names the panel inside it. */
  routes: Partial<Record<Role, Destination>>;
};

const all = (to: Destination): Partial<Record<Role, Destination>> => ({
  "normal-student": to,
  "advising-student": to,
  advisor: to,
  coordinator: to,
  administrator: to,
});
const students = (to: Destination) => ({ "normal-student": to, "advising-student": to });
const staff = (to: Destination) => ({ coordinator: to, administrator: to });
const advisingStaff = (to: Destination) => ({ advisor: to, coordinator: to });

const studentDetails = "Student details";
const advisingDrawer = { to: "/advising", where: studentDetails };
const rosterDrawer = { to: "/roster", where: studentDetails };

export const taskFeatures: TaskFeature[] = [
  // Accounts and notifications
  {
    id: 4,
    title: "View your profile",
    keywords: ["account", "profile", "academic standing", "probation"],
    routes: all("/profile"),
  },
  {
    id: 5,
    title: "Read notifications",
    keywords: ["inbox", "mark as read", "alerts", "unread"],
    routes: all("/notifications"),
  },
  {
    id: 6,
    title: "List students and their workflow status",
    keywords: ["roster", "students", "workflow status", "blocking step"],
    routes: staff("/roster"),
  },
  {
    id: 7,
    title: "Search students by ID, name or email",
    keywords: ["find student", "student id", "university email", "lookup"],
    routes: staff("/roster"),
  },
  {
    id: 8,
    title: "Filter students",
    keywords: [
      "student type",
      "advisor",
      "major",
      "semester",
      "academic standing",
      "probation",
      "workflow status",
      "account status",
    ],
    routes: staff("/roster"),
  },
  {
    id: 9,
    title: "Open a student's details",
    keywords: ["student details", "select student", "drawer"],
    routes: staff("/roster"),
  },
  {
    id: 10,
    title: "Activate or deactivate an account",
    keywords: ["deactivate", "disable", "enable", "account status", "sign in"],
    routes: { administrator: rosterDrawer },
  },
  {
    id: 11,
    title: "Add an advisor",
    keywords: ["advisor", "university email", "advising system"],
    routes: { coordinator: "/accounts/advisors" },
  },
  {
    id: 12,
    title: "Remove an advisor",
    keywords: ["advisor", "university email", "advising system"],
    routes: { coordinator: "/accounts/advisors" },
  },
  {
    id: 14,
    title: "Assign or reassign an advisor",
    keywords: ["assign advisor", "reassign", "advising student"],
    routes: { coordinator: rosterDrawer },
  },
  {
    id: 15,
    title: "View your assigned advisor",
    keywords: ["my advisor", "advisor email", "contact"],
    routes: { "advising-student": "/profile" },
  },

  // Terms, catalogue and offerings
  {
    id: 16,
    title: "Create an academic term",
    keywords: ["term", "semester", "registration dates", "advising season", "swap deadline"],
    routes: { administrator: "/terms" },
  },
  {
    id: 17,
    title: "Update a term's dates",
    keywords: ["term", "edit term", "deadline", "advising season", "registration"],
    routes: { administrator: "/terms" },
  },
  {
    id: 18,
    title: "Create a course",
    keywords: ["new course", "add course", "catalogue", "catalog"],
    routes: { administrator: "/courses" },
  },
  {
    id: 19,
    title: "View the course catalogue",
    keywords: ["catalogue", "catalog", "course details", "prerequisites"],
    routes: { administrator: "/courses" },
  },
  {
    id: 20,
    title: "Update a course",
    keywords: ["edit course", "catalogue", "catalog"],
    routes: { administrator: "/courses" },
  },
  {
    id: 21,
    title: "Delete a course",
    keywords: ["remove course", "catalogue", "catalog"],
    routes: { administrator: "/courses" },
  },
  {
    id: 128,
    title: "Import courses from a CSV file",
    keywords: ["import", "csv", "upload", "bulk", "catalogue"],
    routes: { administrator: "/courses" },
  },
  {
    id: 22,
    title: "Create an offering and its slots",
    keywords: ["new offering", "lecture", "tutorial", "lab", "slots", "sections"],
    routes: { administrator: "/offerings" },
  },
  {
    id: 23,
    title: "View offerings and slot details",
    keywords: ["offerings", "slots", "term", "lecture", "tutorial", "lab"],
    routes: { administrator: "/offerings" },
  },
  {
    id: 24,
    title: "Duplicate offerings from a previous term",
    keywords: ["copy", "duplicate", "previous term", "winter", "spring", "summer"],
    routes: { administrator: "/offerings" },
  },
  {
    id: 25,
    title: "Update an offering or slot",
    keywords: ["edit offering", "edit slot", "lecture", "tutorial", "lab"],
    routes: { administrator: "/offerings" },
  },
  {
    id: 26,
    title: "Delete an offering or slot",
    keywords: ["remove offering", "remove slot"],
    routes: { administrator: "/offerings" },
  },
  {
    id: 27,
    title: "Publish or unpublish offerings",
    keywords: ["publish", "unpublish", "visible", "release"],
    routes: { administrator: "/offerings" },
  },

  // Standard schedules and swaps
  {
    id: 28,
    title: "Create a standard schedule template",
    keywords: ["create template", "new template", "major", "semester", "study group"],
    routes: { coordinator: "/schedule-templates" },
  },
  {
    id: 29,
    title: "Update a standard schedule template",
    keywords: ["edit template", "template", "course groups"],
    routes: { coordinator: "/schedule-templates" },
  },
  {
    id: 30,
    title: "Assign normal students to a schedule group",
    keywords: ["assign group", "reassign", "study group", "normal student", "template"],
    routes: { coordinator: "/schedule-templates" },
  },
  {
    id: 31,
    title: "View a weekly schedule",
    keywords: ["timetable", "week", "times", "locations", "rooms", "calendar"],
    routes: all("/timetable"),
  },
  {
    id: 32,
    title: "View registered courses and credit hours",
    keywords: ["registered", "credit hours", "total hours", "courses"],
    routes: students("/schedule"),
  },
  {
    id: 33,
    title: "View a registered course's slots",
    keywords: ["course details", "lecture", "tutorial", "lab", "slot"],
    routes: students("/schedule"),
  },
  {
    id: 34,
    title: "View eligible swap destination groups",
    keywords: ["swap", "destination group", "eligible groups", "whole-schedule"],
    routes: { "normal-student": "/requests" },
  },
  {
    id: 35,
    title: "Submit a whole-schedule swap request",
    keywords: ["swap", "request swap", "desired group", "deadline"],
    routes: { "normal-student": "/requests" },
  },
  {
    id: 36,
    title: "View open swap requests you can complete",
    keywords: ["swap", "open requests", "eligible"],
    routes: { "normal-student": "/requests" },
  },
  {
    id: 37,
    title: "Complete a swap request",
    keywords: ["swap", "accept swap", "move group", "exchange"],
    routes: { "normal-student": "/requests" },
  },
  {
    id: 38,
    title: "View your swap requests",
    keywords: ["swap", "my requests", "status"],
    routes: { "normal-student": "/requests" },
  },
  {
    id: 39,
    title: "Withdraw a swap request",
    keywords: ["swap", "cancel swap", "withdraw"],
    routes: { "normal-student": "/requests" },
  },

  // Slot changes and schedule export
  {
    id: 40,
    title: "Request a slot change",
    keywords: ["slot change", "change lecture", "change tutorial", "change lab", "preference note"],
    routes: { "advising-student": "/schedule" },
  },
  {
    id: 41,
    title: "View your slot-change requests",
    keywords: ["slot change", "status", "response", "my requests"],
    routes: { "advising-student": "/schedule" },
  },
  {
    id: 42,
    title: "Withdraw a slot-change request",
    keywords: ["slot change", "cancel", "withdraw"],
    routes: { "advising-student": "/schedule" },
  },
  {
    id: 43,
    title: "List slot-change requests",
    keywords: ["slot change", "requests", "advising students"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 44,
    title: "Search slot-change requests",
    keywords: ["slot change", "student id", "student name", "course code"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 45,
    title: "Filter slot-change requests",
    keywords: ["slot change", "status", "advisor", "course", "submission date"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 46,
    title: "Open a slot-change request",
    keywords: ["slot change", "request details"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 47,
    title: "Compare a slot with its alternatives",
    keywords: ["slot change", "alternatives", "remaining seats", "capacity", "clashes"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 48,
    title: "Approve or reject a slot change",
    keywords: ["slot change", "decision", "approve", "reject", "response note"],
    routes: advisingStaff("/slot-change-requests"),
  },
  {
    id: 49,
    title: "Download or print your schedule",
    keywords: ["print", "download", "pdf", "export", "processed schedule"],
    routes: students("/timetable"),
  },

  // Advising
  {
    id: 50,
    title: "List advising students",
    keywords: ["advisees", "advising students"],
    routes: { advisor: "/advising" },
  },
  {
    id: 51,
    title: "Search advising students",
    keywords: ["advisees", "student id", "name", "university email", "find student"],
    routes: { advisor: "/advising" },
  },
  {
    id: 52,
    title: "Filter advising students",
    keywords: ["advisees", "major", "advising reason", "schedule status", "pending request"],
    routes: { advisor: "/advising" },
  },
  {
    id: 53,
    title: "Open an advising student's details",
    keywords: ["advisees", "student details", "drawer"],
    routes: { advisor: "/advising" },
  },
  {
    id: 54,
    title: "View academic history",
    keywords: ["grades", "completed courses", "current courses", "remaining courses"],
    routes: {
      "advising-student": "/academic-history",
      advisor: advisingDrawer,
      coordinator: rosterDrawer,
    },
  },
  {
    id: 55,
    title: "View a transcript by academic year",
    keywords: ["transcript", "grades", "academic year", "gpa"],
    routes: {
      "advising-student": "/transcript",
      advisor: advisingDrawer,
      coordinator: rosterDrawer,
    },
  },
  {
    id: 56,
    title: "Download a transcript as PDF",
    keywords: ["transcript", "pdf", "download", "export"],
    routes: {
      "advising-student": "/transcript",
      advisor: advisingDrawer,
      coordinator: rosterDrawer,
    },
  },
  {
    id: 57,
    title: "Submit scheduling preferences",
    keywords: ["preferences", "update preferences", "advising deadline"],
    routes: { "advising-student": "/scheduling-preferences" },
  },
  {
    id: 58,
    title: "View a student's scheduling preferences",
    keywords: ["preferences", "advising student", "draft schedule"],
    routes: advisingStaff({ to: "/timetable", where: "after choosing a student" }),
  },
  {
    id: 61,
    title: "View mandatory-course candidates",
    keywords: ["mandatory", "failed courses", "unattended courses"],
    routes: { advisor: advisingDrawer, coordinator: rosterDrawer },
  },
  {
    id: 65,
    title: "View mandatory-course removal requests",
    keywords: ["mandatory", "removal", "requests", "list", "pending"],
    routes: { coordinator: "/mandatory-course-removal-requests" },
  },
  {
    id: 66,
    title: "Search mandatory-course removal requests",
    keywords: [
      "removal",
      "search",
      "student id",
      "course code",
      "advisor name",
      "university email",
    ],
    routes: { coordinator: "/mandatory-course-removal-requests" },
  },
  {
    id: 67,
    title: "Filter mandatory-course removal requests",
    keywords: ["removal", "filter", "advisor", "request status", "submission date"],
    routes: { coordinator: "/mandatory-course-removal-requests" },
  },
  {
    id: 68,
    title: "Open a mandatory-course removal request",
    keywords: ["removal", "select", "request details"],
    routes: { coordinator: "/mandatory-course-removal-requests" },
  },
  {
    id: 69,
    title: "Approve or reject a mandatory-course removal",
    keywords: ["removal", "approve", "reject", "response note", "decision"],
    routes: { coordinator: "/mandatory-course-removal-requests" },
  },

  // Advising schedule building, at /timetable after choosing a student
  ...(
    [
      [62, "Create a draft schedule", ["draft", "open draft", "advising schedule", "new schedule"]],
      [70, "View eligible courses for a draft", ["eligible courses", "prerequisites", "draft"]],
      [71, "Add a course to a draft schedule", ["add course", "eligible course", "draft"]],
      [72, "Remove a course from a draft schedule", ["remove course", "non-mandatory", "draft"]],
      [
        73,
        "View credit hours while building a schedule",
        ["credit hours", "allowed hours", "extra hours", "remaining hours"],
      ],
      [74, "Save a draft schedule", ["save draft", "continue later", "incomplete"]],
      [
        75,
        "View available slots and capacities",
        ["slots", "capacity", "seats", "lecture", "tutorial", "lab"],
      ],
      [76, "Assign lecture, tutorial and lab slots", ["assign slots", "groups", "draft"]],
      [77, "Change an assigned slot", ["change slot", "replace group", "draft"]],
      [78, "Remove an assigned slot", ["remove slot", "unassign", "draft"]],
      [79, "View draft validation issues", ["validation", "clashes", "errors", "issues"]],
      [
        80,
        "Mark a schedule ready for student review",
        ["ready for student review", "release", "review"],
      ],
      [81, "Process an advising schedule", ["process", "finalize", "processed schedule"]],
      [82, "Reopen a processed schedule", ["reopen", "reason", "undo processing"]],
    ] as const
  ).map(([id, title, keywords]): TaskFeature => ({
    id,
    title,
    keywords: [...keywords, "advising schedule"],
    routes: advisingStaff({ to: "/timetable", where: "after choosing a student" }),
  })),

  // Extra hours and payments
  {
    id: 83,
    title: "Request extra credit hours",
    keywords: ["extra hours", "extra credit hours", "probation", "allowance", "courses"],
    routes: { advisor: advisingDrawer },
  },
  {
    id: 96,
    title: "Withdraw an extra-hours request",
    keywords: ["extra hours", "cancel", "withdraw"],
    routes: { advisor: advisingDrawer },
  },
  {
    id: 84,
    title: "View all extra-hours requests",
    keywords: ["extra hours", "requests", "details"],
    routes: { coordinator: "/extra-hours" },
  },
  {
    id: 85,
    title: "Search extra-hours requests by student ID",
    keywords: ["extra hours", "student id", "find"],
    routes: { coordinator: "/extra-hours" },
  },
  {
    id: 86,
    title: "Filter extra-hours requests",
    keywords: ["extra hours", "advisor", "decision", "settlement"],
    routes: { coordinator: "/extra-hours" },
  },
  {
    id: 87,
    title: "Approve or reject an extra-hours request",
    keywords: ["extra hours", "decision", "approve", "reject", "response note"],
    routes: { coordinator: "/extra-hours" },
  },
  {
    id: 88,
    title: "View an approved extra-hours request",
    keywords: ["extra hours", "cost", "price per hour", "total"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 89,
    title: "View wallet balance and transactions",
    keywords: ["wallet", "balance", "transactions", "history"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 90,
    title: "Choose how to settle extra hours",
    keywords: ["extra hours", "pay now", "next installment", "settlement"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 91,
    title: "Pay extra hours by wallet or gateway",
    keywords: ["extra hours", "pay", "payment", "card", "stripe", "gateway"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 92,
    title: "Add extra hours to your next installment",
    keywords: ["extra hours", "defer", "installment", "deferred charge"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 93,
    title: "Retry a failed or cancelled payment",
    keywords: ["retry", "payment failed", "gateway", "stripe"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 94,
    title: "Download a receipt or deferral confirmation",
    keywords: ["receipt", "download", "confirmation", "payment document"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 95,
    title: "View extra-hours status and decision history",
    keywords: ["extra hours", "status", "decision history", "timeline"],
    routes: {
      "advising-student": "/wallet",
      advisor: advisingDrawer,
      coordinator: "/extra-hours",
    },
  },
  {
    id: 97,
    title: "View extra-hours payment history",
    keywords: ["extra hours", "payments", "deferred charges", "settlement"],
    routes: { "advising-student": "/wallet" },
  },
  {
    id: 98,
    title: "List extra-hours financial records",
    keywords: ["finance", "financial records", "payments", "extra hours"],
    routes: staff("/extra-hours/financial-records"),
  },
  {
    id: 99,
    title: "Search financial records",
    keywords: [
      "finance",
      "student id",
      "request id",
      "transaction reference",
      "deferred-charge reference",
    ],
    routes: staff("/extra-hours/financial-records"),
  },
  {
    id: 100,
    title: "Filter financial records",
    keywords: ["finance", "date", "settlement", "status"],
    routes: staff("/extra-hours/financial-records"),
  },
  {
    id: 101,
    title: "Open a financial record",
    keywords: ["finance", "record details"],
    routes: staff("/extra-hours/financial-records"),
  },
  {
    id: 102,
    title: "Refund or cancel an extra-hours charge",
    keywords: ["refund", "cancel charge", "reversal", "deferred charge", "finance"],
    routes: staff({ to: "/extra-hours/financial-records", where: "Record details" }),
  },
  {
    id: 127,
    title: "Export financial records",
    keywords: ["export", "csv", "download", "finance"],
    routes: staff("/extra-hours/financial-records"),
  },

  // Graduation plans and exit exams
  {
    id: 103,
    title: "Create a graduation plan",
    keywords: ["graduation plan", "remaining courses", "winter", "spring", "summer"],
    routes: { advisor: { to: "/advising", where: "Student details, Graduation plan" } },
  },
  {
    id: 104,
    title: "Update a draft graduation plan",
    keywords: ["graduation plan", "edit plan", "draft"],
    routes: { advisor: "/graduation-plans" },
  },
  {
    id: 105,
    title: "Delete a draft graduation plan",
    keywords: ["graduation plan", "remove plan", "draft"],
    routes: { advisor: "/graduation-plans" },
  },
  {
    id: 106,
    title: "Save a graduation plan as a draft",
    keywords: ["graduation plan", "private draft", "save"],
    routes: { advisor: { to: "/advising", where: "Student details, Graduation plan" } },
  },
  {
    id: 107,
    title: "Submit a graduation plan",
    keywords: ["graduation plan", "finalize", "submit"],
    routes: { advisor: "/graduation-plans" },
  },
  {
    id: 108,
    title: "Request an exit exam",
    keywords: ["exit exam", "failed course", "graduation"],
    routes: { advisor: { to: "/advising", where: "Student details, Graduation plan" } },
  },
  {
    id: 109,
    title: "Approve or reject an exit-exam request",
    keywords: ["exit exam", "decision", "response note"],
    routes: { coordinator: { to: "/graduation-plans", where: "Open a student's plan" } },
  },
  {
    id: 110,
    title: "View submitted graduation plans",
    keywords: ["graduation plans", "status", "submitted"],
    routes: advisingStaff("/graduation-plans"),
  },
  {
    id: 111,
    title: "Filter graduation plans",
    keywords: ["graduation plans", "status", "advisor", "submission date"],
    routes: { coordinator: "/graduation-plans" },
  },
  {
    id: 112,
    title: "Search graduation plans",
    keywords: ["graduation plans", "student id", "advisor name", "university email"],
    routes: { coordinator: "/graduation-plans" },
  },
  {
    id: 113,
    title: "Accept or reject a graduation plan",
    keywords: ["graduation plan", "decision", "accept", "reject", "response note"],
    routes: { coordinator: { to: "/graduation-plans", where: "Open a student's plan" } },
  },
  {
    id: 114,
    title: "View your accepted graduation plan",
    keywords: ["graduation plan", "accepted", "remaining terms"],
    routes: { "advising-student": "/my-graduation-plan" },
  },
  {
    id: 115,
    title: "View your exit-exam request status",
    keywords: ["exit exam", "status", "coordinator response"],
    routes: { "advising-student": "/my-graduation-plan" },
  },

  // Calendar, notifications and activity
  {
    id: 116,
    title: "Sync your schedule with Google Calendar",
    keywords: ["google calendar", "calendar", "sync", "connect", "oauth"],
    routes: students("/schedule"),
  },
  {
    id: 117,
    title: "Receive schedule and payment notifications",
    keywords: ["notifications", "swap", "slot change", "processed", "payment", "alerts"],
    routes: students("/notifications"),
  },
  {
    id: 119,
    title: "Receive assignment and slot-change notifications",
    keywords: ["notifications", "assigned student", "slot change", "alerts"],
    routes: { advisor: "/notifications" },
  },
  {
    id: 120,
    title: "Receive notifications for requests needing action",
    keywords: ["notifications", "graduation plan", "exit exam", "extra hours", "alerts"],
    routes: { coordinator: "/notifications" },
  },
  {
    id: 121,
    title: "Receive advising deadline reminders",
    keywords: ["reminders", "deadline", "open schedules", "notifications"],
    routes: advisingStaff("/notifications"),
  },
  {
    id: 122,
    title: "View the pending-work dashboard",
    keywords: ["pending work", "blocking step", "awaiting action", "dashboard"],
    routes: { coordinator: "/pending-work" },
  },
  {
    id: 123,
    title: "View schedule activity history",
    keywords: ["activity", "history", "processed", "reopened", "audit"],
    routes: staff("/schedule-history"),
  },
  {
    id: 124,
    title: "Filter schedule activity history",
    keywords: ["activity", "action type", "date range"],
    routes: staff("/schedule-history"),
  },
  {
    id: 125,
    title: "Search schedule activity history",
    keywords: ["activity", "student id", "staff name", "university email"],
    routes: staff("/schedule-history"),
  },
  {
    id: 126,
    title: "Export schedule activity history",
    keywords: ["export", "csv", "download", "activity"],
    routes: staff("/schedule-history"),
  },
];

/** Features that span several tasks. */
type ExtraFeature = {
  key: string;
  title: string;
  keywords: string[];
  routes: Partial<Record<Role, Destination>>;
};

export const extraFeatures: ExtraFeature[] = [
  {
    key: "smart-schedule-swap-marketplace",
    title: "Smart Schedule Swap Marketplace",
    keywords: [
      "marketplace",
      "smart swap",
      "smart schedule swap",
      "circular exchange",
      "direct exchange",
      "swap match",
      "confirm exchange",
      "decline exchange",
      "swap preferences",
    ],
    routes: {
      "normal-student": { to: "/requests", where: "Smart Schedule Swap Marketplace" },
      coordinator: { to: "/requests", where: "Marketplace oversight" },
    },
  },
];

export type SearchEntry = {
  key: string;
  kind: "page" | "task" | "feature";
  title: string;
  description: string;
  keywords: readonly string[];
  to: string;
  icon: IconName;
  workflowId?: number;
};

export function isRole(role: string | undefined): role is Role {
  return (
    role === "normal-student" ||
    role === "advising-student" ||
    role === "advisor" ||
    role === "coordinator" ||
    role === "administrator"
  );
}

/**
 * Every page and task the role can open. `navigation` is the role's sidebar, so a
 * task is listed only when its page is a destination the role can reach.
 */
export function searchEntries(
  role: string | undefined,
  navigation: PageLink[],
  clubHead = false,
): SearchEntry[] {
  const pages = [...navigation];
  for (const page of extraPages(role, clubHead))
    if (!pages.some((existing) => existing.to === page.to)) pages.push(page);
  const byPath = new Map(pages.map((page) => [page.to, page]));
  const entries: SearchEntry[] = pages.map((page) => ({
    key: `page:${page.to}`,
    kind: "page",
    title: page.label,
    description: pageDetails[page.to]?.description ?? "",
    keywords: pageDetails[page.to]?.keywords ?? [],
    to: page.to,
    icon: page.icon,
  }));
  if (!isRole(role)) return entries;
  for (const task of taskFeatures) {
    const destination = task.routes[role];
    if (!destination) continue;
    const to = typeof destination === "string" ? destination : destination.to;
    const page = byPath.get(to);
    if (!page) continue;
    const where = typeof destination === "string" ? "" : ` · ${destination.where}`;
    entries.push({
      key: `task:${task.id}`,
      kind: "task",
      title: task.title,
      description: `${page.label}${where}`,
      keywords: task.keywords,
      to,
      icon: page.icon,
      workflowId: task.id,
    });
  }
  for (const feature of extraFeatures) {
    const destination = feature.routes[role];
    const to = destination ? (typeof destination === "string" ? destination : destination.to) : "";
    const page = to ? byPath.get(to) : undefined;
    if (!destination || !page) continue;
    const where = typeof destination === "string" ? "" : ` · ${destination.where}`;
    entries.push({
      key: `feature:${feature.key}`,
      kind: "feature",
      title: feature.title,
      description: `${page.label}${where}`,
      keywords: feature.keywords,
      to,
      icon: page.icon,
    });
  }
  return entries;
}
