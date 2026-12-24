// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceNavigation } from "../../app/WorkspaceLayout";
import { titleFor } from "../../app/RouteMetadata";
import { InsightsPage } from "./InsightsPage";
import { StudentRecommendationsSection } from "./components/StudentRecommendationsSection";
import type {
  GroupAnalysisResponse,
  InsightsSummaryDetailResponse,
  InsightsTrendsResponse,
  StudentRecommendationsResponse,
} from "./queries";

const mocks = vi.hoisted(() => ({
  account: {
    id: "staff-1",
    role: "coordinator" as
      | "normal-student"
      | "advising-student"
      | "advisor"
      | "coordinator"
      | "administrator",
    name: "Dr. Salma Fictional",
  },
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({
    data: mocks.account,
    isPending: false,
    isError: false,
  }),
}));

vi.mock("../../shared/api/client", () => ({
  apiClient: {
    GET: mocks.get,
    POST: mocks.post,
  },
}));

vi.mock("../accounts/components/StudentDetailsDrawer", () => ({
  StudentDetailsDrawer: ({ studentId, onClose }: { studentId: string; onClose: () => void }) => (
    <div data-testid="mock-student-drawer">
      <h2 id="drawerStudentName">Drawer for {studentId}</h2>
      <button type="button" onClick={onClose}>
        Close drawer
      </button>
    </div>
  ),
}));

function makeTrends(overrides: Partial<InsightsTrendsResponse> = {}): InsightsTrendsResponse {
  return {
    scope: {
      role: "coordinator",
      scopeType: "all-students",
      label: "All students (normal and advising)",
      studentCount: 12,
      totalScopeStudentCount: 12,
      filters: {
        major: null,
        semester: null,
        studentType: null,
        academicTermId: null,
      },
      termCount: 2,
      termsCovered: [
        {
          id: "term-1",
          name: "Winter 2025",
          academicYear: "2025/2026",
          season: "winter",
          startsAt: "2025-10-01T00:00:00.000Z",
          endsAt: "2026-01-25T00:00:00.000Z",
        },
        {
          id: "term-2",
          name: "Spring 2026",
          academicYear: "2025/2026",
          season: "spring",
          startsAt: "2026-02-15T00:00:00.000Z",
          endsAt: "2026-06-15T00:00:00.000Z",
        },
      ],
    },
    filterOptions: {
      majors: ["CS", "DMET"],
      semesters: [3, 5, 7],
      terms: [
        { id: "term-1", name: "Winter 2025", academicYear: "2025/2026", season: "winter" },
        { id: "term-2", name: "Spring 2026", academicYear: "2025/2026", season: "spring" },
      ],
      studentTypes: ["normal-student", "advising-student"],
    },
    gpaTrend: [
      {
        academicTermId: "term-1",
        termName: "Winter 2025",
        academicYear: "2025/2026",
        season: "winter",
        startsAt: "2025-10-01T00:00:00.000Z",
        averageGpa: 2.45,
        studentCount: 10,
        probationCount: 2,
        goodStandingCount: 8,
      },
      {
        academicTermId: "term-2",
        termName: "Spring 2026",
        academicYear: "2025/2026",
        season: "spring",
        startsAt: "2026-02-15T00:00:00.000Z",
        averageGpa: null,
        studentCount: 0,
        probationCount: 0,
        goodStandingCount: 0,
      },
    ],
    standingTransitions: [
      {
        academicTermId: "term-1",
        termName: "Winter 2025",
        academicYear: "2025/2026",
        season: "winter",
        probationCount: 2,
        goodStandingCount: 8,
        movedOntoProbation: 1,
        movedOffProbation: 1,
        stayedOnProbation: 1,
      },
    ],
    courseRates: [
      {
        academicTermId: "term-1",
        termName: "Winter 2025",
        courseCode: "CSEN 401",
        courseName: "Computer Programming Lab",
        totalAttempts: 10,
        passedCount: 8,
        failedCount: 2,
        makeupCount: 2,
        makeupPassCount: 1,
        passRate: 0.8,
        failRate: 0.2,
        makeupRate: 0.2,
      },
    ],
    progress: {
      evaluatedStudentCount: 10,
      missingDataCount: 2,
      onTrackCount: 7,
      behindCount: 3,
      averageCompletedHours: null,
      averageExpectedHours: null,
      buckets: [
        { status: "on-track", label: "On track", studentCount: 7 },
        { status: "slightly-behind", label: "Slightly behind", studentCount: 2 },
        { status: "significantly-behind", label: "Significantly behind", studentCount: 1 },
        { status: "no-data", label: "No data", studentCount: 2 },
      ],
    },
    bachelorEligibility: {
      evaluatedStudentCount: 4,
      eligibleCount: 2,
      ineligibleCount: 2,
      notApplicableCount: 8,
      missingSem1To6Count: 1,
      missingEnglishRpwCount: 1,
      failedLimitExceededCount: 0,
    },
    advising: {
      advisingStudentCount: 5,
      reasonBreakdown: [{ reason: "Academic probation", count: 2 }],
      workflowStatuses: [{ status: "draft", count: 3, averageHoursInStatus: null }],
      blockingSteps: [{ blockingStep: "Advisor review", count: 2 }],
    },
    summaries: [
      {
        id: "multiple-failed-courses",
        category: "course-failures",
        title: "2 students with 2+ failed courses",
        description: "Students who have two or more unresolved failed courses.",
        count: 2,
        severity: "critical",
      },
    ],
    latestRecordAt: "2026-03-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeGroupAnalysis(overrides: Partial<GroupAnalysisResponse> = {}): GroupAnalysisResponse {
  return {
    scope: {
      role: "coordinator",
      scopeType: "all-students",
      label: "All students (normal and advising)",
      studentCount: 12,
      filters: { major: null, semester: null, studentType: null, academicTermId: null },
    },
    canRegenerate: true,
    analysis: {
      summary: "Two students moved onto or stayed on probation during Winter 2025.",
      conclusions: [
        {
          text: "CSEN 401 failure rate may be driven by prerequisite gaps.",
          citedMetric: "CSEN 401 Winter 2025 fail rate 20% (2/10 attempts)",
          isHypothesis: true,
        },
      ],
      recommendedActions: [
        {
          title: "Schedule advising check-ins for students with multiple failures",
          detail: "Prioritize mandatory retake planning before the advising deadline.",
          citedMetric: "2 students with 2+ failed courses",
          priority: "high",
        },
      ],
      scopeKey: "coordinator:all",
      model: "gemini-2.5-flash",
      generatedAt: "2026-03-02T14:30:00.000Z",
      latestRecordAt: "2026-03-01T10:00:00.000Z",
      isStale: true,
      staleReason: "New course attempt results were recorded after generation.",
      advisoryNotice:
        "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
    },
    ...overrides,
  };
}

function makeSummaryDetail(): InsightsSummaryDetailResponse {
  return {
    id: "multiple-failed-courses",
    title: "2 students with 2+ failed courses",
    description: "Students who have two or more unresolved failed courses.",
    scope: {
      role: "coordinator",
      scopeType: "all-students",
      label: "All students (normal and advising)",
    },
    count: 2,
    students: [
      {
        id: "student-42",
        fullName: "Nour Fictional",
        studentId: "52-1042",
        studentType: "advising-student",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        reason: "Failed CSEN 401 and MATH 301",
      },
    ],
  };
}

function makeStudentRecommendations(): StudentRecommendationsResponse {
  return {
    student: {
      id: "student-42",
      studentId: "52-1042",
      fullName: "Nour Fictional",
      studentType: "advising-student",
      major: "CS",
      currentSemester: 5,
      academicStanding: "probation",
    },
    canRegenerate: true,
    rulesContext: {
      targetTerm: {
        id: "term-2",
        name: "Spring 2026",
        season: "spring",
        academicYear: "2025/2026",
      },
      creditHourAllowance: {
        standardHours: 30,
        allowedHours: 23,
        reductionPercent: 25,
      },
      eligibleCourses: [
        {
          code: "CSEN 401",
          name: "Computer Programming Lab",
          creditHours: 4,
          offeringSeasons: ["spring"],
          isMandatory: true,
        },
        {
          code: "RPW 401",
          name: "Research Paper Writing",
          creditHours: 2,
          offeringSeasons: ["winter", "spring"],
          isMandatory: false,
        },
      ],
      bachelorEligibility: {
        eligible: false,
        missingCourses: ["CSEN 401"],
        failedCourses: ["CSEN 401"],
        englishComplete: false,
      },
      workflowStatus: "draft",
      blockingStep: "Advisor review",
    },
    recommendation: {
      assessment: "Student is on probation with a 23-hour cap for Spring 2026.",
      nextSteps: [
        {
          title: "Retake CSEN 401 and complete RPW 401",
          detail: "Stay within the 23-hour probation limit while clearing bachelor blockers.",
          citedFact: "Probation allowance 23 hrs; CSEN 401 mandatory; RPW 401 incomplete",
          category: "course-plan",
          recommendedCourses: ["CSEN 401", "RPW 401"],
        },
      ],
      scopeKey: "student:student-42",
      model: "gemini-2.5-flash",
      generatedAt: "2026-03-03T09:15:00.000Z",
      latestRecordAt: "2026-03-02T12:00:00.000Z",
      isStale: false,
      staleReason: null,
      advisoryNotice:
        "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
    },
    semesterHistory: [
      {
        id: "term-rec-1",
        academicTermId: "term-2",
        termName: "Spring 2026",
        academicYear: "2025/2026",
        termSeason: "spring",
        title: "Spring 2026 planning steps",
        body: "Focus on CSEN 401 and RPW 401 within your 23-hour limit.",
        steps: [
          {
            summary: "Prioritize CSEN 401",
            detail: "Offered this Spring and clears your semester 4 requirement.",
            factBasis: "CSEN 401 offered in Spring",
            actionUrl: "/academic-history",
          },
        ],
        actionUrl: "/academic-history",
        model: "gemini-2.5-flash-lite",
        generatedAt: "2026-02-15T06:00:00.000Z",
        latestRecordAt: "2026-02-14T18:00:00.000Z",
        notifiedAt: "2026-02-15T06:01:00.000Z",
        isStale: false,
        advisoryNotice:
          "AI-generated advisory guidance. It does not change academic records, statuses, schedules, or workflows.",
      },
    ],
  };
}

function renderWithQuery(ui: React.ReactElement, initialEntries = ["/insights"]) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.account = {
    id: "staff-1",
    role: "coordinator",
    name: "Dr. Salma Fictional",
  };
  mocks.get.mockReset();
  mocks.post.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("InsightsPage and navigation access", () => {
  it("shows Academic insights navigation only to staff roles and sets route title", () => {
    expect(titleFor("/insights")).toBe("Academic insights");
    for (const staffRole of ["advisor", "coordinator", "administrator"]) {
      const paths = workspaceNavigation(staffRole).map((item) => item.to);
      expect(paths).toContain("/insights");
    }
    for (const studentRole of ["normal-student", "advising-student"]) {
      const paths = workspaceNavigation(studentRole).map((item) => item.to);
      expect(paths).not.toContain("/insights");
    }
  });

  it.each(["normal-student", "advising-student"] as const)(
    "redirects %s away from /insights without calling staff endpoints",
    (studentRole) => {
      mocks.account = { id: "stu-1", role: studentRole, name: "Student Fictional" };

      renderWithQuery(
        <Routes>
          <Route path="/" element={<h1>Home page</h1>} />
          <Route path="/insights" element={<InsightsPage />} />
        </Routes>,
      );

      expect(screen.getByRole("heading", { name: "Home page" })).toBeTruthy();
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["advisor", "advisor-assigned", "Your assigned students"],
    ["coordinator", "all-students", "All students (normal and advising)"],
    ["administrator", "university", "Whole university"],
  ] as const)(
    "renders scope disclosure, university lower-is-better GPA wording, and empty-data labels for %s",
    async (role, scopeType, scopeLabel) => {
      mocks.account = { id: "staff-1", role, name: "Staff Fictional" };
      const trendsData = makeTrends({
        scope: {
          ...makeTrends().scope,
          role,
          scopeType,
          label: scopeLabel,
        },
      });
      mocks.get.mockImplementation(async (path: string) => {
        if (path === "/api/insights/trends") {
          return { data: trendsData, response: new Response(null, { status: 200 }) };
        }
        if (path === "/api/insights/group-analysis") {
          return {
            data: makeGroupAnalysis({ analysis: null }),
            response: new Response(null, { status: 200 }),
          };
        }
        return { data: undefined, response: new Response(null, { status: 404 }) };
      });

      renderWithQuery(<InsightsPage />);

      expect(await screen.findByRole("heading", { name: "Academic insights" })).toBeTruthy();
      const scopeSummary = await screen.findByLabelText("Active scope summary");
      expect(within(scopeSummary).getByText(scopeLabel)).toBeTruthy();
      expect(within(scopeSummary).getByText("12 students")).toBeTruthy();
      expect(within(scopeSummary).getByText("2 terms")).toBeTruthy();

      const gpa = screen.getByText("Term GPA trend").closest("details");
      expect(gpa?.open).toBe(false);
      gpa!.open = true;
      expect(
        screen.getByText(/Lower is better on the German scale \(0\.70 best, 5\.00 worst\)/),
      ).toBeTruthy();
      expect(screen.getByText("Average GPA by term")).toBeTruthy();
      const dataTable = screen.getByText("GPA data table").closest("details");
      expect(dataTable?.open).toBe(false);
      expect(screen.getByText("No graded results")).toBeTruthy();
      expect(screen.getAllByText("No data").length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText("0.00")).toBeNull();
    },
  );

  it("expands a flagged summary, loads scoped students, and opens StudentDetailsDrawer", async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === "/api/insights/trends") {
        return { data: makeTrends(), response: new Response(null, { status: 200 }) };
      }
      if (path === "/api/insights/group-analysis") {
        return {
          data: makeGroupAnalysis({ analysis: null }),
          response: new Response(null, { status: 200 }),
        };
      }
      if (path === "/api/insights/summaries/{summaryId}") {
        return { data: makeSummaryDetail(), response: new Response(null, { status: 200 }) };
      }
      return { data: undefined, response: new Response(null, { status: 404 }) };
    });

    renderWithQuery(<InsightsPage />);

    const summaryToggle = await screen.findByRole("button", {
      name: "2 students with 2+ failed courses",
    });
    expect(summaryToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(summaryToggle);
    expect(summaryToggle.getAttribute("aria-expanded")).toBe("true");

    const studentButton = await screen.findByRole("button", { name: /Nour Fictional/i });
    expect(within(studentButton).getByText(/Failed CSEN 401 and MATH 301/)).toBeTruthy();

    fireEvent.click(studentButton);
    expect(await screen.findByTestId("mock-student-drawer")).toBeTruthy();
    expect(screen.getByText("Drawer for student-42")).toBeTruthy();
  });

  it("refreshes stale AI on entry and keeps the cached summary with a retry if refresh fails", async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === "/api/insights/trends") {
        return { data: makeTrends(), response: new Response(null, { status: 200 }) };
      }
      if (path === "/api/insights/group-analysis") {
        return { data: makeGroupAnalysis(), response: new Response(null, { status: 200 }) };
      }
      return { data: undefined, response: new Response(null, { status: 404 }) };
    });

    mocks.post.mockResolvedValueOnce({
      data: undefined,
      error: { message: "AI provider timed out." },
      response: new Response(null, { status: 502 }),
    });

    renderWithQuery(<InsightsPage />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("AI provider timed out.");
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(
      "/api/insights/group-analysis/regenerate",
      expect.objectContaining({ body: {} }),
    );
    expect(screen.getByText("Advisory only")).toBeTruthy();
    expect(
      screen.getByText(/Out of date. New course attempt results were recorded after generation./),
    ).toBeTruthy();
    const details = screen.getByText("Conclusions and recommended actions").closest("details");
    expect(details?.open).toBe(false);
    details!.open = true;
    expect(screen.getByText(/gemini-2\.5-flash/)).toBeTruthy();
    expect(screen.getByText(/2 Mar 2026, 14:30 UTC/)).toBeTruthy();
    expect(screen.getByText("Suggested cause")).toBeTruthy();
    expect(screen.getByText(/CSEN 401 Winter 2025 fail rate 20% \(2\/10 attempts\)/)).toBeTruthy();

    expect(screen.getByText("Term GPA trend")).toBeTruthy();
    const fresh = makeGroupAnalysis();
    fresh.analysis = { ...fresh.analysis!, isStale: false, staleReason: null };
    mocks.post.mockResolvedValueOnce({ data: fresh, response: new Response() });
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Out of date/)).toBeNull());
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });

  it.each(["missing", "fresh", "empty"] as const)(
    "handles %s AI data without requiring a generate button",
    async (state) => {
      const result = makeGroupAnalysis();
      const fresh = {
        ...result,
        analysis: { ...result.analysis!, isStale: false, staleReason: null },
      };
      mocks.get.mockImplementation(async (path: string) => ({
        data:
          path === "/api/insights/trends"
            ? makeTrends({
                scope: { ...makeTrends().scope, studentCount: state === "empty" ? 0 : 12 },
              })
            : {
                ...fresh,
                scope: { ...result.scope, studentCount: state === "empty" ? 0 : 12 },
                analysis: state === "fresh" ? fresh.analysis : null,
              },
        response: new Response(),
      }));
      mocks.post.mockResolvedValue({ data: fresh, response: new Response() });

      renderWithQuery(<InsightsPage />);
      if (state === "empty") {
        expect(await screen.findByText("No students match this selection.")).toBeTruthy();
      } else {
        expect(await screen.findByText(fresh.analysis.summary)).toBeTruthy();
      }
      expect(mocks.post).toHaveBeenCalledTimes(state === "missing" ? 1 : 0);
      expect(screen.queryByRole("button", { name: /generate/i })).toBeNull();
    },
  );
});

describe("StudentRecommendationsSection", () => {
  it("renders the cached AI recommendation and semester notification history", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeStudentRecommendations(),
      response: new Response(null, { status: 200 }),
    });

    renderWithQuery(
      <StudentRecommendationsSection
        studentId="student-42"
        role="coordinator"
        viewerId="coord-1"
        assignedAdvisorId="advisor-1"
      />,
    );

    expect(
      await screen.findByText("Student is on probation with a 23-hour cap for Spring 2026."),
    ).toBeTruthy();
    expect(screen.queryByText("Not yet eligible")).toBeNull();
    expect(screen.getByText(/3 Mar 2026, 09:15 UTC/)).toBeTruthy();
    expect(screen.getByText(/Model: gemini-2\.5-flash-lite/)).toBeTruthy();
    expect(screen.getByText("Retake CSEN 401 and complete RPW 401")).toBeTruthy();
    expect(
      screen.getByText(/Probation allowance 23 hrs; CSEN 401 mandatory; RPW 401 incomplete/),
    ).toBeTruthy();

    expect(screen.getByText("Semester notifications sent")).toBeTruthy();
    expect(screen.getByText("Spring 2026 planning steps")).toBeTruthy();
    expect(screen.getByText("Prioritize CSEN 401")).toBeTruthy();
  });

  it("shows a quiet scope note and skips fetching when an advisor views an unassigned student", async () => {
    renderWithQuery(
      <StudentRecommendationsSection
        studentId="student-99"
        role="advisor"
        viewerId="advisor-1"
        assignedAdvisorId="advisor-2"
      />,
    );

    expect(
      screen.getByText("AI recommendations are only available for students assigned to you."),
    ).toBeTruthy();
    await waitFor(() => {
      expect(mocks.get).not.toHaveBeenCalled();
    });
  });
});
