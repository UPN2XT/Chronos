// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtraHoursFinancialRecordDetailPage } from "./ExtraHoursFinancialRecordDetailPage";

const mocks = vi.hoisted(() => ({
  role: "coordinator" as string,
  requestId: "507f1f77bcf86cd799439011" as string | null,
  phase: "success" as "loading" | "error" | "not-found" | "success" | "deferred" | "reversed",
  refetch: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { id: "staff-101", role: mocks.role } }),
}));

vi.mock("../../shared/api/finance", () => ({
  useReverseExtraHoursRequest: () => ({ isPending: false, isError: false, mutate: mocks.mutate }),
  useDeclineExtraHoursReversalRequest: () => ({
    isPending: false,
    isError: false,
    mutate: vi.fn(),
  }),
  useExtraHoursFinancialRecordDetail: (requestId: string | null) => {
    mocks.requestId = requestId;
    if (!requestId) {
      return {
        data: undefined,
        isPending: false,
        isError: false,
        isSuccess: false,
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "loading") {
      return {
        data: undefined,
        isPending: true,
        isError: false,
        isSuccess: false,
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "error") {
      return {
        data: undefined,
        isPending: false,
        isError: true,
        isSuccess: false,
        error: new Error("Could not load this extra-hours financial record."),
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "not-found") {
      return {
        data: undefined,
        isPending: false,
        isError: true,
        isSuccess: false,
        error: new Error("Extra-hours financial record not found."),
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "deferred") {
      return {
        data: {
          requestId: "507f1f77bcf86cd799439021",
          student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
          amount: 4000,
          status: "deferred",
          settlementOption: "next-installment",
          settlementStatus: "outstanding",
          transactionReference: null,
          deferredChargeReference: "507f1f77bcf86cd799439022",
          recordedAt: "2026-11-04T10:00:00.000Z",
          academicTermId: "winter-2026",
          approvedAt: "2026-11-03T10:00:00.000Z",
          decidedAt: "2026-11-03T10:00:00.000Z",
          responseNote: "Defer to installment.",
          courses: [
            {
              courseCode: "MATH 301",
              courseName: "Analysis",
              creditHours: 4,
              pricePerHour: 1000,
              subtotal: 4000,
            },
          ],
          payment: null,
          deferredCharge: {
            deferredChargeReference: "507f1f77bcf86cd799439022",
            amount: 4000,
            status: "outstanding",
            confirmedAt: "2026-11-04T10:00:00.000Z",
            installmentId: "507f1f77bcf86cd799439023",
            installmentDueAt: "2026-12-01T10:00:00.000Z",
          },
          reversal: null,
        },
        isPending: false,
        isError: false,
        isSuccess: true,
        refetch: mocks.refetch,
      };
    }
    return {
      data: {
        requestId: "507f1f77bcf86cd799439011",
        student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
        amount: 3400,
        status: mocks.phase === "reversed" ? "cancelled" : "paid",
        settlementOption: "pay-now",
        settlementStatus: mocks.phase === "reversed" ? "cancelled" : "settled",
        transactionReference: "507f1f77bcf86cd799439012",
        deferredChargeReference: null,
        recordedAt: "2026-11-02T10:00:00.000Z",
        academicTermId: "winter-2026",
        approvedAt: "2026-11-01T10:00:00.000Z",
        decidedAt: "2026-11-01T10:00:00.000Z",
        responseNote: "Approved for overload.",
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
          {
            courseCode: "MATH 201",
            courseName: "Calculus",
            creditHours: 2,
            pricePerHour: 500,
            subtotal: 1000,
          },
        ],
        payment: {
          transactionReference: "507f1f77bcf86cd799439012",
          amount: 3400,
          occurredAt: "2026-11-02T10:00:00.000Z",
          type: "payment-debit",
        },
        deferredCharge: null,
        reversal:
          mocks.phase === "reversed"
            ? {
                type: "refund",
                cancelledAt: "2026-11-05T10:00:00.000Z",
                cancelledByUserId: "coordinator-a",
                refundTransactionReference: "507f1f77bcf86cd799439099",
              }
            : null,
      },
      isPending: false,
      isError: false,
      isSuccess: true,
      refetch: mocks.refetch,
    };
  },
}));

afterEach(() => {
  cleanup();
  mocks.role = "coordinator";
  mocks.phase = "success";
  mocks.requestId = "507f1f77bcf86cd799439011";
  mocks.refetch.mockReset();
  mocks.mutate.mockReset();
});

function renderDetail(requestId = "507f1f77bcf86cd799439011") {
  return render(
    <MemoryRouter initialEntries={[`/extra-hours/financial-records/${requestId}`]}>
      <Routes>
        <Route
          path="/extra-hours/financial-records/:requestId"
          element={<ExtraHoursFinancialRecordDetailPage />}
        />
        <Route path="/" element={<p>Home</p>} />
        <Route path="/extra-hours/financial-records" element={<p>Results</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Extra-hours financial record detail page", () => {
  it.each(["coordinator", "administrator"])("lets %s view a paid record detail", (role) => {
    mocks.role = role;
    renderDetail();
    expect(screen.getByRole("heading", { name: "Extra-hours financial record" })).toBeDefined();
    expect(
      screen.getByText((_, element) => element?.textContent === "Mariam Example · 64-12345"),
    ).toBeDefined();
    expect(
      screen.getByText((_, element) => element?.textContent === "Request 507f1f77bcf86cd799439011"),
    ).toBeDefined();
    expect(screen.getAllByText("507f1f77bcf86cd799439012").length).toBeGreaterThan(0);
    expect(screen.getByText("CSEN 401")).toBeDefined();
    expect(screen.getByText("MATH 201")).toBeDefined();
    expect(screen.getAllByText(/3,400/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,400/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,000/).length).toBeGreaterThan(0);
    expect(screen.getByText("Approved for overload.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Refund and cancel request" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Back to results" })).toBeDefined();
  });

  it("renders deferred charge details and installment references", () => {
    mocks.phase = "deferred";
    renderDetail("507f1f77bcf86cd799439021");
    expect(screen.getAllByText("507f1f77bcf86cd799439022").length).toBeGreaterThan(0);
    expect(screen.getByText("507f1f77bcf86cd799439023")).toBeDefined();
    expect(screen.getByText("Defer to installment.")).toBeDefined();
    expect(screen.getByText("MATH 301")).toBeDefined();
    expect(screen.getAllByText(/4,000/).length).toBeGreaterThan(0);
    expect(screen.queryByText("Wallet payment")).toBeNull();
  });

  it("shows loading, error and not-found states", () => {
    mocks.phase = "loading";
    renderDetail();
    expect(screen.getByRole("status").textContent).toContain("Loading");

    cleanup();
    mocks.phase = "error";
    renderDetail();
    expect(screen.getByRole("alert").textContent).toContain("Could not load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalled();

    cleanup();
    mocks.phase = "not-found";
    renderDetail();
    expect(screen.getByRole("alert").textContent).toContain("not found");
  });

  it("rejects an invalid identifier without querying", () => {
    renderDetail("bad-id");
    expect(mocks.requestId).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Invalid");
  });

  it.each(["advisor", "normal-student", "advising-student"])(
    "does not expose detail to %s",
    (role) => {
      mocks.role = role;
      renderDetail();
      expect(screen.queryByRole("heading", { name: "Extra-hours financial record" })).toBeNull();
      expect(screen.getByText("Home")).toBeDefined();
    },
  );
});

describe("Financial record reversal action", () => {
  it("requires confirmation before refunding a paid request", () => {
    const confirm = vi.fn().mockReturnValue(true);
    window.confirm = confirm;
    renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "Refund and cancel request" }));
    expect(confirm).toHaveBeenCalled();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    window.confirm = undefined as unknown as typeof window.confirm;
  });

  it("offers cancellation for an outstanding deferred charge", () => {
    mocks.phase = "deferred";
    renderDetail("507f1f77bcf86cd799439021");
    expect(
      screen.getByRole("button", { name: "Cancel deferred charge and request" }),
    ).toBeDefined();
  });

  it("shows retained reversal history after cancellation", () => {
    mocks.phase = "reversed";
    renderDetail();
    expect(screen.getByRole("heading", { name: "Reversal history" })).toBeDefined();
    expect(screen.getByText("507f1f77bcf86cd799439099")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Refund and cancel request" })).toBeNull();
  });
});
