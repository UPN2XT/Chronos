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

function incompleteDraftSchedule(revision = 1): WeeklySchedule {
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
      revision,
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

describe("Save advising student's incomplete schedule as a draft", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  it.each(["advisor", "coordinator"])(
    "allows %s to save an incomplete draft schedule and continue editing",
    async (role) => {
      account.data = { role, id: `${role}-1`, name: role };
      let currentSchedule = incompleteDraftSchedule(1);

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
            data: currentSchedule,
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

      api.PUT.mockImplementation(
        async (path: string, options?: { body?: { expectedRevision?: number } }) => {
          if (path === "/api/schedules/students/{studentId}/draft") {
            currentSchedule = {
              ...currentSchedule,
              schedule: {
                ...currentSchedule.schedule!,
                revision: (options?.body?.expectedRevision ?? 1) + 1,
              },
            };
            return {
              data: currentSchedule,
              response: { ok: true, status: 200 } as Response,
            };
          }
          return { data: null, response: { ok: false, status: 404 } as Response };
        },
      );

      renderPage();

      // Verify draft schedule section indicates incomplete
      expect(await screen.findByRole("region", { name: "Draft schedule" })).toBeDefined();
      expect(screen.getByText(/Draft schedule \(incomplete\)/i)).toBeDefined();

      const saveButton = screen.getByRole("button", { name: "Save as draft" });
      expect(saveButton).toBeDefined();

      fireEvent.click(saveButton);

      await waitFor(() => {
        expect(api.PUT).toHaveBeenCalledWith(
          "/api/schedules/students/{studentId}/draft",
          expect.objectContaining({
            params: { path: { studentId } },
            body: { expectedRevision: 1 },
          }),
        );
      });

      // Verify success confirmation message
      expect(
        await screen.findByText("Draft schedule saved. You can continue editing it at any time."),
      ).toBeDefined();
    },
  );

  it("shows error alert when saving draft schedule fails", async () => {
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
          data: incompleteDraftSchedule(1),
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

    api.PUT.mockImplementation(async () => {
      return {
        data: null,
        error: { message: "This draft schedule changed. Refresh it and try again." },
        response: { ok: false, status: 409 } as Response,
      };
    });

    renderPage();

    const saveButton = await screen.findByRole("button", { name: "Save as draft" });
    fireEvent.click(saveButton);

    expect(
      await screen.findByText("This draft schedule changed. Refresh it and try again."),
    ).toBeDefined();
  });

  it("shows published term slot groups and remaining capacity for a chosen draft course", async () => {
    const schedule = incompleteDraftSchedule(3);
    schedule.schedule!.blockingIssues = [];
    schedule.schedule!.courses = [
      { courseCode: "CSEN 501", courseName: "Computer Networks", mandatory: true, creditHours: 4 },
    ];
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
        return { data: schedule, response: { ok: true, status: 200 } as Response };
      if (path === "/api/schedules/students/{studentId}/eligible-draft-courses")
        return { data: [], response: { ok: true, status: 200 } as Response };
      if (path === "/api/schedules/students/{studentId}/draft-courses/{courseCode}/slots")
        return {
          data: {
            id: "offering-1",
            academicTermId: "term-1",
            academicTerm: {
              id: "term-1",
              name: "Winter 2026",
              academicYear: "2026/2027",
              season: "winter",
            },
            course: {
              code: "CSEN 501",
              name: "Computer Networks",
              creditHours: 4,
              courseType: "core",
              faculty: "MET",
            },
            revision: 1,
            published: true,
            slotCount: 2,
            maximumCapacity: 30,
            assignedStudentCount: 50,
            remainingCapacity: 0,
            instructors: ["Dr. Networks"],
            eligibleGroups: [{ major: "CS", semester: 5 }],
            slots: [
              {
                id: "lec",
                component: "lecture",
                groupNumber: "1",
                sessionNumber: 1,
                day: 0,
                startTime: "08:30",
                endTime: "10:30",
                room: "C1.101",
                instructor: "Dr. Networks",
                maximumCapacity: 30,
                assignedStudentCount: 26,
                remainingCapacity: 4,
              },
              {
                id: "tut",
                component: "tutorial",
                groupNumber: "1",
                sessionNumber: 1,
                day: 2,
                startTime: "10:30",
                endTime: "12:30",
                room: "C1.102",
                instructor: null,
                maximumCapacity: 24,
                assignedStudentCount: 24,
                remainingCapacity: 0,
              },
            ],
          },
          response: { ok: true, status: 200 } as Response,
        };
      return { data: null, response: { ok: false, status: 404 } as Response };
    });

    renderPage();
    fireEvent.change(await screen.findByLabelText("Chosen course"), {
      target: { value: "CSEN 501" },
    });

    expect(await screen.findByText("4 of 30 seats remaining")).toBeDefined();
    expect(screen.getByText("Full · 0 seats remaining")).toBeDefined();
    expect(screen.getByText("Dr. Networks")).toBeDefined();
    expect(api.GET).toHaveBeenCalledWith(
      "/api/schedules/students/{studentId}/draft-courses/{courseCode}/slots",
      { params: { path: { studentId, courseCode: "CSEN 501" } } },
    );
    expect(
      (screen.getByRole("button", { name: "Assign course slots" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(api.POST).not.toHaveBeenCalled();
  });
});
