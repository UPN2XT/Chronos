// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canRequestExtraCreditHours, ExtraCreditHoursForm } from "./ExtraCreditHoursForm";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  withdrawMutate: vi.fn(),
  reversalMutate: vi.fn(),
  requestRows: [] as Array<Record<string, unknown>>,
  withdrawIsPending: false,
  withdrawError: null as Error | null,
  requestsError: null as Error | null,
  refetch: vi.fn(),
  isPending: false,
  context: {
    studentId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    academicStanding: "good-academic-standing" as const,
    currentCreditHours: 30,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    maximumTotalHours: 33,
    blockedReason: null as string | null,
    courses: [
      {
        courseCode: "CSEN 301",
        courseName: "Algorithms",
        creditHours: 2,
        classification: "repeated" as const,
        pricePerHour: 1000,
        subtotal: 2000,
      },
      {
        courseCode: "CSEN 401",
        courseName: "Networks",
        creditHours: 3,
        classification: "new" as const,
        pricePerHour: 800,
        subtotal: 2400,
      },
    ],
  },
}));

vi.mock("../../../shared/api/finance", () => ({
  useExtraCreditHoursContext: () => ({
    data: mocks.context,
    isPending: false,
    isError: false,
    error: null,
  }),
  useRequestExtraCreditHours: () => ({
    mutate: mocks.mutate,
    isPending: mocks.isPending,
  }),
  useAdvisorExtraHoursRequests: () => ({
    data: mocks.requestRows.map((record) => ({
      ...record,
      requestHistory: {
        status: record.status,
        decision: {
          result:
            record.status === "pending" ||
            record.status === "rejected" ||
            record.status === "withdrawn"
              ? record.status
              : "approved",
          decidedAt: record.decidedAt,
          responseNote: record.responseNote,
        },
        events: [],
      },
    })),
    isPending: false,
    isError: Boolean(mocks.requestsError),
    error: mocks.requestsError,
    refetch: mocks.refetch,
  }),
  useRequestExtraHoursReversal: () => ({
    mutate: mocks.reversalMutate,
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
  useWithdrawExtraHoursRequest: () => ({
    mutate: mocks.withdrawMutate,
    reset: vi.fn(),
    isPending: mocks.withdrawIsPending,
    isError: Boolean(mocks.withdrawError),
    error: mocks.withdrawError,
  }),
}));

afterEach(() => {
  cleanup();
  mocks.mutate.mockReset();
  mocks.withdrawMutate.mockReset();
  mocks.reversalMutate.mockReset();
  mocks.requestRows = [];
  mocks.withdrawIsPending = false;
  mocks.withdrawError = null;
  mocks.requestsError = null;
  mocks.refetch.mockReset();
  mocks.isPending = false;
  mocks.context.blockedReason = null;
});

describe("Extra credit hours form", () => {
  it("shows the request only to an Advisor for an advising student", () => {
    expect(canRequestExtraCreditHours("advisor", "advising-student")).toBe(true);
    expect(canRequestExtraCreditHours("coordinator", "advising-student")).toBe(false);
    expect(canRequestExtraCreditHours("administrator", "advising-student")).toBe(false);
    expect(canRequestExtraCreditHours("advising-student", "advising-student")).toBe(false);
    expect(canRequestExtraCreditHours("advisor", "normal-student")).toBe(false);
  });

  it("shows only the server-provided selectable courses with their classifications", () => {
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.getByRole("checkbox", { name: /CSEN 301.*Repeated/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /CSEN 401.*New/ })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /CSEN 101/ })).toBeNull();
  });

  it("submits the selected courses and requested hours", () => {
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.getByText(/Repeated/)).toBeTruthy();
    expect(screen.getByText(/1,000 EGP per hour/)).toBeTruthy();
    expect(screen.getByText(/800 EGP per hour/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /CSEN 401/ }));
    fireEvent.change(screen.getByLabelText("Requested hours"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Request extra credit hours" }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      { courseCodes: ["CSEN 401"], requestedHours: 3 },
      expect.any(Object),
    );
  });

  it("disables submit and course selection while the request is pending", () => {
    mocks.isPending = true;
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.getByRole("button", { name: "Requesting..." }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("group", { name: "Courses" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows a pending success result and a policy error without clearing the form", () => {
    mocks.mutate.mockImplementation((_input, options) => {
      options.onSuccess({
        status: "pending",
        requestedHours: 3,
        totalCost: 2400,
        courses: [{ courseCode: "CSEN 401" }],
      });
    });
    const view = render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    fireEvent.click(screen.getByRole("checkbox", { name: /CSEN 401/ }));
    fireEvent.change(screen.getByLabelText("Requested hours"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Request extra credit hours" }));
    expect(screen.getByRole("status").textContent).toMatch(/Status: pending/);

    mocks.mutate.mockImplementation((_input, options) => {
      options.onError(
        new Error(
          "Requested extra hours would exceed the standard allowance by more than 3 hours.",
        ),
      );
    });
    view.rerender(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    fireEvent.click(screen.getByRole("button", { name: "Request extra credit hours" }));
    expect(screen.getByRole("alert").textContent).toMatch(/standard allowance/);
    expect((screen.getByLabelText("Requested hours") as HTMLInputElement).value).toBe("3");

    mocks.mutate.mockImplementation((_input, options) => {
      options.onError(new Error("Requested extra hours would exceed 34 total hours."));
    });
    fireEvent.click(screen.getByRole("button", { name: "Request extra credit hours" }));
    expect(screen.getByRole("alert").textContent).toMatch(/34 total hours/);
  });

  it("shows the probation restriction and does not submit", () => {
    mocks.context.blockedReason = "Probation students cannot receive extra credit hours.";
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.getByRole("alert").textContent).toMatch(/Probation/);
    expect(screen.queryByRole("button", { name: "Request extra credit hours" })).toBeNull();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe("Advisor withdrawal interaction", () => {
  it("offers withdrawal for a pending own request and confirms the targeted request", () => {
    mocks.requestRows = [
      {
        id: "request-1",
        status: "pending",
        requestedHours: 2,
        courses: [{ courseCode: "CSEN 501", courseName: "Networks" }],
        totalCost: 1600,
        submittedAt: "2026-11-16T10:00:00Z",
        decidedAt: null,
        responseNote: null,
        withdrawnAt: null,
      },
    ];
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
    const dialog = screen.getByRole("dialog", { name: /Withdraw this extra-hours request/ });
    expect(dialog).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw request" }));
    expect(mocks.withdrawMutate).toHaveBeenCalledWith(
      "request-1",
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    const [, options] = mocks.withdrawMutate.mock.calls[0] as [string, { onSuccess: () => void }];
    act(() => options.onSuccess());
    expect(screen.getByRole("status").textContent).toContain("request withdrawn");
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it("keeps the dialog open during pending work and shows a retryable failure", () => {
    mocks.requestRows = [
      {
        id: "request-1",
        status: "pending",
        requestedHours: 2,
        courses: [{ courseCode: "CSEN 501", courseName: "Networks" }],
        totalCost: 1600,
        submittedAt: "2026-11-16T10:00:00Z",
        decidedAt: null,
        responseNote: null,
        withdrawnAt: null,
      },
    ];
    const view = render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
    mocks.withdrawIsPending = true;
    mocks.withdrawError = new Error("This extra-hours request has already been decided.");
    view.rerender(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    const dialog = screen.getByRole("dialog", { name: /Withdraw this extra-hours request/ });
    expect(within(dialog).getByRole("alert").textContent).toContain("already been decided");
    expect(
      within(dialog).getByRole("button", { name: "Withdrawing…" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("offers a retry when the Advisor request list fails to load", () => {
    mocks.requestsError = new Error("Request list unavailable.");
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.getByRole("alert").textContent).toContain("unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry loading requests" }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it.each(["awaiting-payment-choice", "rejected", "paid", "deferred", "withdrawn"])(
    "does not offer withdrawal for %s",
    (status) => {
      mocks.requestRows = [
        {
          id: "request-1",
          status,
          requestedHours: 2,
          courses: [{ courseCode: "CSEN 501" }],
          totalCost: 1600,
          submittedAt: "2026-11-16T10:00:00Z",
          decidedAt: null,
          responseNote: null,
          withdrawnAt: null,
        },
      ];
      render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
      expect(screen.queryByRole("button", { name: "Withdraw request" })).toBeNull();
    },
  );
});

describe("Advisor cancellation request interaction", () => {
  const approvedRow = (status: "paid" | "deferred", reversalRequestedAt: string | null = null) => ({
    id: "request-2",
    status,
    requestedHours: 2,
    courses: [{ courseCode: "CSEN 501", courseName: "Networks" }],
    totalCost: 1600,
    submittedAt: "2026-11-16T10:00:00Z",
    decidedAt: "2026-11-17T10:00:00Z",
    responseNote: null,
    withdrawnAt: null,
    reversalRequestedAt,
  });

  it.each(["paid", "deferred"] as const)(
    "offers a cancellation request for an approved %s request and states the amount",
    (status) => {
      mocks.requestRows = [approvedRow(status)];
      render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
      fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }));
      const dialog = screen.getByRole("dialog", {
        name: /Request cancellation of this extra-hours request/,
      });
      expect(dialog.textContent).toContain("1,600 EGP");
      expect(dialog.textContent).toContain("CSEN 501");
      expect(dialog.textContent).toContain(
        status === "paid"
          ? "refund this amount to the student's wallet"
          : "remove this amount from the student's next installment without a wallet credit",
      );
      expect(dialog.textContent).toContain("stays approved until a Coordinator reverses it");
      fireEvent.click(within(dialog).getByRole("button", { name: "Request cancellation" }));
      expect(mocks.reversalMutate).toHaveBeenCalledWith(
        "request-2",
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
      const [, options] = mocks.reversalMutate.mock.calls[0] as [string, { onSuccess: () => void }];
      act(() => options.onSuccess());
      expect(screen.getByRole("status").textContent).toContain("A Coordinator will reverse");
      expect(mocks.refetch).not.toHaveBeenCalled();
    },
  );

  it("shows an awaiting cancellation as text with an icon and no second request", () => {
    mocks.requestRows = [approvedRow("paid", "2026-11-20T10:00:00Z")];
    render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
    expect(screen.getByText(/Cancellation requested/).textContent).toContain(
      "A Coordinator will reverse it.",
    );
  });

  it.each(["pending", "awaiting-payment-choice", "rejected", "withdrawn", "cancelled"])(
    "does not offer a cancellation request for %s",
    (status) => {
      mocks.requestRows = [{ ...approvedRow("paid"), status }];
      render(<ExtraCreditHoursForm studentId="aaaaaaaaaaaaaaaaaaaaaaaa" />);
      expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
    },
  );
});
