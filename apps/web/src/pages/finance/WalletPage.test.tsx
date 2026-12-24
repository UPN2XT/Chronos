// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WalletPage } from "./WalletPage";

const mocks = vi.hoisted(() => ({
  role: "advising-student",
  mutate: vi.fn(),
  payMutate: vi.fn(),
  cancelMutate: vi.fn(),
  walletBalance: 1500,
  gatewayPaymentStatus: null as "failed" | "cancelled" | null,
  gatewayCheckoutPending: false,
  stripeStatus: undefined as "open" | "processing" | "paid" | "unavailable" | undefined,
  stripeRefetch: vi.fn(),
  payPending: false,
  payErrorMessage: null as string | null,
  payResult: null as null | {
    requestId: string;
    paymentMethod: "wallet" | "gateway";
    paymentTransactionId: string | null;
    gatewayPaymentReference: string | null;
    amount: number;
    resultingBalance: number | null;
    activatedCourses: string[];
  },
  isPending: false,
  isError: false,
  errorMessage: null as string | null,
  result: null as null | {
    requestId: string;
    amount: number;
    installmentDueAt: string;
    activatedCourses: string[];
  },
  nextInstallment: { id: "installment-next", dueAt: "2026-12-15T00:00:00.000Z" } as null | {
    id: string;
    dueAt: string;
  },
  history: [] as Array<{
    id: string;
    academicTermId: string;
    status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "rejected";
    settlementOption: "pay-now" | "next-installment" | null;
    settlementStatus: "outstanding" | "settled" | "cancelled" | null;
    courses: Array<{
      courseCode: string;
      courseName: string;
      creditHours: number;
      pricePerHour: number;
      subtotal: number;
    }>;
    totalCost: number;
    approvedAt: string | null;
    submittedAt: string;
  }>,
  historyPending: false,
  historyError: false,
  historyRefetch: vi.fn(),
  receiptData: null as null | {
    type: "payment-receipt" | "deferred-payment-confirmation";
    requestId: string;
    amount?: number;
    amountDue?: number;
    paymentMethod?: "wallet" | "gateway";
    transactionReference?: string;
    paidAt?: string;
    installmentId?: string;
    installmentDueAt?: string;
    confirmationDate?: string;
  },
}));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { id: "student-wallet-88", role: mocks.role } }),
}));

vi.mock("../../shared/api/finance", () => ({
  useWallet: () => ({
    data: { balance: mocks.walletBalance, currency: "EGP", transactions: [] },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useApprovedExtraHours: () => ({
    data: [
      {
        id: "approved-request-92",
        academicTermId: "winter-2026",
        approvedAt: "2026-10-30T10:00:00.000Z",
        totalCost: 1000,
        nextInstallment: mocks.nextInstallment,
        gatewayPaymentStatus: mocks.gatewayPaymentStatus,
        gatewayCheckoutPending: mocks.gatewayCheckoutPending,
        courses: [
          {
            courseCode: "CSEN 501",
            courseName: "Data Base I",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
          {
            courseCode: "MATH 501",
            courseName: "Mathematics V (Discrete Math)",
            creditHours: 4,
            pricePerHour: 100,
            subtotal: 400,
          },
        ],
      },
    ],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useMyExtraHoursHistory: () => ({
    data: mocks.history.map((record) => ({
      ...record,
      requestHistory: {
        status: record.status,
        decision: {
          result:
            record.status === "pending" || record.status === "rejected"
              ? record.status
              : "approved",
          decidedAt: record.approvedAt,
          responseNote: null,
        },
        events: [],
      },
    })),
    isPending: mocks.historyPending,
    isError: mocks.historyError,
    refetch: mocks.historyRefetch,
  }),
  useExtraHoursReceipt: () => ({
    data: mocks.receiptData,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useConfirmDeferredExtraHours: () => ({
    mutate: mocks.mutate,
    variables: mocks.isPending ? "approved-request-92" : undefined,
    isPending: mocks.isPending,
    isError: mocks.isError,
    error: mocks.errorMessage ? new Error(mocks.errorMessage) : null,
    data: mocks.result,
  }),
  useConfirmPaidExtraHours: () => ({
    mutate: mocks.payMutate,
    variables:
      mocks.payPending || mocks.payErrorMessage
        ? { id: "approved-request-92", method: "wallet" as const }
        : undefined,
    isPending: mocks.payPending,
    isError: Boolean(mocks.payErrorMessage),
    error: mocks.payErrorMessage ? new Error(mocks.payErrorMessage) : null,
    data: mocks.payResult,
  }),
  useCancelStripeCheckout: () => ({
    mutate: mocks.cancelMutate,
    isPending: false,
    isError: false,
    error: null,
  }),
  useStripeCheckoutStatuses: () => ({
    data: mocks.stripeStatus
      ? [{ requestId: "approved-request-92", checkoutStatus: mocks.stripeStatus }]
      : undefined,
    isError: false,
    isFetching: false,
    refetch: mocks.stripeRefetch,
  }),
}));

function renderWallet() {
  return render(
    <MemoryRouter initialEntries={["/wallet"]}>
      <WalletPage />
    </MemoryRouter>,
  );
}

describe("Wallet payment choice", () => {
  beforeEach(() => {
    mocks.role = "advising-student";
    mocks.mutate.mockClear();
    mocks.payMutate.mockClear();
    mocks.cancelMutate.mockClear();
    mocks.walletBalance = 1500;
    mocks.gatewayPaymentStatus = null;
    mocks.gatewayCheckoutPending = false;
    mocks.stripeStatus = undefined;
    mocks.stripeRefetch.mockClear();
    mocks.payPending = false;
    mocks.payErrorMessage = null;
    mocks.payResult = null;
    mocks.isPending = false;
    mocks.isError = false;
    mocks.errorMessage = null;
    mocks.result = null;
    mocks.nextInstallment = { id: "installment-next", dueAt: "2026-12-15T00:00:00.000Z" };
    mocks.history = [];
    mocks.historyPending = false;
    mocks.historyError = false;
    mocks.historyRefetch.mockClear();
    mocks.receiptData = null;
  });

  afterEach(cleanup);

  it("shows the itemized approved cost and both payment choices", () => {
    renderWallet();
    expect(screen.getByText(/Data Base I/)).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" &&
          element.textContent.includes("6 hours") &&
          element.textContent.includes("100.00") &&
          element.textContent.includes("600.00"),
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent.includes("Next installment due December 15, 2026"),
      ),
    ).toBeDefined();

    expect(screen.getByText("Awaiting Payment Choice")).toBeDefined();
    const payNowButton = screen.getByRole("button", { name: "Pay now from wallet" });
    expect(payNowButton.classList.contains("bg-accent")).toBe(true);
    expect(payNowButton.classList.contains("text-white")).toBe(true);
    fireEvent.click(payNowButton);
    expect(mocks.payMutate).toHaveBeenCalledWith({ id: "approved-request-92", method: "wallet" });

    fireEvent.click(screen.getByRole("button", { name: "Pay through Stripe Checkout" }));
    expect(mocks.payMutate).toHaveBeenCalledWith(
      { id: "approved-request-92", method: "gateway" },
      { onSuccess: expect.any(Function) },
    );

    fireEvent.click(screen.getByRole("button", { name: "Add to next installment" }));
    expect(mocks.mutate).toHaveBeenCalledWith("approved-request-92");
  });

  it("requires sufficient wallet balance for pay-now and leaves installment choice available", () => {
    mocks.walletBalance = 999;
    renderWallet();
    expect(screen.getByText(/Wallet payment needs.*1,000\.00/)).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Pay now from wallet" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Pay now from wallet" }).className).toContain(
      "disabled:cursor-not-allowed",
    );
    expect(screen.getByRole("button", { name: "Pay now from wallet" }).className).not.toContain(
      "disabled:cursor-wait",
    );
    expect(
      screen.getByRole("button", { name: "Pay through Stripe Checkout" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(
      screen.getByRole("button", { name: "Add to next installment" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it.each(["failed", "cancelled"] as const)(
    "offers a Stripe retry after a %s attempt",
    (status) => {
      mocks.walletBalance = 250;
      mocks.gatewayPaymentStatus = status;
      renderWallet();
      expect(
        screen.getByRole("button", { name: "Pay now from wallet" }).hasAttribute("disabled"),
      ).toBe(true);
      expect(
        screen.getByRole("button", { name: "Retry Stripe payment" }).hasAttribute("disabled"),
      ).toBe(false);
      expect(screen.getByRole("status").textContent).toContain(
        `previous gateway payment was ${status}`,
      );
      fireEvent.click(screen.getByRole("button", { name: "Retry Stripe payment" }));
      expect(mocks.payMutate).toHaveBeenCalledWith(
        { id: "approved-request-92", method: "gateway" },
        { onSuccess: expect.any(Function) },
      );
    },
  );

  it("lets the student continue or cancel an open checkout before changing payment option", () => {
    mocks.gatewayCheckoutPending = true;
    mocks.stripeStatus = "open";
    renderWallet();
    for (const name of ["Pay now from wallet", "Add to next installment"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    fireEvent.click(screen.getByRole("button", { name: "Continue Stripe checkout" }));
    expect(mocks.payMutate).toHaveBeenCalledWith(
      { id: "approved-request-92", method: "gateway" },
      { onSuccess: expect.any(Function) },
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel Stripe checkout" }));
    expect(mocks.cancelMutate).toHaveBeenCalledWith("approved-request-92");
  });

  it.each([undefined, "processing", "paid", "unavailable"] as const)(
    "hides Stripe continuation and cancellation while verified status is %s",
    (status) => {
      mocks.gatewayCheckoutPending = true;
      mocks.stripeStatus = status;
      renderWallet();
      expect(screen.queryByRole("button", { name: "Continue Stripe checkout" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel Stripe checkout" })).toBeNull();
      if (status === "paid") expect(screen.getByText(/Stripe payment confirmed/)).toBeDefined();
      if (status === "processing" || status === "unavailable") {
        fireEvent.click(screen.getByRole("button", { name: "Check Stripe payment status" }));
        expect(mocks.stripeRefetch).toHaveBeenCalledOnce();
      }
    },
  );

  it("shows paid, deferred, and recoverable failure outcomes", () => {
    mocks.payErrorMessage = "Your wallet balance is not enough to pay this request.";
    const failed = renderWallet();
    expect(screen.getByRole("alert").textContent).toContain("wallet balance is not enough");
    failed.unmount();

    mocks.payErrorMessage = null;
    mocks.payResult = {
      requestId: "approved-request-92",
      paymentMethod: "wallet",
      paymentTransactionId: "payment-transaction",
      gatewayPaymentReference: null,
      amount: 1000,
      resultingBalance: 500,
      activatedCourses: ["CSEN 501", "MATH 501"],
    };
    const paid = renderWallet();
    expect(screen.getByRole("status").textContent).toContain("paid from your wallet");
    expect(screen.getByRole("status").textContent).toContain("balance is now EGP 500.00");
    paid.unmount();

    mocks.payResult = {
      requestId: "approved-request-92",
      paymentMethod: "gateway",
      paymentTransactionId: null,
      gatewayPaymentReference: "pi_test_507f1f77bcf86cd799439011",
      amount: 1000,
      resultingBalance: null,
      activatedCourses: ["CSEN 501", "MATH 501"],
    };
    const gatewayPaid = renderWallet();
    expect(screen.getByRole("status").textContent).toContain("confirmed by Stripe test mode");
    expect(screen.getByRole("status").textContent).toContain("pi_test_507f1f77bcf86cd799439011");
    expect(screen.getByText(/Chronos does not collect or store card details/)).toBeDefined();
    gatewayPaid.unmount();

    mocks.payResult = null;
    mocks.result = {
      requestId: "approved-request-92",
      amount: 1000,
      installmentDueAt: "2026-12-15T00:00:00.000Z",
      activatedCourses: ["CSEN 501", "MATH 501"],
    };
    renderWallet();
    expect(screen.getByRole("status").textContent).toContain("outstanding charge");
    expect(screen.getByRole("status").textContent).toContain("December 15, 2026");
    expect(screen.getByRole("status").textContent).toContain("CSEN 501, MATH 501 are active");
  });

  it("disables choices while pending and installment confirmation when no due date exists", () => {
    mocks.isPending = true;
    const pending = renderWallet();
    expect(screen.getByRole("button", { name: "Confirming…" }).hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Pay now from wallet" }).hasAttribute("disabled"),
    ).toBe(true);
    pending.unmount();

    mocks.isPending = false;
    mocks.nextInstallment = null;
    renderWallet();
    expect(
      screen.getByText("No upcoming installment is available for this charge yet."),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Add to next installment" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("does not expose the confirmation button to other roles", () => {
    mocks.role = "normal-student";
    renderWallet();
    expect(screen.queryByRole("button", { name: "Add to next installment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pay now from wallet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pay through Stripe Checkout" })).toBeNull();
  });
});

describe("View Coordinator-approved extra-hours requests", () => {
  beforeEach(() => {
    mocks.role = "advising-student";
    mocks.history = [];
  });

  afterEach(cleanup);

  it("shows courses, credit hours, price per hour, subtotals and total cost for an approved request", () => {
    renderWallet();
    expect(screen.getByRole("heading", { name: "Approved extra hours" })).toBeDefined();
    expect(screen.getByText(/Data Base I/)).toBeDefined();
    expect(screen.getByText(/Mathematics V \(Discrete Math\)/)).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" &&
          Boolean(element.textContent?.includes("6 hours")) &&
          Boolean(element.textContent?.includes("100.00")) &&
          Boolean(element.textContent?.includes("600.00")),
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" &&
          Boolean(element.textContent?.includes("4 hours")) &&
          Boolean(element.textContent?.includes("100.00")) &&
          Boolean(element.textContent?.includes("400.00")),
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "H3" && Boolean(element.textContent?.includes("1,000.00")),
      ),
    ).toBeDefined();
  });

  it("keeps later approved history itemization readable without adding settlement actions there", () => {
    mocks.history = [
      {
        id: "paid-history",
        academicTermId: "winter-2026",
        status: "paid",
        settlementOption: "pay-now",
        settlementStatus: "settled",
        courses: [
          {
            courseCode: "CSEN 502",
            courseName: "Theory of Computation",
            creditHours: 5,
            pricePerHour: 150,
            subtotal: 750,
          },
        ],
        totalCost: 750,
        approvedAt: "2026-09-28T09:00:00.000Z",
        submittedAt: "2026-09-29T09:00:00.000Z",
      },
    ];
    renderWallet();
    expect(screen.getByText(/Theory of Computation \(5 credit hours\)/)).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" &&
          Boolean(element.textContent?.includes("5 hours")) &&
          Boolean(element.textContent?.includes("150.00")) &&
          Boolean(element.textContent?.includes("750.00")),
      ),
    ).toBeDefined();
    const historySection = screen.getByRole("region", { name: "Extra-hours history" });
    expect(
      within(historySection).queryByRole("button", { name: "Pay now from wallet" }),
    ).toBeNull();
    expect(
      within(historySection).queryByRole("button", { name: "Pay through Stripe Checkout" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Pay CSEN 502" })).toBeNull();
  });

  it.each(["advisor", "coordinator", "administrator", "normal-student"])(
    "does not show the wallet approved view to %s",
    (role) => {
      mocks.role = role;
      renderWallet();
      expect(screen.queryByRole("heading", { name: "Approved extra hours" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Extra-hours history" })).toBeNull();
    },
  );
});

describe("Extra-hours settlement history", () => {
  beforeEach(() => {
    mocks.role = "advising-student";
    mocks.history = [];
    mocks.historyPending = false;
    mocks.historyError = false;
    mocks.historyRefetch.mockClear();
  });

  afterEach(cleanup);

  it("shows each record's request status, settlement option, settlement status and courses", () => {
    mocks.history = [
      {
        id: "paid-history",
        academicTermId: "winter-2026",
        status: "paid",
        settlementOption: "pay-now",
        settlementStatus: "settled",
        courses: [
          {
            courseCode: "CSEN 502",
            courseName: "Theory of Computation",
            creditHours: 5,
            pricePerHour: 150,
            subtotal: 750,
          },
        ],
        totalCost: 750,
        approvedAt: "2026-09-28T09:00:00.000Z",
        submittedAt: "2026-09-29T09:00:00.000Z",
      },
      {
        id: "deferred-history",
        academicTermId: "winter-2026",
        status: "deferred",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
        courses: [
          {
            courseCode: "MATH 501",
            courseName: "Mathematics V (Discrete Math)",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: "2026-10-02T09:00:00.000Z",
        submittedAt: "2026-10-03T09:00:00.000Z",
      },
      {
        id: "awaiting-history",
        academicTermId: "winter-2026",
        status: "awaiting-payment-choice",
        settlementOption: null,
        settlementStatus: null,
        courses: [
          {
            courseCode: "CSEN 501",
            courseName: "Data Base I",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: "2026-10-29T09:00:00.000Z",
        submittedAt: "2026-10-30T09:00:00.000Z",
      },
    ];

    renderWallet();

    expect(screen.getByRole("heading", { name: "Extra-hours history" })).toBeDefined();
    expect(screen.getAllByText("CSEN 502").length).toBeGreaterThan(0);
    expect(screen.getByText(/Theory of Computation \(5 credit hours\)/)).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" &&
          Boolean(element.textContent?.includes("5 hours")) &&
          Boolean(element.textContent?.includes("150.00")) &&
          Boolean(element.textContent?.includes("750.00")),
      ),
    ).toBeDefined();
    expect(screen.getByText("Pay now from wallet")).toBeDefined();
    expect(screen.getByText("Next university installment")).toBeDefined();
    expect(screen.getByText("Settled")).toBeDefined();
    expect(screen.getByText("Outstanding")).toBeDefined();
    expect(screen.getByText("Awaiting payment choice")).toBeDefined();
    expect(screen.getByText("Deferred to next installment")).toBeDefined();
  });

  it("shows an empty state and a retry action after an error", () => {
    const empty = renderWallet();
    expect(screen.getByText("No extra-hours requests have been recorded.")).toBeDefined();
    empty.unmount();

    mocks.historyError = true;
    renderWallet();
    expect(screen.getByRole("alert").textContent).toContain(
      "Your extra-hours history could not be loaded.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.historyRefetch).toHaveBeenCalledOnce();
  });

  it("keeps loading feedback close to the history list", () => {
    mocks.historyPending = true;
    renderWallet();

    expect(screen.getByRole("status").textContent).toContain("Loading your extra-hours history");
  });

  it("views paid receipts and deferred confirmations with separate labels and downloadable files", () => {
    mocks.history = [
      {
        id: "paid-history",
        academicTermId: "winter-2026",
        status: "paid",
        settlementOption: "pay-now",
        settlementStatus: "settled",
        courses: [],
        totalCost: 750,
        approvedAt: "2026-09-28T09:00:00.000Z",
        submittedAt: "2026-09-29T09:00:00.000Z",
      },
      {
        id: "deferred-history",
        academicTermId: "winter-2026",
        status: "deferred",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
        courses: [],
        totalCost: 600,
        approvedAt: "2026-10-02T09:00:00.000Z",
        submittedAt: "2026-10-03T09:00:00.000Z",
      },
    ];
    const view = renderWallet();
    expect(screen.getAllByRole("link", { name: "Download receipt" })[0]?.getAttribute("href")).toBe(
      "/api/finance/extra-hours/paid-history/receipt.pdf",
    );
    fireEvent.click(screen.getByRole("button", { name: "View payment receipt" }));
    mocks.receiptData = {
      type: "payment-receipt",
      requestId: "paid-history",
      amount: 750,
      paymentMethod: "wallet",
      transactionReference: "wallet-ref-123",
      paidAt: "2026-10-02T11:15:00.000Z",
    };
    view.rerender(
      <MemoryRouter initialEntries={["/wallet"]}>
        <WalletPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Payment receipt" })).toBeDefined();
    expect(screen.getByText("wallet-ref-123")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "View deferred confirmation" }));
    mocks.receiptData = {
      type: "deferred-payment-confirmation",
      requestId: "deferred-history",
      amountDue: 600,
      installmentId: "installment-ref-1",
      installmentDueAt: "2026-12-15T00:00:00.000Z",
      confirmationDate: "2026-10-05T09:00:00.000Z",
    };
    view.rerender(
      <MemoryRouter initialEntries={["/wallet"]}>
        <WalletPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Deferred-payment confirmation" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Payment receipt" })).toBeNull();
    expect(screen.getByText("installment-ref-1")).toBeDefined();
    expect(screen.getByRole("link", { name: "Download confirmation" }).getAttribute("href")).toBe(
      "/api/finance/extra-hours/deferred-history/receipt.pdf",
    );
  });
});
