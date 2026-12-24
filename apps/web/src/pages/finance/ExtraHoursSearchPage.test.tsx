// @vitest-environment happy-dom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtraHoursSearchPage } from "./ExtraHoursSearchPage";

const mocks = vi.hoisted(() => ({
  role: "coordinator",
  searched: null as string | null,
  filters: {} as {
    advisorId?: string;
    decision?: string;
    settlementOption?: string;
    settlementStatus?: string;
  },
  decisions: [] as Array<{ id: string; decision: string; responseNote: string }>,
  decisionError: null as string | null,
  deciding: false,
  phase: "search" as "search" | "approved" | "rejected",
  allListOverride: null as unknown[] | null,
}));

const pendingRequest = {
  id: "request-pending",
  student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
  advisor: { id: "advisor-1", fullName: "Dr. Nour" },
  academicTermId: "term-1",
  status: "pending" as const,
  decision: "pending" as const,
  settlementOption: null,
  settlementStatus: null,
  responseNote: null,
  decidedAt: null,
  requestedHours: 3,
  courses: [
    {
      courseCode: "CSEN 401",
      courseName: "Algorithms",
      creditHours: 3,
      classification: "new" as const,
      pricePerHour: 800,
      subtotal: 2400,
    },
  ],
  totalCost: 2400,
  eligibility: {
    recorded: true as const,
    academicStanding: "good-academic-standing" as const,
    currentCreditHours: 28,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    allowedExtraHours: 3,
    requestedHours: 3,
    resultingTotalHours: 31,
    maximumTotalHours: 33,
    absoluteMaximumHours: 34,
    withinAbsoluteMaximum: true,
    eligible: true,
  },
  submittedAt: "2026-11-06T08:00:00.000Z",
  requestHistory: {
    status: "pending",
    decision: { result: "pending", decidedAt: null, responseNote: null },
    events: [],
  },
};

const historicalRequest = {
  ...pendingRequest,
  id: "request-historical",
  student: { id: "student-c", fullName: "Historical Student", studentId: "64-00001" },
  advisor: { id: "advisor-3", fullName: "Dr. Legacy" },
  eligibility: {
    recorded: false as const,
    academicStanding: null,
    currentCreditHours: null,
    standardAllowance: null,
    graduatingWithinOneYear: null,
    allowedExtraHours: null,
    requestedHours: null,
    resultingTotalHours: null,
    maximumTotalHours: null,
    absoluteMaximumHours: null,
    withinAbsoluteMaximum: null,
    eligible: null,
  },
};

const deferredRequest = {
  ...pendingRequest,
  id: "request-deferred",
  status: "deferred" as const,
  decision: "approved" as const,
  settlementOption: "next-installment" as const,
  settlementStatus: "outstanding" as const,
  courses: [
    {
      courseCode: "MATH 301",
      courseName: "Calculus",
      creditHours: 4,
      classification: "repeated" as const,
      pricePerHour: 1000,
      subtotal: 4000,
    },
  ],
  requestedHours: 4,
  totalCost: 4000,
  eligibility: {
    recorded: true as const,
    academicStanding: "good-academic-standing" as const,
    currentCreditHours: 30,
    standardAllowance: 30,
    graduatingWithinOneYear: true,
    allowedExtraHours: 4,
    requestedHours: 4,
    resultingTotalHours: 34,
    maximumTotalHours: 34,
    absoluteMaximumHours: 34,
    withinAbsoluteMaximum: true,
    eligible: true,
  },
  requestHistory: {
    status: "deferred",
    decision: { result: "approved", decidedAt: null, responseNote: null },
    events: [{ kind: "deferred", occurredAt: null }],
  },
};

const paidRequest = {
  ...deferredRequest,
  id: "request-paid",
  status: "paid" as const,
  settlementOption: "pay-now" as const,
  settlementStatus: "settled" as const,
  requestHistory: {
    status: "paid",
    decision: { result: "approved", decidedAt: null, responseNote: null },
    events: [{ kind: "paid", occurredAt: null }],
  },
  courses: [
    {
      ...deferredRequest.courses[0]!,
      courseCode: "CSEN 502",
      courseName: "Theory of Computation",
    },
  ],
  eligibility: {
    recorded: true as const,
    academicStanding: "good-academic-standing" as const,
    currentCreditHours: 27,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    allowedExtraHours: 3,
    requestedHours: 4,
    resultingTotalHours: 31,
    maximumTotalHours: 33,
    absoluteMaximumHours: 34,
    withinAbsoluteMaximum: true,
    eligible: true,
  },
};

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: mocks.role } }),
}));

vi.mock("../../shared/api/finance", () => ({
  useDecideExtraHoursRequest: () => {
    const [, refresh] = useState(0);
    return {
      isPending: mocks.deciding,
      isError: Boolean(mocks.decisionError),
      error: mocks.decisionError ? new Error(mocks.decisionError) : null,
      variables: mocks.decisions.at(-1) ?? null,
      mutate: (input: { id: string; decision: string; responseNote: string }) => {
        if (mocks.deciding) return;
        mocks.decisions.push(input);
        if (input.responseNote === "Not eligible.") {
          mocks.decisionError = "Probation students cannot receive extra credit hours.";
        } else {
          mocks.decisionError = null;
          mocks.phase = input.decision === "approved" ? "approved" : "rejected";
        }
        refresh((value) => value + 1);
      },
    };
  },
  useExtraHoursRequestingAdvisors: (_studentId: string | null) => ({
    data: [
      { id: "advisor-1", fullName: "Dr. Nour" },
      { id: "advisor-2", fullName: "Former Advisor" },
    ],
    isPending: false,
    isError: false,
  }),
  useExtraHoursSearch: (
    studentId: string | null,
    filters: {
      advisorId?: string;
      decision?: string;
      settlementOption?: string;
      settlementStatus?: string;
    } = {},
  ) => {
    mocks.searched = studentId;
    mocks.filters = filters;
    if (studentId === null && Object.keys(filters).length === 0) {
      return {
        isFetching: false,
        isError: false,
        error: null,
        data: mocks.allListOverride ?? [
          pendingRequest,
          deferredRequest,
          paidRequest,
          historicalRequest,
        ],
      };
    }
    if (studentId === "64-12345" && mocks.phase === "approved") {
      return {
        isFetching: false,
        isError: false,
        error: null,
        data: [
          {
            ...pendingRequest,
            status: "awaiting-payment-choice",
            decision: "approved",
            responseNote: "Eligibility and cost confirmed.",
            decidedAt: "2026-11-06T10:00:00.000Z",
            requestHistory: {
              status: "awaiting-payment-choice",
              decision: {
                result: "approved",
                decidedAt: "2026-11-06T10:00:00.000Z",
                responseNote: "Eligibility and cost confirmed.",
              },
              events: [],
            },
          },
        ],
      };
    }
    if (studentId === "64-12345" && mocks.phase === "rejected") {
      return {
        isFetching: false,
        isError: false,
        error: null,
        data: [
          {
            ...pendingRequest,
            status: "rejected",
            decision: "rejected",
            responseNote: "The request is not approved.",
            decidedAt: "2026-11-06T10:00:00.000Z",
            requestHistory: {
              status: "rejected",
              decision: {
                result: "rejected",
                decidedAt: "2026-11-06T10:00:00.000Z",
                responseNote: "The request is not approved.",
              },
              events: [],
            },
          },
        ],
      };
    }
    if (studentId === "64-12345" && filters.advisorId === "advisor-2") {
      return { isFetching: false, isError: false, error: null, data: [] };
    }
    if (studentId === "64-12345" && filters.decision === "approved") {
      return { isFetching: false, isError: false, error: null, data: [deferredRequest] };
    }
    if (studentId === "64-12345") {
      return {
        isFetching: false,
        isError: false,
        error: null,
        data: [pendingRequest, deferredRequest, paidRequest],
      };
    }
    if (studentId === "64-00000") {
      return { isFetching: false, isError: false, error: null, data: [] };
    }
    if (studentId === "64-22222") {
      return {
        isFetching: false,
        isError: true,
        error: new Error("Could not search extra-hours requests."),
        data: undefined,
      };
    }
    if (studentId === "64-33333") {
      return { isFetching: true, isError: false, error: null, data: [pendingRequest] };
    }
    return { isFetching: false, isError: false, error: null, data: undefined };
  },
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <ExtraHoursSearchPage />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  mocks.role = "coordinator";
  mocks.searched = null;
  mocks.filters = {};
  mocks.decisions = [];
  mocks.decisionError = null;
  mocks.deciding = false;
  mocks.phase = "search";
  mocks.allListOverride = null;
});

describe("Extra-hours search", () => {
  it("lets a Coordinator search by student ID and shows every matching request", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.searched).toBe("64-12345");
    expect(screen.getAllByRole("heading", { name: "Mariam Example" })).toHaveLength(3);
    expect(screen.getAllByText("Student ID").length).toBeGreaterThan(0);
    expect(screen.getAllByText("64-12345").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    expect(screen.getByText("Deferred to next installment")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getAllByText(/CSEN 401/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/MATH 301/).length).toBeGreaterThan(0);
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "does not show the search to %s",
    (role) => {
      mocks.role = role;
      renderPage();
      expect(screen.queryByLabelText("Requesting Advisor")).toBeNull();
      expect(screen.queryByLabelText("Student ID")).toBeNull();
      expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    },
  );

  it("treats an empty search as the all-request view and rejects malformed student IDs", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.searched).toBe("64-12345");

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.searched).toBeNull();
    expect(screen.getAllByRole("heading", { name: "Mariam Example" }).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("alert").textContent).toContain("XX-XXXX");
    expect(mocks.searched).toBeNull();
  });

  it("shows an empty result and a server error without a previous student's request", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-00000" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("status").textContent).toContain(
      "No extra-hours requests found for this student ID.",
    );
    expect(screen.queryByText("Deferred to next installment")).toBeNull();

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-22222" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Could not search extra-hours requests.",
    );
    expect(screen.queryByText("Mariam Example")).toBeNull();
  });

  it("keeps the entered student ID visible and disables search while a request is pending", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-33333" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByLabelText("Student ID").getAttribute("value")).toBe("64-33333");
    expect(screen.getByRole("button", { name: "Searching…" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Searching extra-hours requests…");
    expect(screen.queryByText("Mariam Example")).toBeNull();
  });

  it("clears the student ID and restores the all-request view", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Student ID").getAttribute("value")).toBe("");
    expect(mocks.searched).toBeNull();
    expect(screen.getAllByRole("heading", { name: "Mariam Example" }).length).toBeGreaterThan(0);
  });
});

describe("View all extra-hours requests", () => {
  it("loads every request on open without requiring a Student ID", () => {
    renderPage();
    expect(mocks.searched).toBeNull();
    expect(screen.getAllByRole("heading", { name: "Mariam Example" })).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Historical Student" })).toBeTruthy();
    expect(screen.getAllByText("Requesting Advisor").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Coordinator decision").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Eligibility checks").length).toBe(4);
    expect(screen.getAllByText("Itemized cost").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Settlement status").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Submitted").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Academic standing").length).toBe(4);
    expect(screen.getAllByText("Current registered load").length).toBe(4);
    expect(screen.getAllByText("Graduating within one year").length).toBe(4);
    expect(screen.getAllByText("Maximum permitted load").length).toBe(4);
    expect(screen.getAllByText("34-hour absolute maximum").length).toBe(4);
    expect(screen.getAllByText("Eligibility result").length).toBe(4);
    expect(
      screen.getByText(
        /Submission-time academic eligibility evidence was not fully recorded for this historical request/,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/EGP\s?800/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/New/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Approve" }).length).toBeGreaterThan(0);
  });

  it("does not show an empty state when matching historical requests exist", () => {
    mocks.allListOverride = [historicalRequest];
    renderPage();
    expect(screen.queryByText("No extra-hours requests.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Historical Student" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });
});

describe("Extra-hours filters", () => {
  it("shows the four filters and sends the selected values with the student search", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(screen.getByRole("option", { name: "Approved" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Add to next installment" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Awaiting payment choice" })).toBeNull();
    expect(screen.getByRole("option", { name: "Pay now with wallet" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Outstanding" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Dr. Nour" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Former Advisor" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Unrelated Advisor" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getAllByText("Not selected").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Add to next installment").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pay now with wallet").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Requesting Advisor"), {
      target: { value: "advisor-1" },
    });
    fireEvent.change(screen.getByLabelText("Coordinator decision"), {
      target: { value: "approved" },
    });
    fireEvent.change(screen.getByLabelText("Settlement option"), {
      target: { value: "next-installment" },
    });
    fireEvent.change(screen.getByLabelText("Settlement status"), {
      target: { value: "outstanding" },
    });

    expect(mocks.searched).toBe("64-12345");
    expect(mocks.filters).toEqual({
      advisorId: "advisor-1",
      decision: "approved",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });
    expect(screen.getAllByText(/MATH 301/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/CSEN 401/)).toBeNull();
  });

  it("shows a filter-specific empty state and restores the student result when filters are cleared", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByLabelText("Requesting Advisor"), {
      target: { value: "advisor-2" },
    });
    expect(screen.getByRole("status").textContent).toContain(
      "No extra-hours requests match these filters.",
    );
    expect(screen.queryByText("Mariam Example")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByLabelText("Student ID").getAttribute("value")).toBe("64-12345");
    expect(screen.getAllByText(/CSEN 401/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/MATH 301/).length).toBeGreaterThan(0);
    expect(mocks.filters).toEqual({});
  });
});

describe("Extra-hours decision", () => {
  function searchStudent() {
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
  }

  it("approves a pending request with a trimmed note and refreshes the same search", () => {
    renderPage();
    searchStudent();
    expect(screen.getAllByRole("button", { name: "Approve" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Reject" }).length).toBeGreaterThan(0);
    expect(screen.getByText(/EGP\s?800/)).toBeTruthy();

    fireEvent.change(screen.getAllByLabelText("Response note")[0]!, {
      target: { value: "  Eligibility and cost confirmed.  " },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);

    expect(mocks.decisions[0]).toEqual({
      id: "request-pending",
      decision: "approved",
      responseNote: "Eligibility and cost confirmed.",
    });
    expect(screen.getByLabelText("Student ID").getAttribute("value")).toBe("64-12345");
    expect(screen.getByText("Eligibility and cost confirmed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText("Not selected")).toBeTruthy();
  });

  it("rejects a pending request and keeps the current filters", () => {
    renderPage();
    searchStudent();
    fireEvent.change(screen.getByLabelText("Coordinator decision"), {
      target: { value: "rejected" },
    });
    fireEvent.change(screen.getAllByLabelText("Response note")[0]!, {
      target: { value: "The request is not approved." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]!);

    expect(mocks.decisions[0]).toMatchObject({ decision: "rejected" });
    expect(mocks.filters.decision).toBe("rejected");
    expect(screen.getByText("The request is not approved.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("requires a note, disables repeated clicks, and shows an eligibility conflict", () => {
    renderPage();
    searchStudent();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    expect(screen.getByRole("alert").textContent).toContain("Enter a response note.");
    expect(mocks.decisions).toEqual([]);

    mocks.deciding = true;
    cleanup();
    renderPage();
    searchStudent();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    expect(mocks.decisions).toEqual([]);
    mocks.deciding = false;

    fireEvent.change(screen.getAllByLabelText("Response note")[0]!, {
      target: { value: "Not eligible." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    expect(screen.getByRole("alert").textContent).toContain("Probation");
  });
});
