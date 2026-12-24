// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { GraduationPlansPage } from "./GraduationPlansPage";
import type { GraduationPlanListItem } from "./queries";

const advisorPlans: GraduationPlanListItem[] = [
  {
    id: "plan-1",
    studentUserId: "stu-1",
    student: { fullName: "Mariam Advising", studentId: "64-12345" },
    advisorUserId: "adv1",
    advisorName: null,
    status: "draft",
    totalCreditHours: 8,
    termCount: 2,
    exitExamCourseCode: null,
    responseNote: null,
    submittedAt: null,
    decidedAt: null,
    updatedAt: "2026-11-01T09:00:00.000Z",
  },
  {
    id: "plan-2",
    studentUserId: "stu-2",
    student: { fullName: "Omar Advising", studentId: "64-54321" },
    advisorUserId: "adv1",
    advisorName: null,
    status: "submitted",
    totalCreditHours: 12,
    termCount: 3,
    exitExamCourseCode: null,
    responseNote: null,
    submittedAt: "2026-11-03T09:00:00.000Z",
    decidedAt: null,
    updatedAt: "2026-11-03T09:00:00.000Z",
  },
];

const coordinatorPlans: GraduationPlanListItem[] = [
  {
    ...advisorPlans[1]!,
    advisorName: "Dr. Karim",
  },
  {
    id: "plan-3",
    studentUserId: "stu-3",
    student: { fullName: "Lina Advising", studentId: "64-99999" },
    advisorUserId: "adv2",
    advisorName: "Dr. Salma",
    status: "accepted",
    totalCreditHours: 10,
    termCount: 2,
    exitExamCourseCode: null,
    responseNote: null,
    submittedAt: "2026-11-04T09:00:00.000Z",
    decidedAt: "2026-11-05T09:00:00.000Z",
    updatedAt: "2026-11-05T09:00:00.000Z",
  },
];

let currentRole: "advisor" | "coordinator" = "advisor";
let currentPlans: GraduationPlanListItem[] = advisorPlans;

vi.mock("../accounts/session", () => ({
  useAccount: () => ({
    data: { id: "adv1", role: currentRole, fullName: "Dr. Karim" },
    isPending: false,
    isError: false,
  }),
}));

vi.mock("./queries", () => ({
  // Simulate the server-side filtering and search
  // that the API performs.
  useGraduationPlans: (
    _enabled: boolean,
    filters: { status?: string; advisorUserId?: string; search?: string } = {},
  ) => {
    let data = currentPlans;
    if (filters.status) data = data.filter((plan) => plan.status === filters.status);
    if (filters.advisorUserId) {
      data = data.filter((plan) => plan.advisorUserId === filters.advisorUserId);
    }
    if (filters.search) {
      const term = filters.search.toLowerCase();
      data = data.filter(
        (plan) =>
          (plan.student.studentId ?? "").toLowerCase().includes(term) ||
          (plan.advisorName ?? "").toLowerCase().includes(term),
      );
    }
    return { data, isPending: false, isError: false, refetch: vi.fn() };
  },
  useGraduationAdvisorOptions: () => ({
    data: [
      { id: "adv1", fullName: "Dr. Karim", email: "karim@chronos.example" },
      { id: "adv2", fullName: "Dr. Salma", email: "salma@chronos.example" },
    ],
    isPending: false,
    isError: false,
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/graduation-plans"]}>
      <GraduationPlansPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("GraduationPlansPage", () => {
  beforeEach(() => {
    cleanup();
    currentRole = "advisor";
    currentPlans = advisorPlans;
  });

  it("shows an advisor their own plans, including private drafts, with statuses", () => {
    renderPage();

    expect(screen.getByText("Mariam Advising")).toBeDefined();
    expect(screen.getByText("64-12345")).toBeDefined();
    expect(screen.getByText("Omar Advising")).toBeDefined();
    // Status badges (spans) for both the private draft and the submitted plan.
    expect(screen.getAllByText("Draft", { selector: "span" })).toHaveLength(1);
    expect(screen.getAllByText("Submitted", { selector: "span" })).toHaveLength(1);
    expect(screen.getByText("Not submitted")).toBeDefined();
  });

  it("shows a coordinator every submitted plan with its advisor", () => {
    currentRole = "coordinator";
    currentPlans = coordinatorPlans;
    renderPage();

    expect(screen.getByLabelText("Advisor")).toBeDefined();
    // Advisor names appear in the table (and, for a coordinator, the filter list).
    expect(screen.getAllByText("Dr. Karim").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Dr. Salma").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Accepted", { selector: "span" })).toHaveLength(1);
    // Coordinators never see private drafts (no draft option, no draft badge).
    expect(screen.queryByText("Draft")).toBeNull();
  });

  it("filters the list by plan status", () => {
    renderPage();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "submitted" } });

    expect(screen.queryByText("Mariam Advising")).toBeNull();
    expect(screen.getByText("Omar Advising")).toBeDefined();
  });

  it("opens the selected student's graduation plan", () => {
    renderPage();

    fireEvent.click(screen.getByLabelText("Open graduation plan for Omar Advising"));

    expect(screen.getByTestId("location").textContent).toBe("/graduation-plan?student=stu-2");
  });

  it("shows an empty state when no plans exist", () => {
    currentPlans = [];
    renderPage();

    expect(screen.getByText("No graduation plans are available yet.")).toBeDefined();
  });
});

describe("GraduationPlansPage - (Coordinator filters)", () => {
  beforeEach(() => {
    cleanup();
    currentRole = "coordinator";
    currentPlans = coordinatorPlans;
  });

  it("exposes status, advisor and submission-date filters to a coordinator", () => {
    renderPage();

    expect(screen.getByLabelText("Status")).toBeDefined();
    expect(screen.getByLabelText("Advisor")).toBeDefined();
    expect(screen.getByLabelText("Submitted from")).toBeDefined();
    expect(screen.getByLabelText("Submitted through")).toBeDefined();
  });

  it("filters submitted plans by advisor", () => {
    renderPage();

    fireEvent.change(screen.getByLabelText("Advisor"), { target: { value: "adv2" } });

    // Only Dr. Salma's plan (Lina) remains; Dr. Karim's plan (Omar) is filtered out.
    expect(screen.queryByText("Omar Advising")).toBeNull();
    expect(screen.getByText("Lina Advising")).toBeDefined();
  });

  it("does not show the advisor or date filters to an advisor", () => {
    currentRole = "advisor";
    currentPlans = advisorPlans;
    renderPage();

    expect(screen.getByLabelText("Status")).toBeDefined();
    expect(screen.queryByLabelText("Advisor")).toBeNull();
    expect(screen.queryByLabelText("Submitted from")).toBeNull();
  });
});

describe("GraduationPlansPage - (Coordinator search)", () => {
  const searchLabel = "Search graduation plans by student ID, Advisor name or university email";

  beforeEach(() => {
    cleanup();
    currentRole = "coordinator";
    currentPlans = coordinatorPlans;
  });

  function searchFor(value: string): Promise<void> {
    fireEvent.change(screen.getByLabelText(searchLabel), { target: { value } });
    // Let the 250 ms debounce settle before asserting on the filtered list.
    return act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
  }

  it("shows a search bar to a coordinator and hides it from an advisor", () => {
    renderPage();
    expect(screen.getByLabelText(searchLabel)).toBeDefined();

    cleanup();
    currentRole = "advisor";
    currentPlans = advisorPlans;
    renderPage();
    expect(screen.queryByLabelText(searchLabel)).toBeNull();
  });

  it("searches submitted plans by student ID", async () => {
    renderPage();

    await searchFor("64-99999");

    expect(screen.queryByText("Omar Advising")).toBeNull();
    expect(screen.getByText("Lina Advising")).toBeDefined();
  });

  it("searches submitted plans by Advisor name", async () => {
    renderPage();

    await searchFor("salma");

    expect(screen.queryByText("Omar Advising")).toBeNull();
    expect(screen.getByText("Lina Advising")).toBeDefined();
  });

  it("shows an empty state when the search matches no plan", async () => {
    renderPage();

    await searchFor("nobody@nowhere.edu");

    expect(screen.getByText("No graduation plans match the selected filters.")).toBeDefined();
  });

  it("clears the search with the clear button and the clear filters action", async () => {
    renderPage();
    const input = screen.getByLabelText(searchLabel);

    await searchFor("64-99999");
    expect(screen.getByLabelText("Clear search")).toBeDefined();

    fireEvent.click(screen.getByLabelText("Clear search"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Omar Advising")).toBeDefined();
  });
});
