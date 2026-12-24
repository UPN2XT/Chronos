// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { SchedulesPage } from "./SchedulesPage";
import type { WeeklySchedule } from "../../shared/api/schedules";

const api = vi.hoisted(() => ({
  GET: vi.fn(),
  DELETE: vi.fn(),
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
vi.mock("../accounts/session", () => ({
  useAccount: () => account,
}));
vi.mock("../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: () => <section>Preferences</section>,
}));

const studentId = "507f1f77bcf86cd799439011";

function schedule(
  courses: {
    courseCode: string;
    courseName: string;
    mandatory: boolean;
    creditHours: number | null;
  }[],
): WeeklySchedule {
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
      blockingIssues: [],
      updatedAt: "2026-02-01T00:00:00.000Z",
      courses,
      creditHourSummary: {
        selectedHours: 18,
        allowedHours: 30,
        extraHours: 2,
        remainingHours: 14,
      },
    },
  };
}

const draftCourses = [
  { courseCode: "CSEN 401", courseName: "Algorithms", mandatory: true, creditHours: 4 },
  { courseCode: "HUM 201", courseName: "Humanities", mandatory: false, creditHours: 2 },
];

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

describe("Draft course removal and credit-hour summary", () => {
  afterEach(() => {
    cleanup();
    api.GET.mockReset();
    api.DELETE.mockReset();
    api.POST.mockReset();
    account.data = { role: "advisor", id: "advisor-1", name: "Advisor" };
  });

  function mockReads(result = schedule(draftCourses)) {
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
          response: { ok: true },
        };
      if (path === "/api/schedules/students/{studentId}/eligible-draft-courses")
        return {
          data: [{ code: "HUM 201", name: "Humanities", creditHours: 2 }],
          response: { ok: true },
        };
      return { data: result, response: { ok: true } };
    });
  }

  it.each(["advisor", "coordinator"])("lets %s remove a non-mandatory course", async (role) => {
    account.data = { role, id: `${role}-1`, name: role };
    mockReads();
    api.DELETE.mockResolvedValue({
      data: schedule([
        { courseCode: "CSEN 401", courseName: "Algorithms", mandatory: true, creditHours: 4 },
      ]),
      response: { ok: true },
    });
    renderPage();

    expect(await screen.findByRole("region", { name: "Draft courses" })).toBeTruthy();
    expect(screen.getByLabelText("Credit hour summary")).toBeTruthy();
    expect(screen.getByText("18 hours")).toBeTruthy();
    expect(screen.getByText("30 hours")).toBeTruthy();
    expect(screen.getByText("2 hours")).toBeTruthy();
    expect(screen.getByText("14 hours")).toBeTruthy();
    expect(screen.getByText("Mandatory — cannot be removed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove CSEN 401 Algorithms" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove HUM 201 Humanities" }));
    expect(screen.getByRole("dialog", { name: "Remove HUM 201?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove course" }));

    await waitFor(() => expect(api.DELETE).toHaveBeenCalledTimes(1));
    expect(api.DELETE).toHaveBeenCalledWith(
      "/api/schedules/students/{studentId}/draft-courses/{courseCode}",
      {
        params: { path: { studentId, courseCode: "HUM 201" } },
        body: { expectedRevision: 1 },
      },
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove HUM 201 Humanities" })).toBeNull(),
    );
    expect(screen.getByText("CSEN 401")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Weekly schedule" })).toBeTruthy();
  });

  it("keeps the course on screen when the backend rejects it", async () => {
    mockReads();
    api.DELETE.mockResolvedValue({
      data: undefined,
      error: { message: "Mandatory courses cannot be removed from the draft schedule." },
      response: { ok: false, status: 409 },
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove HUM 201 Humanities" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove course" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Mandatory courses cannot be removed from the draft schedule.",
    );
    expect(screen.getByRole("button", { name: "Remove HUM 201 Humanities" })).toBeTruthy();
  });

  it("disables removal while the request is pending", async () => {
    mockReads();
    let finish: (value: unknown) => void = () => {};
    api.DELETE.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove HUM 201 Humanities" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove course" }));
    await waitFor(() => expect(api.DELETE).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Please wait…" }).hasAttribute("disabled")).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Please wait…" }));
    expect(api.DELETE).toHaveBeenCalledTimes(1);
    finish({
      data: schedule([
        { courseCode: "CSEN 401", courseName: "Algorithms", mandatory: true, creditHours: 4 },
      ]),
      response: { ok: true },
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove HUM 201 Humanities" })).toBeNull(),
    );
  });

  it("does not offer removal to an administrator, a student, or a non-draft schedule", async () => {
    account.data = { role: "administrator", id: "admin-1", name: "Administrator" };
    mockReads();
    renderPage();
    expect(await screen.findByRole("region", { name: "Weekly schedule" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Draft courses" })).toBeNull();

    cleanup();
    account.data = { role: "advising-student", id: studentId, name: "Advising Student" };
    mockReads();
    renderPage("/timetable");
    expect(await screen.findByRole("region", { name: "Weekly schedule" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove HUM 201 Humanities" })).toBeNull();

    cleanup();
    account.data = { role: "coordinator", id: "coordinator-1", name: "Coordinator" };
    const released = schedule(draftCourses);
    released.schedule!.stage = "review-ready";
    mockReads(released);
    renderPage();
    expect(await screen.findByRole("region", { name: "Weekly schedule" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Draft courses" })).toBeNull();
  });

  it("lets staff add an eligible non-mandatory course to the draft", async () => {
    mockReads();
    api.POST.mockResolvedValue({
      data: schedule([
        { courseCode: "CSEN 401", courseName: "Algorithms", mandatory: true, creditHours: 4 },
        { courseCode: "HUM 201", courseName: "Humanities", mandatory: false, creditHours: 2 },
      ]),
      response: { ok: true },
    });
    renderPage();

    expect(await screen.findByRole("region", { name: "Add eligible course" })).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByRole("combobox", { name: "Eligible course" }))
          .getByRole("option", { name: "HUM 201 · Humanities" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Eligible course" }), {
      target: { value: "HUM 201" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add course" }));

    await waitFor(() => expect(api.POST).toHaveBeenCalledTimes(1));
    expect(api.POST).toHaveBeenCalledWith("/api/schedules/students/{studentId}/draft-courses", {
      params: { path: { studentId } },
      body: { courseCode: "HUM 201", expectedRevision: 1 },
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("combobox", { name: "Eligible course" }) as HTMLSelectElement).value,
      ).toBe(""),
    );
  });
});
