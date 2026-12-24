// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { MyGraduationPlanPage } from "./MyGraduationPlanPage";
import type { GraduationPlanView, ExitExamRequestView } from "./queries";

const studentUserId = "stu-1";

const acceptedPlan: GraduationPlanView = {
  id: "plan-1",
  studentUserId,
  advisorUserId: "adv-1",
  status: "accepted",
  terms: [
    {
      termId: null,
      season: "winter",
      academicYear: "2026/2027",
      courses: [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          prerequisites: ["CSEN 101"],
          offeringSeasons: ["winter", "spring"],
        },
      ],
      totalCreditHours: 4,
      maxCreditHours: 24,
    },
    {
      termId: null,
      season: "spring",
      academicYear: "2026/2027",
      courses: [
        {
          code: "CSEN 602",
          name: "Operating Systems",
          creditHours: 4,
          prerequisites: ["CSEN 101"],
          offeringSeasons: ["spring"],
        },
        {
          code: "CSEN 701",
          name: "Distributed Systems",
          creditHours: 4,
          prerequisites: ["CSEN 602"],
          offeringSeasons: ["summer"],
        },
      ],
      totalCreditHours: 8,
      maxCreditHours: 24,
    },
  ],
  totalCreditHours: 12,
  exitExamCourseCode: "CSEN 603",
  exitExamCourse: {
    code: "CSEN 603",
    name: "Computer Graphics",
    creditHours: 3,
    prerequisites: [],
    offeringSeasons: ["summer"],
  },
  responseNote: "Accepted: the student can finish the remaining requirements within one year.",
  submittedAt: "2026-11-03T09:00:00.000Z",
  decidedAt: "2026-11-05T10:30:00.000Z",
  decidedBy: "coord-1",
  createdAt: "2026-11-01T08:00:00.000Z",
  updatedAt: "2026-11-05T10:30:00.000Z",
};

const pendingExitExamRequest: ExitExamRequestView = {
  id: "req-1",
  studentUserId,
  advisorUserId: "adv-1",
  courseCode: "CSEN 603",
  course: {
    code: "CSEN 603",
    name: "Computer Graphics",
    creditHours: 3,
    prerequisites: [],
    offeringSeasons: ["summer"],
  },
  status: "pending",
  reason: "Course not offered before graduation",
  responseNote: null,
  createdAt: "2026-11-02T08:00:00.000Z",
  decidedAt: null,
  decidedBy: null,
};

const approvedExitExamRequest: ExitExamRequestView = {
  ...pendingExitExamRequest,
  id: "req-2",
  status: "approved",
  responseNote: "Approved: the exit exam will replace this course.",
  decidedAt: "2026-11-04T09:00:00.000Z",
  decidedBy: "coord-1",
};

const rejectedExitExamRequest: ExitExamRequestView = {
  ...pendingExitExamRequest,
  id: "req-3",
  status: "rejected",
  responseNote: "Rejected: the course is offered in the Spring term.",
  decidedAt: "2026-11-04T09:00:00.000Z",
  decidedBy: "coord-1",
};

let currentRole: string = "advising-student";
let planResult: { data: GraduationPlanView | null } & {
  isPending?: boolean;
  isError?: boolean;
  error?: Error;
} = { data: acceptedPlan };
let exitExamResult: { data: ExitExamRequestView[] } & {
  isPending?: boolean;
  isError?: boolean;
  error?: Error;
} = { data: [] };

vi.mock("../accounts/session", () => ({
  useAccount: () => ({
    data: { id: studentUserId, role: currentRole, fullName: "Advising Student" },
    isPending: false,
    isError: false,
  }),
}));

const refetchMock = vi.fn();
const exitExamRefetchMock = vi.fn();

vi.mock("./queries", () => ({
  useGraduationPlan: (studentUserId: string | null) => ({
    data: studentUserId ? planResult.data : undefined,
    isPending: planResult.isPending ?? false,
    isError: planResult.isError ?? false,
    error: planResult.error ?? new Error("Could not load graduation plan."),
    refetch: refetchMock,
  }),
  useExitExamRequests: (studentUserId: string | null) => ({
    data: studentUserId ? exitExamResult.data : undefined,
    isPending: exitExamResult.isPending ?? false,
    isError: exitExamResult.isError ?? false,
    error: exitExamResult.error ?? new Error("Could not load exit-exam requests."),
    refetch: exitExamRefetchMock,
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/my-graduation-plan"]}>
      <MyGraduationPlanPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("MyGraduationPlanPage", () => {
  beforeEach(() => {
    cleanup();
    currentRole = "advising-student";
    planResult = { data: acceptedPlan };
    exitExamResult = { data: [] };
    refetchMock.mockClear();
    exitExamRefetchMock.mockClear();
  });

  it("shows the accepted plan with the Coordinator's response note", () => {
    renderPage();

    expect(screen.getByText("Accepted by the Coordinator")).toBeDefined();
    expect(
      screen.getByText(
        "Coordinator\u2019s response: Accepted: the student can finish the remaining requirements within one year.",
      ),
    ).toBeDefined();
  });

  it("shows the term-by-term course assignments and totals", () => {
    renderPage();

    expect(screen.getByText("Winter 2026/2027")).toBeDefined();
    expect(screen.getByText("Spring 2026/2027")).toBeDefined();
    expect(screen.getByText("CSEN 601")).toBeDefined();
    expect(screen.getByText("Software Engineering")).toBeDefined();
    expect(screen.getByText("CSEN 701")).toBeDefined();
    // Plan summary totals.
    expect(screen.getByText("12")).toBeDefined();
    expect(screen.getByText("2 terms")).toBeDefined();
  });

  it("shows the exit exam course when the plan uses one", () => {
    renderPage();

    // "Exit exam" also appears as a summary label; target the section heading.
    expect(screen.getByRole("heading", { name: "Exit exam" })).toBeDefined();
    // The code appears in both the summary and the exit-exam section.
    expect(screen.getAllByText("CSEN 603").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(
        "This failed course is represented by an approved exit exam instead of a term placement.",
      ),
    ).toBeDefined();
  });

  it("shows an empty state when no accepted plan is visible yet", () => {
    planResult = { data: null };
    renderPage();

    expect(screen.getByText("No accepted plan yet")).toBeDefined();
    expect(screen.getByText(/not visible until your Coordinator accepts it/)).toBeDefined();
    // No plan content leaks into the empty state.
    expect(screen.queryByText("CSEN 601")).toBeNull();
    expect(screen.queryByText("Accepted by the Coordinator")).toBeNull();
  });

  it("shows a loading state while the plan is being fetched", () => {
    planResult = { data: null, isPending: true };
    renderPage();

    expect(screen.getByText("Loading your graduation plan…")).toBeDefined();
  });

  it("shows an error with a retry action when the plan cannot be loaded", () => {
    planResult = { data: null, isError: true, error: new Error("Could not load graduation plan.") };
    renderPage();

    expect(screen.getByRole("alert").textContent).toContain("Could not load graduation plan.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchMock).toHaveBeenCalledTimes(1);
  });

  it("redirects roles other than the advising student to the home page", () => {
    currentRole = "advisor";
    renderPage();

    expect(screen.getByTestId("location").textContent).toBe("/");
  });
});

describe("MyGraduationPlanPage", () => {
  beforeEach(() => {
    cleanup();
    currentRole = "advising-student";
    planResult = { data: acceptedPlan };
    exitExamResult = { data: [] };
    refetchMock.mockClear();
    exitExamRefetchMock.mockClear();
  });

  it("shows a pending exit-exam request awaiting the Coordinator's decision", () => {
    exitExamResult = { data: [pendingExitExamRequest] };
    renderPage();

    expect(screen.getByRole("heading", { name: "Exit exam request" })).toBeDefined();
    // The accepted plan fixture also references CSEN 603; assert at least one
    // occurrence and the pending status badge specific to the request card.
    expect(screen.getAllByText("CSEN 603").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Pending")).toBeDefined();
    expect(screen.getByText("Reason: Course not offered before graduation")).toBeDefined();
    expect(screen.getByText(/Awaiting the Coordinator\u2019s decision/)).toBeDefined();
  });

  it("shows the Coordinator's response for an approved exit-exam request", () => {
    exitExamResult = { data: [approvedExitExamRequest] };
    renderPage();

    expect(screen.getByText("Approved")).toBeDefined();
    expect(
      screen.getByText(
        "Coordinator\u2019s response: Approved: the exit exam will replace this course.",
      ),
    ).toBeDefined();
    expect(screen.getByText(/Decided/)).toBeDefined();
  });

  it("shows the Coordinator's response for a rejected exit-exam request", () => {
    exitExamResult = { data: [rejectedExitExamRequest] };
    renderPage();

    expect(screen.getByText("Rejected")).toBeDefined();
    expect(
      screen.getByText(
        "Coordinator\u2019s response: Rejected: the course is offered in the Spring term.",
      ),
    ).toBeDefined();
  });

  it("shows an empty state when no exit-exam request has been submitted", () => {
    renderPage();

    expect(screen.getByText("No exit-exam request has been submitted for you yet.")).toBeDefined();
  });

  it("shows the exit-exam request even when no accepted plan is visible yet", () => {
    planResult = { data: null };
    exitExamResult = { data: [approvedExitExamRequest] };
    renderPage();

    expect(screen.getByText("No accepted plan yet")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Exit exam request" })).toBeDefined();
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("shows a loading state while the exit-exam requests are being fetched", () => {
    exitExamResult = { data: [], isPending: true };
    renderPage();

    expect(screen.getByText("Loading your exit-exam request…")).toBeDefined();
  });

  it("shows an error with a retry action when the exit-exam requests cannot be loaded", () => {
    exitExamResult = {
      data: [],
      isError: true,
      error: new Error("Could not load exit-exam requests."),
    };
    renderPage();

    const alerts = screen.getAllByRole("alert");
    expect(
      alerts.some((node) => node.textContent?.includes("Could not load exit-exam requests.")),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry", hidden: true }));
  });
});
