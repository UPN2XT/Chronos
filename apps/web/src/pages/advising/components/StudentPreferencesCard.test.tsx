// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudentPreferencesCard } from "./StudentPreferencesCard";
import type { PreferencesView } from "../preferences-queries";

const mockState = vi.hoisted(() => ({
  data: null as PreferencesView | null,
  isPending: false,
  isFetching: false,
  isError: false,
  errorMessage: "",
  refetch: vi.fn(),
}));

vi.mock("../preferences-queries", () => ({
  useStudentSchedulingPreferences: () => ({
    data: mockState.data,
    isPending: mockState.isPending,
    isFetching: mockState.isFetching,
    isError: mockState.isError,
    error: mockState.isError ? new Error(mockState.errorMessage) : null,
    refetch: mockState.refetch,
  }),
}));

const sampleView: PreferencesView = {
  academicTerm: {
    id: "term-1",
    name: "Winter 2026",
    advisingDeadline: "2026-10-10T20:59:59.000Z",
    timezone: "Africa/Cairo",
  },
  revision: 1,
  preferences: [
    { kind: "day-off", day: 0 },
    { kind: "day", direction: "preferred", day: 1 },
    { kind: "time", direction: "avoided", day: null, startTime: "14:00", endTime: "16:00" },
    { kind: "group", offeringId: "offering-1", component: "lecture", groupNumber: "L1" },
  ],
  note: "Need Sunday off for work commitments.",
  updatedAt: "2026-10-09T12:30:00.000Z",
  canEdit: true,
  groups: [
    {
      offeringId: "offering-1",
      courseCode: "CSEN 501",
      component: "lecture",
      groupNumber: "L1",
    },
  ],
};

describe("StudentPreferencesCard", () => {
  afterEach(() => {
    cleanup();
    mockState.data = null;
    mockState.isPending = false;
    mockState.isFetching = false;
    mockState.isError = false;
    mockState.errorMessage = "";
    mockState.refetch.mockClear();
  });

  it("renders ranked scheduling preferences with priority badges and formatted variants", () => {
    mockState.data = sampleView;

    render(<StudentPreferencesCard studentId="student-1" />);

    expect(screen.getByText("Submitted Scheduling Preferences")).toBeDefined();
    expect(screen.getByText("Winter 2026")).toBeDefined();
    expect(screen.getByText(/^Last updated /).textContent).toMatch(/^Last updated /);

    // Priority badges
    expect(screen.getByText("#1")).toBeDefined();
    expect(screen.getByText("#2")).toBeDefined();
    expect(screen.getByText("#3")).toBeDefined();
    expect(screen.getByText("#4")).toBeDefined();

    // Preference variants
    expect(screen.getByText("Desired Day Off: Sunday")).toBeDefined();
    expect(screen.getByText("Prefer Monday")).toBeDefined();
    expect(screen.getByText("Avoid 14:00 – 16:00")).toBeDefined();
    expect(screen.getByText("CSEN 501 · Lecture Group L1")).toBeDefined();

    // Student Note
    expect(screen.getByTestId("student-preference-note").textContent).toContain(
      "Need Sunday off for work commitments.",
    );

    // Advisory Policy notice
    expect(screen.getByText(/Academic Policy Notice:/i)).toBeDefined();
  });

  it("renders a clear non-blocking empty state when student submitted no preferences", () => {
    mockState.data = {
      ...sampleView,
      revision: 0,
      preferences: [],
      note: "",
      updatedAt: null,
    };

    render(<StudentPreferencesCard studentId="student-1" />);

    expect(screen.getByTestId("preferences-empty-state")).toBeDefined();
    expect(screen.getByText("No scheduling preferences submitted")).toBeDefined();
    expect(
      screen.getByText(/A student who submitted no preferences may still receive a schedule/i),
    ).toBeDefined();
    expect(screen.getByText("No submissions")).toBeDefined();
    expect(
      screen.getByText(
        /The Advisor or Coordinator may satisfy submitted preferences when feasible but must preserve all academic and scheduling rules/i,
      ),
    ).toBeDefined();
  });

  it("distinguishes a saved note-only submission from a student who never submitted", () => {
    mockState.data = {
      ...sampleView,
      preferences: [],
      note: "Please avoid early mornings if possible.",
      updatedAt: null,
    };

    render(<StudentPreferencesCard studentId="student-1" />);

    expect(screen.getByText("Submission recorded")).toBeDefined();
    expect(screen.getByText("No ranked preferences submitted")).toBeDefined();
    expect(screen.getByTestId("student-preference-note").textContent).toContain(
      "Please avoid early mornings if possible.",
    );
    expect(screen.queryByText("No scheduling preferences submitted")).toBeNull();
  });

  it("refreshes preferences on demand", () => {
    mockState.data = sampleView;

    render(<StudentPreferencesCard studentId="student-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh preferences" }));

    expect(mockState.refetch).toHaveBeenCalledOnce();
  });

  it("displays loading state while preferences are pending", () => {
    mockState.isPending = true;

    render(<StudentPreferencesCard studentId="student-1" />);

    expect(screen.getByRole("status")).toBeDefined();
  });

  it("displays error message and retry option on request failure", () => {
    mockState.isError = true;
    mockState.errorMessage = "Failed to load preferences.";

    render(<StudentPreferencesCard studentId="student-1" />);

    expect(screen.getByRole("alert").textContent).toContain("We couldn’t load this information.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });
});
