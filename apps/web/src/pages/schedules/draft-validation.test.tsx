// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { SchedulesPage } from "./SchedulesPage";
import type { WeeklySchedule } from "../../shared/api/schedules";

const api = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  PUT: vi.fn(),
  DELETE: vi.fn(),
}));

const account = vi.hoisted(() => ({
  data: { role: "advisor", id: "advisor-1", name: "Advisor" } as {
    role: string;
    id: string;
    name: string;
  } | null,
}));

vi.mock("../../shared/api/client", () => ({ apiClient: api }));
vi.mock("../accounts/session", () => ({
  useAccount: () => account,
}));
vi.mock("../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: () => <div data-testid="student-preferences-card" />,
}));

const studentId = "507f1f77bcf86cd799439011";

function scheduleWithIssues(issues: string[]): WeeklySchedule {
  return {
    availability: "available",
    student: {
      id: studentId,
      fullName: "Advising Student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    schedule: {
      id: "schedule-1",
      revision: 1,
      kind: "advising",
      stage: "draft",
      workflow: { status: "draft", blockingStep: null, updatedAt: "2026-02-01T00:00:00.000Z" },
      groupNumber: null,
      term: {
        id: "term-1",
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
      },
      sessions: [],
      daysOff: [],
      blockingIssues: issues,
      updatedAt: "2026-02-01T00:00:00.000Z",
      courses: [],
    },
  };
}

function renderPage(path = `/timetable?student=${studentId}`) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/timetable" element={<SchedulesPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("View all validation issues in draft schedule", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  it("displays all validation issues when draft has blocking issues", async () => {
    const issues = [
      "CSEN 401: mandatory course is missing.",
      "CSEN 501: all 1 required tutorial sessions must be assigned.",
      "CSEN 502: prerequisite CSEN 301 is not completed.",
      "MATH 501: offering is unpublished.",
      "CSEN 501 and MATH 501: timetable clash.",
      "CSEN 501: slot exceeds capacity.",
      "Selected credit hours (22) exceed allowed limit (18 hours).",
    ];

    api.GET.mockImplementation(async (path: string) => {
      if (path === "/api/schedules/students") {
        return {
          data: [
            {
              id: studentId,
              fullName: "Advising Student",
              studentId: "64-10001",
              studentType: "advising-student",
            },
          ],
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: scheduleWithIssues(issues),
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}/eligible-draft-courses") {
        return {
          data: [],
          response: { ok: true, status: 200 } as Response,
        };
      }
      return { data: null, response: { ok: false, status: 404 } as Response };
    });

    renderPage();

    expect(await screen.findByRole("region", { name: "Schedule validation issues" })).toBeDefined();
    expect(screen.getByText("Draft validation issues")).toBeDefined();
    expect(screen.getByText("7 issues require attention")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Mark Ready for Student Review" })).toBeNull();

    for (const issue of issues) {
      expect(screen.getByText(issue)).toBeDefined();
    }
  });

  it("displays valid state when no issues remain in draft", async () => {
    api.GET.mockImplementation(async (path: string) => {
      if (path === "/api/schedules/students") {
        return {
          data: [
            {
              id: studentId,
              fullName: "Advising Student",
              studentId: "64-10001",
              studentType: "advising-student",
            },
          ],
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: scheduleWithIssues([]),
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}/eligible-draft-courses") {
        return {
          data: [],
          response: { ok: true, status: 200 } as Response,
        };
      }
      return { data: null, response: { ok: false, status: 404 } as Response };
    });

    renderPage();

    expect(await screen.findByRole("region", { name: "Schedule validation issues" })).toBeDefined();
    expect(screen.getByText("Draft schedule valid")).toBeDefined();
    expect(screen.getByText("Valid for review")).toBeDefined();
    expect(
      screen.getByText(/All validation checks passed: mandatory courses, required slots/i),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Mark Ready for Student Review" })).toBeDefined();
  });

  it("releases a valid draft from the staff timetable", async () => {
    api.GET.mockImplementation(async (path: string) => {
      if (path === "/api/schedules/students") {
        return {
          data: [
            {
              id: studentId,
              fullName: "Advising Student",
              studentId: "64-10001",
              studentType: "advising-student",
            },
          ],
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: scheduleWithIssues([]),
          response: { ok: true, status: 200 } as Response,
        };
      }
      return { data: [], response: { ok: true, status: 200 } as Response };
    });
    api.POST.mockResolvedValue({
      data: scheduleWithIssues([]),
      response: { ok: true, status: 200 } as Response,
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Mark Ready for Student Review" }));

    await waitFor(() => {
      expect(api.POST).toHaveBeenCalledWith("/api/schedules/students/{studentId}/review-ready", {
        params: { path: { studentId } },
        body: { expectedRevision: 1 },
      });
    });
  });

  it("does not expose the draft validation panel to administrators", async () => {
    account.data = { role: "administrator", id: "admin-1", name: "Administrator" };
    api.GET.mockImplementation(async (path: string) => {
      if (path === "/api/schedules/students") {
        return {
          data: [
            {
              id: studentId,
              fullName: "Advising Student",
              studentId: "64-10001",
              studentType: "advising-student",
            },
          ],
          response: { ok: true, status: 200 } as Response,
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: scheduleWithIssues(["CSEN 401: mandatory course is missing."]),
          response: { ok: true, status: 200 } as Response,
        };
      }
      return { data: [], response: { ok: true, status: 200 } as Response };
    });

    renderPage();

    expect(await screen.findByText(/Read-only schedule/)).toBeDefined();
    expect(screen.queryByRole("region", { name: "Schedule validation issues" })).toBeNull();
  });
});
