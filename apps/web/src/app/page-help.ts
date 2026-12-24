/*
 * Plain-language help for each page: what it is for, how to use it, and what its
 * statuses mean. Opened from the help button in the top bar. Keep steps to actions the
 * page really offers, and leave the detail to the page itself.
 */
export type PageHelp = {
  purpose: string;
  steps: readonly string[];
  terms?: readonly (readonly [term: string, meaning: string])[];
};

const workflowTerms = [
  ["Not started", "No draft schedule exists yet."],
  ["Draft", "An Advisor is still building the schedule."],
  ["Ready for student review", "The schedule is complete and the student can see it."],
  ["Change request pending", "The student asked to move a slot and is waiting for a decision."],
  ["Pending approval", "A Coordinator has to approve something, such as extra hours."],
  [
    "Awaiting payment choice",
    "Extra hours were approved and the student has to choose how to pay.",
  ],
  ["Processed", "The schedule is final. Reopen it to make changes."],
] as const;

const help: Record<string, PageHelp> = {
  "/": {
    purpose: "Your starting point: what needs your attention and shortcuts to common tasks.",
    steps: [
      "Start with a shortcut, or open a row that shows a count above zero.",
      "Read notifications on the right; View details opens the related page.",
      "Press Ctrl K (or ⌘ K) anywhere to search for a page or a task.",
    ],
  },
  "/timetable": {
    purpose: "Weekly lectures, tutorials and labs with their rooms and instructors.",
    steps: [
      "Staff choose a student first; students see their own timetable straight away.",
      "Export the timetable as a file, or print it, once the schedule is processed.",
    ],
  },
  "/schedule": {
    purpose: "Your registered courses, credit hours and the details of every slot.",
    steps: [
      "Select a course to see its lecture, tutorial and lab.",
      "Advising students can request a change to one slot from the course details.",
      "Connect Google Calendar to copy the processed schedule into your calendar.",
    ],
  },
  "/requests": {
    purpose: "Swap your whole schedule with a student in another group who takes the same courses.",
    steps: [
      "Open View weekly schedule on a group to compare it with yours.",
      "Tick Request this group on one or more groups, then submit the request.",
      "Another student accepts it, or you accept one of the available requests. Both schedules change together.",
    ],
    terms: [
      ["Open", "Waiting for a student to accept."],
      ["Completed", "Both students now have each other's group."],
      ["Withdrawn", "You cancelled the request."],
      ["Expired", "The swap deadline passed before anyone accepted."],
      ["Smart match", "An exchange between two or three students found for you automatically."],
    ],
  },
  "/scheduling-preferences": {
    purpose:
      "Tell your advisor which days, times or groups suit you before they build the schedule.",
    steps: [
      "Add a preference and choose its type.",
      "Move the most important one to the top.",
      "Submit before the advising deadline. You can edit until then.",
    ],
  },
  "/wallet": {
    purpose: "Pay for approved extra credit hours and see every transaction.",
    steps: [
      "Choose a payment option for each approved request: wallet, card, or next installment.",
      "Extra courses become active once payment or deferral is confirmed.",
      "Download the receipt from the history below.",
    ],
  },
  "/my-graduation-plan": {
    purpose:
      "The terms in which you take your remaining courses, once a Coordinator accepts the plan.",
    steps: [
      "Your Advisor prepares and submits the plan.",
      "It appears here after it is accepted. Exit-exam decisions appear above it.",
    ],
  },
  "/transcript": {
    purpose: "Results for each academic year you attended.",
    steps: ["Choose an academic year.", "Download it as a PDF."],
  },
  "/academic-history": {
    purpose: "Completed, current and remaining courses in the curriculum.",
    steps: ["Use the remaining courses to see what is still needed to graduate."],
  },
  "/roster": {
    purpose: "Every student you may view, with their schedule status.",
    steps: [
      "Search by ID, name or email, or open Filters to narrow the list.",
      "Select a name to open the student's details and the actions available to you.",
    ],
    terms: workflowTerms,
  },
  "/advising": {
    purpose: "Advising students and the state of the schedule you are building for each of them.",
    steps: [
      "Open a student to see preferences, eligible courses and credit-hour limits.",
      "Open the timetable from there to build the draft.",
      "Mark it ready for review, then process it when nothing is pending.",
    ],
    terms: workflowTerms,
  },
  "/pending-work": {
    purpose: "Students whose schedule is held up, and what has to happen next.",
    steps: [
      "Group by request type to work through one kind of decision at a time.",
      "Group by advisor to see who to follow up with.",
    ],
    terms: workflowTerms,
  },
  "/slot-change-requests": {
    purpose: "Decide requests to move one lecture, tutorial or lab to another group.",
    steps: [
      "Select Review to compare the current slot with available replacements.",
      "Approve with a replacement, or reject with a note. Seats move immediately.",
    ],
  },
  "/mandatory-course-removal-requests": {
    purpose: "Decide Advisor requests to drop a course from a student's mandatory list.",
    steps: ["Open a request to read the reason.", "Approve or reject it with a response note."],
  },
  "/extra-hours": {
    purpose: "Decide requests for credit hours above a student's normal limit.",
    steps: [
      "Pending requests are open; select a decided one to expand it.",
      "Check the eligibility result and the itemized cost.",
      "Write a response note, then approve or reject.",
    ],
  },
  "/extra-hours/financial-records": {
    purpose: "Payments and deferred charges created by approved extra hours.",
    steps: [
      "Choose what to search by, enter a value and select Search.",
      "Open a record to refund a payment or cancel an unpaid charge.",
      "Export the current results as CSV.",
    ],
    terms: [
      ["Settled", "Paid from the wallet or by card."],
      ["Outstanding", "Added to the next installment and not yet collected."],
      ["Cancelled", "Refunded, or the charge was removed."],
    ],
  },
  "/graduation-plans": {
    purpose: "Plans for finishing the remaining courses within a year.",
    steps: [
      "Advisors open a student to create, edit and submit a plan.",
      "Coordinators open a submitted plan to accept or reject it.",
    ],
  },
  "/insights": {
    purpose: "Patterns across your students: who is at risk and how results are moving.",
    steps: [
      "Open a flagged group to see the students in it.",
      "Open a trend for its chart and table.",
      "The AI summary is advice only and never changes a record.",
    ],
    terms: [
      ["GPA scale", "Lower is better: 0.70 is the best grade, and probation starts at 3.70."],
    ],
  },
  "/schedule-history": {
    purpose: "An audit trail of schedules that were processed or reopened.",
    steps: ["Search by student or staff member.", "Export what is shown as CSV."],
  },
  "/schedule-templates": {
    purpose: "Standard weekly schedules for each major, semester and group.",
    steps: [
      "Create a template and choose the course groups it contains.",
      "Select a template to assign normal students to it.",
    ],
  },
  "/accounts/advisors": {
    purpose: "Control who can work as an Advisor.",
    steps: ["Look up the person by email.", "Confirm the name, then add them."],
  },
  "/terms": {
    purpose: "Academic terms, their teaching dates and deadlines.",
    steps: [
      "Create the term first; offerings and templates belong to it.",
      "The advising and swap deadlines stop those actions automatically.",
    ],
  },
  "/courses": {
    purpose: "The catalogue of courses and their prerequisites.",
    steps: ["Create a course, or import several from a CSV file.", "Then offer it in a term."],
  },
  "/offerings": {
    purpose: "Courses running in a term, with their groups, rooms and capacity.",
    steps: [
      "Choose a term.",
      "Create an offering, or copy the offerings of a previous term.",
      "Review the draft and publish it.",
    ],
  },
  "/rooms": {
    purpose: "Book a study room that is free at the time you need.",
    steps: [
      "Choose a date and duration. Open Filters to ask for capacity or equipment.",
      "Choose a start time on a room and reserve it.",
      "Cancel it from My reservations if your plans change.",
    ],
  },
  "/room-management": {
    purpose: "Rooms, their opening hours, and who can book them.",
    steps: [
      "Edit a room to change its details or make it bookable.",
      "Use the tabs for reservations, hall requests, closures and booking limits.",
    ],
  },
  "/events": {
    purpose: "Plan an event, give it a time and a hall, and record who attended.",
    steps: [
      "Create the event.",
      "Set its time and request a hall.",
      "Add attendees or import a CSV.",
    ],
  },
};

/** The most specific page that has help, so sub-pages share their parent's. */
export function helpFor(pathname: string): PageHelp {
  for (let path = pathname; path.length > 1; path = path.slice(0, path.lastIndexOf("/"))) {
    const entry = help[path];
    if (entry) return entry;
  }
  return help["/"]!;
}
