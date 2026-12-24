// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { apiClient } from "../../shared/api/client";
import {
  advisingStudentsQuery,
  advisorFilterChoices,
  hasAdvisingStudentFilters,
  type AdvisingStudentFilterOptions,
  type AdvisingStudentFilters,
} from "./advising-student-filters";

const myId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const otherId = "bbbbbbbbbbbbbbbbbbbbbbbb";

const state = vi.hoisted(() => ({
  students: {
    data: [] as unknown[] | undefined,
    isPending: false,
    isError: false,
    error: null as Error | null,
  },
  calls: [] as unknown[][],
  refetch: vi.fn(),
}));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { id: myId, role: "advisor" }, isPending: false, isError: false }),
}));
vi.mock("../accounts/components/StudentDetailsDrawer", () => ({
  StudentDetailsDrawer: () => <h2 id="drawerStudentName">Mariam El-Sayed</h2>,
}));
vi.mock("./queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./queries")>()),
  useAdvisingStudents: (...args: unknown[]) => {
    state.calls.push(args);
    return { ...state.students, refetch: state.refetch };
  },
  useAdvisingStudentFilterOptions: () => ({ data: options, isError: false, error: null }),
}));

const { AdvisingStudentsPage } = await import("./AdvisingStudentsPage");
const { advisingStudentsQueryKey, fetchAdvisingStudents } = await import("./queries");

const options: AdvisingStudentFilterOptions = {
  advisors: [
    { id: otherId, fullName: "Dr. Salma Adel", email: "salma@chronos.example" },
    { id: myId, fullName: "Dr. Ayman Mostafa", email: "ayman@chronos.example" },
  ],
  majors: ["CS", "DMET"],
  advisingReasons: ["probation", "failed-courses"],
  scheduleStatuses: ["not-started", "ready-for-student-review", "processed"],
  pendingRequestTypes: ["mandatory-course-removal"],
};

const mariam = {
  id: "student-1",
  fullName: "Mariam El-Sayed",
  email: "mariam.elsayed@student.chronos.example",
  studentType: "advising-student",
  studentId: "64-12345",
  major: "CS",
  currentSemester: 6,
  academicStanding: "probation",
  assignedAdvisor: { id: myId, fullName: "Dr. Ayman Mostafa", email: "ayman@chronos.example" },
  accountStatus: "active",
  schedule: { status: "draft", blockingStep: null, updatedAt: null },
};

const lastFilters = () => state.calls.at(-1)?.[1] as AdvisingStudentFilters;
const renderPage = () =>
  render(
    <MemoryRouter>
      <AdvisingStudentsPage />
    </MemoryRouter>,
  );
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

beforeEach(() => {
  state.students = { data: [mariam], isPending: false, isError: false, error: null };
  state.calls = [];
  state.refetch.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Advising student filter helpers", () => {
  it("sends only selected filters, together with the search", () => {
    expect(advisingStudentsQuery("", {})).toEqual({});
    expect(
      advisingStudentsQuery("Mariam", {
        assignedAdvisorId: myId,
        major: "CS",
        advisingReason: undefined,
        scheduleStatus: "processed",
        pendingRequestType: "mandatory-course-removal",
      }),
    ).toEqual({
      q: "Mariam",
      assignedAdvisorId: myId,
      major: "CS",
      scheduleStatus: "processed",
      pendingRequestType: "mandatory-course-removal",
    });
  });

  it("detects whether any filter is selected", () => {
    expect(hasAdvisingStudentFilters({})).toBe(false);
    expect(hasAdvisingStudentFilters({ major: undefined })).toBe(false);
    expect(hasAdvisingStudentFilters({ advisingReason: "transfer" })).toBe(true);
  });

  it("offers the signed-in Advisor as My assigned students, then every other Advisor", () => {
    expect(advisorFilterChoices(options.advisors, myId)).toEqual([
      { value: myId, label: "My assigned students" },
      { value: otherId, label: "Dr. Salma Adel" },
    ]);
  });

  it("uses distinct query keys for distinct filter combinations", () => {
    expect(advisingStudentsQueryKey("", {})).toEqual(["advising-students", {}]);
    expect(advisingStudentsQueryKey("", { major: "CS" })).not.toEqual(
      advisingStudentsQueryKey("", { major: "DMET" }),
    );
    expect(advisingStudentsQueryKey("", { major: "CS", scheduleStatus: "processed" })).toEqual(
      advisingStudentsQueryKey("", { scheduleStatus: "processed", major: "CS" }),
    );
  });

  it("requests the advising list with the combined filters", async () => {
    const get = vi.spyOn(apiClient, "GET").mockResolvedValue({
      data: [],
      response: new Response(null, { status: 200 }),
    } as never);
    await fetchAdvisingStudents("", { assignedAdvisorId: otherId, major: "DMET" });
    expect(get).toHaveBeenCalledWith("/api/advising/students", {
      params: { query: { assignedAdvisorId: otherId, major: "DMET" } },
    });
  });

  it("reports a failed list request", async () => {
    vi.spyOn(apiClient, "GET").mockResolvedValue({
      error: { message: "Select a valid major." },
      response: new Response(null, { status: 400 }),
    } as never);
    await expect(fetchAdvisingStudents("", { major: "x" })).rejects.toThrow(
      "Could not load advising students.",
    );
  });
});

describe("Advising students page filters", () => {
  it("opens details in a modal without replacing results and restores focus on close", () => {
    renderPage();
    const table = screen.getByRole("table");
    const trigger = within(table).getByRole("button", {
      name: "View advising details for Mariam El-Sayed",
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Mariam El-Sayed" });
    expect(table.isConnected).toBe(true);
    expect(document.activeElement).toBe(within(dialog).getByRole("heading"));
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows the five labelled filters and the unfiltered list", () => {
    renderPage();
    for (const label of [
      "Advisor",
      "Major",
      "Advising Reason",
      "Schedule Status",
      "Pending Request Type",
    ]) {
      expect(select(label).value).toBe("");
    }
    expect(screen.getByRole("heading", { name: "All advising students" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mariam El-Sayed/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(advisingStudentsQuery("", lastFilters())).toEqual({});
  });

  it("lists My assigned students for the signed-in Advisor and other Advisors by name", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const advisorOptions = within(select("Advisor"))
      .getAllByRole("option")
      .map((option) => [(option as HTMLOptionElement).value, option.textContent]);
    expect(advisorOptions).toEqual([
      ["", "All Advisors"],
      [myId, "My assigned students"],
      [otherId, "Dr. Salma Adel"],
    ]);
  });

  it("combines selected filters in the list request", () => {
    renderPage();
    fireEvent.change(select("Advisor"), { target: { value: myId } });
    fireEvent.change(select("Major"), { target: { value: "CS" } });
    fireEvent.change(select("Schedule Status"), { target: { value: "processed" } });
    expect(lastFilters()).toMatchObject({
      assignedAdvisorId: myId,
      major: "CS",
      scheduleStatus: "processed",
    });

    fireEvent.change(select("Advisor"), { target: { value: otherId } });
    fireEvent.change(select("Advising Reason"), { target: { value: "failed-courses" } });
    fireEvent.change(select("Pending Request Type"), {
      target: { value: "mandatory-course-removal" },
    });
    expect(advisingStudentsQuery("", lastFilters())).toEqual({
      assignedAdvisorId: otherId,
      major: "CS",
      advisingReason: "failed-courses",
      scheduleStatus: "processed",
      pendingRequestType: "mandatory-course-removal",
    });
    expect(screen.getByRole("heading", { name: "Filtered advising students" })).toBeTruthy();
  });

  it("removes a single filter when its All option is chosen", () => {
    renderPage();
    fireEvent.change(select("Major"), { target: { value: "CS" } });
    fireEvent.change(select("Major"), { target: { value: "" } });
    expect(advisingStudentsQuery("", lastFilters())).toEqual({});
  });

  it("clears every filter and restores the unfiltered list request", () => {
    renderPage();
    fireEvent.change(select("Advisor"), { target: { value: myId } });
    fireEvent.change(select("Major"), { target: { value: "DMET" } });
    fireEvent.change(select("Advising Reason"), { target: { value: "probation" } });
    fireEvent.change(select("Schedule Status"), { target: { value: "not-started" } });
    fireEvent.change(select("Pending Request Type"), {
      target: { value: "mandatory-course-removal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    for (const label of [
      "Advisor",
      "Major",
      "Advising Reason",
      "Schedule Status",
      "Pending Request Type",
    ]) {
      expect(select(label).value).toBe("");
    }
    expect(advisingStudentsQuery("", lastFilters())).toEqual({});
    expect(screen.getByRole("heading", { name: "All advising students" })).toBeTruthy();
  });

  it("explains an empty filtered result without showing an error", () => {
    state.students = { data: [], isPending: false, isError: false, error: null };
    renderPage();
    fireEvent.change(select("Major"), { target: { value: "DMET" } });
    expect(screen.getByText("No advising students match the selected filters.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the existing loading and error states", () => {
    state.students = { data: undefined, isPending: true, isError: false, error: null };
    renderPage();
    expect(screen.getByText("Loading advising students…")).toBeTruthy();
    cleanup();

    state.students = {
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error("Could not load advising students."),
    };
    renderPage();
    expect(screen.getByText("Could not load advising students.")).toBeTruthy();
    fireEvent.change(select("Major"), { target: { value: "CS" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.refetch).toHaveBeenCalledOnce();
    expect(lastFilters().major).toBe("CS");
  });
});
