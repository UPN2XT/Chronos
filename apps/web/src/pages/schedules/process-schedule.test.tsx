// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { SchedulesPage } from "./SchedulesPage";

const api = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
}));

const account = vi.hoisted(() => ({
  data: { role: "advisor", id: "advisor-1", name: "Advisor" } as {
    role: string;
    id: string;
    name: string;
  } | null,
}));

vi.mock("../../shared/api/client", () => ({ apiClient: api }));
vi.mock("../accounts/session", () => ({ useAccount: () => account }));
vi.mock("../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: () => <div data-testid="student-preferences-card" />,
}));

const studentId = "507f1f77bcf86cd799439011";

function schedule(stage: "draft" | "review-ready" | "processed", issues: string[] = []) {
  const status =
    stage === "processed"
      ? "processed"
      : stage === "draft"
        ? "reopened"
        : "ready-for-student-review";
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
      revision: 3,
      kind: "advising",
      stage,
      workflow: {
        status,
        blockingStep: null,
        updatedAt: "2026-02-01T00:00:00.000Z",
      },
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
    },
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/timetable?student=${studentId}`]}>
        <Routes>
          <Route path="/timetable" element={<SchedulesPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function setupApi(currentSchedule: ReturnType<typeof schedule>) {
  api.GET.mockImplementation(async (path: string) => {
    if (path === "/api/schedules/students")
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
    if (path === "/api/schedules/students/{studentId}")
      return { data: currentSchedule, response: { ok: true, status: 200 } as Response };
    return { data: [], response: { ok: true, status: 200 } as Response };
  });
}

describe("Process advising schedule", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  it("confirms and processes the current review-ready revision", async () => {
    let currentSchedule = schedule("review-ready");
    setupApi(currentSchedule);
    api.POST.mockImplementation(async (path: string, options: { body: unknown }) => {
      expect(path).toBe("/api/schedules/students/{studentId}/process");
      expect(options.body).toEqual({ expectedRevision: 3 });
      currentSchedule = schedule("processed");
      return { data: currentSchedule, response: { ok: true, status: 200 } as Response };
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Process schedule" }));
    expect(
      await screen.findByRole("heading", { name: "Process this advising schedule?" }),
    ).toBeDefined();
    expect(screen.getByText(/student can view and download it afterward/i)).toBeDefined();
    fireEvent.click(screen.getAllByRole("button", { name: "Process schedule" }).at(-1)!);

    await waitFor(() => {
      expect(api.POST).toHaveBeenCalledWith("/api/schedules/students/{studentId}/process", {
        params: { path: { studentId } },
        body: { expectedRevision: 3 },
      });
    });
  });

  it("disables processing when current academic validation has blockers", async () => {
    setupApi(schedule("review-ready", ["A required lecture is no longer available."]));

    renderPage();
    const processButton = await screen.findByRole("button", { name: "Process schedule" });
    expect(processButton).toHaveProperty("disabled", true);
    expect(screen.getByText("A required lecture is no longer available.")).toBeDefined();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("does not expose processing to Administrators", async () => {
    account.data = { role: "administrator", id: "admin-1", name: "Administrator" };
    setupApi(schedule("review-ready"));

    renderPage();

    expect(await screen.findByText(/Read-only schedule/)).toBeDefined();
    expect(screen.queryByRole("region", { name: "Process advising schedule" })).toBeNull();
  });

  it("requires a reason and reopens the processed revision into a hidden draft", async () => {
    let currentSchedule = schedule("processed");
    setupApi(currentSchedule);
    api.GET.mockImplementation(async (path: string) => {
      if (path === "/api/schedules/students")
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
      if (path === "/api/schedules/students/{studentId}")
        return { data: currentSchedule, response: { ok: true, status: 200 } as Response };
      return { data: [], response: { ok: true, status: 200 } as Response };
    });
    api.POST.mockImplementation(async (path: string, options: { body: unknown }) => {
      expect(path).toBe("/api/schedules/students/{studentId}/reopen");
      expect(options.body).toEqual({ expectedRevision: 3, reason: "Correct course placement" });
      currentSchedule = schedule("draft");
      return { data: currentSchedule, response: { ok: true, status: 200 } as Response };
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Reopen schedule" }));
    expect(
      await screen.findByRole("heading", { name: "Reopen this advising schedule?" }),
    ).toBeDefined();
    expect(screen.getByText(/student will no longer be able to view or download/i)).toBeDefined();
    const submit = screen.getAllByRole("button", { name: "Reopen schedule" }).at(-1)!;
    expect(submit).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText(/Reason/), {
      target: { value: "Correct course placement" },
    });
    expect(submit).toHaveProperty("disabled", false);
    fireEvent.click(submit);

    await waitFor(() => {
      expect(api.POST).toHaveBeenCalledWith("/api/schedules/students/{studentId}/reopen", {
        params: { path: { studentId } },
        body: { expectedRevision: 3, reason: "Correct course placement" },
      });
    });
    expect(await screen.findByText(/Draft schedule/)).toBeDefined();
  });
});
