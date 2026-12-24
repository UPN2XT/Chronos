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
  DELETE: vi.fn(),
}));

const account = vi.hoisted(() => ({
  data: { role: "advisor", id: "advisor-1", name: "Advisor" } as {
    role: string;
    id: string;
    name: string;
  } | null,
}));

const mockPreferences = vi.hoisted(() => ({ hasPreferences: true }));

vi.mock("../../shared/api/client", () => ({ apiClient: api }));
vi.mock("../accounts/session", () => ({
  useAccount: () => account,
}));
vi.mock("../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: ({ studentId }: { studentId: string }) => (
    <section data-testid="student-preferences-card" data-student-id={studentId}>
      {mockPreferences.hasPreferences
        ? "Submitted Scheduling Preferences: Prefer Tuesday morning"
        : "No scheduling preferences submitted. Preferences are optional and their absence does not block schedule creation or updates."}
    </section>
  ),
}));

const studentId = "507f1f77bcf86cd799439011";

function noScheduleResult(): WeeklySchedule {
  return {
    availability: "no-schedule",
    student: {
      id: studentId,
      fullName: "Advising Student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    schedule: null,
  };
}

function createdDraftSchedule(): WeeklySchedule {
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
      blockingIssues: ["No courses have been assigned."],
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

describe("Create open draft schedule for advising student", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mockPreferences.hasPreferences = true;
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  it.each(["advisor", "coordinator"])(
    "displays preferences and creates an open draft schedule for %s",
    async (role) => {
      account.data = { role, id: `${role}-1`, name: role };
      let currentSchedule = noScheduleResult();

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
            response: { ok: true, status: 200 },
          };
        }
        if (path === "/api/schedules/students/{studentId}") {
          return {
            data: currentSchedule,
            response: { ok: true, status: 200 },
          };
        }
        return { data: null, response: { ok: false, status: 404 } };
      });

      api.POST.mockImplementation(async () => {
        currentSchedule = createdDraftSchedule();
        return {
          data: currentSchedule,
          response: { ok: true, status: 201 },
        };
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("student-preferences-card")).toBeDefined();
      });

      expect(
        screen.getByText("Submitted Scheduling Preferences: Prefer Tuesday morning"),
      ).toBeDefined();

      const createSection = screen.getByRole("region", { name: "Create draft schedule" });
      expect(createSection).toBeDefined();

      const createButton = screen.getByRole("button", { name: "Create draft schedule" });
      expect(createButton).toBeDefined();
      expect(createButton.hasAttribute("disabled")).toBe(false);

      fireEvent.click(createButton);

      await waitFor(() => {
        expect(api.POST).toHaveBeenCalledWith("/api/schedules/students/{studentId}/draft", {
          params: { path: { studentId } },
        });
      });

      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Draft courses" })).toBeDefined();
      });
      expect(screen.getByText("No courses remain on this draft schedule.")).toBeDefined();
      expect(screen.getByText("Draft validation issues")).toBeDefined();
      expect(screen.queryByRole("region", { name: "Create draft schedule" })).toBeNull();
    },
  );

  it("allows draft schedule creation when student submitted no preferences", async () => {
    mockPreferences.hasPreferences = false;
    account.data = { role: "coordinator", id: "coord-1", name: "Coordinator" };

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
          response: { ok: true, status: 200 },
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: noScheduleResult(),
          response: { ok: true, status: 200 },
        };
      }
      return { data: null, response: { ok: false, status: 404 } };
    });

    api.POST.mockResolvedValueOnce({
      data: createdDraftSchedule(),
      response: { ok: true, status: 201 },
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("student-preferences-card")).toBeDefined();
    });

    expect(
      screen.getByText(/No scheduling preferences submitted\. Preferences are optional/),
    ).toBeDefined();

    const createButton = screen.getByRole("button", { name: "Create draft schedule" });
    expect(createButton.hasAttribute("disabled")).toBe(false);

    fireEvent.click(createButton);

    await waitFor(() => {
      expect(api.POST).toHaveBeenCalled();
    });
  });

  it("does not show create draft schedule button to administrator or normal student", async () => {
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
          response: { ok: true, status: 200 },
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: noScheduleResult(),
          response: { ok: true, status: 200 },
        };
      }
      return { data: null, response: { ok: false, status: 404 } };
    });

    renderPage();

    await waitFor(() => {
      expect(
        screen.getByText("No schedule has been created for the current term yet."),
      ).toBeDefined();
    });

    expect(screen.queryByRole("region", { name: "Create draft schedule" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create draft schedule" })).toBeNull();
  });

  it("does not show create draft section when schedule already exists", async () => {
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };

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
          response: { ok: true, status: 200 },
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: createdDraftSchedule(),
          response: { ok: true, status: 200 },
        };
      }
      return { data: null, response: { ok: false, status: 404 } };
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Draft courses" })).toBeDefined();
    });

    expect(screen.queryByRole("region", { name: "Create draft schedule" })).toBeNull();
  });

  it("displays error message if draft schedule creation fails", async () => {
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };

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
          response: { ok: true, status: 200 },
        };
      }
      if (path === "/api/schedules/students/{studentId}") {
        return {
          data: noScheduleResult(),
          response: { ok: true, status: 200 },
        };
      }
      return { data: null, response: { ok: false, status: 404 } };
    });

    api.POST.mockResolvedValueOnce({
      error: { message: "A schedule already exists for this student in the current term." },
      response: { ok: false, status: 409 },
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create draft schedule" })).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Create draft schedule" }));

    await waitFor(() => {
      expect(
        screen.getByText("A schedule already exists for this student in the current term."),
      ).toBeDefined();
    });
  });
});
