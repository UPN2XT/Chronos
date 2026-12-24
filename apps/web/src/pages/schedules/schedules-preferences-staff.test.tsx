// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { SchedulesPage } from "./SchedulesPage";
import type { WeeklySchedule } from "../../shared/api/schedules";

const mockAccount = vi.hoisted(() => ({
  data: { role: "advisor", id: "advisor-1", name: "Advisor" } as {
    role: string;
    id: string;
    name: string;
  } | null,
}));

const mockSchedule = vi.hoisted(() => ({
  data: null as WeeklySchedule | null,
  isPending: false,
  isError: false,
  refetch: vi.fn(),
}));

const mockStudents = vi.hoisted(() => ({
  data: [
    {
      id: "student-adv-1",
      fullName: "Advising Student One",
      studentId: "64-10001",
      studentType: "advising-student" as const,
    },
    {
      id: "student-norm-1",
      fullName: "Normal Student One",
      studentId: "64-20002",
      studentType: "normal-student" as const,
    },
  ],
  isPending: false,
  isError: false,
  refetch: vi.fn(),
}));

const mockPreferences = vi.hoisted(() => ({ empty: false }));

vi.mock("../accounts/session", () => ({
  useAccount: () => mockAccount,
}));

vi.mock("../../shared/api/schedules", () => ({
  useScheduleStudents: () => mockStudents,
  useWeeklySchedule: () => mockSchedule,
  scheduleUnavailableMessages: {
    "not-released": "Your schedule is not released.",
    "no-current-term": "No current term.",
    "no-schedule": "No schedule has been generated yet.",
  },
}));

vi.mock("../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: ({ studentId }: { studentId: string }) => (
    <section data-testid="student-preferences-card" data-student-id={studentId}>
      {mockPreferences.empty
        ? "No scheduling preferences submitted"
        : `Preferences for ${studentId}`}
    </section>
  ),
}));

function setSelectedStudent(
  role: string,
  studentType: "advising-student" | "normal-student" = "advising-student",
) {
  const isAdvisingStudent = studentType === "advising-student";
  mockAccount.data = { role, id: `${role}-1`, name: role };
  mockSchedule.data = {
    availability: "available",
    student: {
      id: isAdvisingStudent ? "student-adv-1" : "student-norm-1",
      fullName: isAdvisingStudent ? "Advising Student One" : "Normal Student One",
      studentId: isAdvisingStudent ? "64-10001" : "64-20002",
      studentType,
    },
    academicTerm: { id: "term-1", name: "Winter 2026" },
    schedule: {
      id: "sched-1",
      kind: isAdvisingStudent ? "advising" : "standard",
      stage: "draft",
      revision: 1,
      blockingIssues: ["Incomplete courses"],
      updatedAt: "2026-10-09T10:00:00.000Z",
      sessions: [],
      daysOff: [],
      term: { id: "term-1", name: "Winter 2026", academicYear: "2026/2027" },
      workflow: { status: "draft" },
    },
  } as unknown as WeeklySchedule;
}

function renderSchedule(studentId = "student-adv-1") {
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

describe("Advisor / Coordinator draft schedule preferences view", () => {
  afterEach(() => {
    cleanup();
    mockPreferences.empty = false;
    mockSchedule.data = null;
    mockAccount.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  it.each(["advisor", "coordinator"])("shows preferences to %s for an advising student", (role) => {
    setSelectedStudent(role);
    renderSchedule();

    expect(screen.getByTestId("student-preferences-card").getAttribute("data-student-id")).toBe(
      "student-adv-1",
    );
  });

  it("does not show the advisor/coordinator-only preferences card to administrators", () => {
    setSelectedStudent("administrator");
    renderSchedule();

    expect(screen.queryByTestId("student-preferences-card")).toBeNull();
    expect(screen.getByRole("region", { name: "Student and schedule details" })).toBeDefined();
  });

  it("does not render preferences for a normal student", () => {
    setSelectedStudent("coordinator", "normal-student");
    renderSchedule("student-norm-1");

    expect(screen.queryByTestId("student-preferences-card")).toBeNull();
  });

  it("keeps the draft schedule visible when the advising student has no preferences", () => {
    mockPreferences.empty = true;
    setSelectedStudent("coordinator");
    renderSchedule();

    expect(screen.getByText("No scheduling preferences submitted")).toBeDefined();
    expect(screen.getByRole("region", { name: "Student and schedule details" })).toBeDefined();
    expect(screen.getByRole("region", { name: "Weekly schedule" })).toBeDefined();
    expect(screen.getByText("Draft validation issues")).toBeDefined();
  });
});
