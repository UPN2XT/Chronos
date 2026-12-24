// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtraHoursFinancialRecordsPage } from "./ExtraHoursFinancialRecordsPage";

const mocks = vi.hoisted(() => ({
  role: "coordinator" as string,
  search: null as null | {
    criterion?: string;
    value?: string;
    filters?: {
      dateFrom?: string;
      dateTo?: string;
      settlementOption?: string;
      status?: string;
      paymentMethod?: string;
    };
  },
  phase: "idle" as "idle" | "loading" | "empty" | "error" | "results",
  refetch: vi.fn(),
  downloadFinancialRecordsCsv: vi.fn(),
}));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { id: "staff-99", role: mocks.role } }),
}));

vi.mock("./extraHoursFinancialRecordsExport", () => ({
  downloadFinancialRecordsCsv: (...args: unknown[]) => mocks.downloadFinancialRecordsCsv(...args),
}));

vi.mock("../../shared/api/finance", () => ({
  useExtraHoursFinancialRecordSearch: (search: typeof mocks.search) => {
    mocks.search = search;
    if (!search) {
      return {
        data: undefined,
        isPending: false,
        isError: false,
        isSuccess: false,
        isFetching: false,
      };
    }
    if (mocks.phase === "loading") {
      return {
        data: undefined,
        isPending: true,
        isError: false,
        isSuccess: false,
        isFetching: true,
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "error") {
      return {
        data: undefined,
        isPending: false,
        isError: true,
        isSuccess: false,
        isFetching: false,
        error: new Error("Could not search extra-hours financial records."),
        refetch: mocks.refetch,
      };
    }
    if (mocks.phase === "empty") {
      return {
        data: [],
        isPending: false,
        isError: false,
        isSuccess: true,
        isFetching: false,
        refetch: mocks.refetch,
      };
    }
    return {
      data: [
        {
          requestId: "507f1f77bcf86cd799439011",
          student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
          amount: 2400,
          status: "paid",
          settlementOption: "pay-now",
          settlementStatus: "settled",
          transactionReference: "507f1f77bcf86cd799439012",
          deferredChargeReference: null,
          recordedAt: "2026-11-07T10:00:00.000Z",
        },
        {
          requestId: "507f1f77bcf86cd799439021",
          student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
          amount: 4000,
          status: "deferred",
          settlementOption: "next-installment",
          settlementStatus: "outstanding",
          transactionReference: null,
          deferredChargeReference: "507f1f77bcf86cd799439022",
          recordedAt: "2026-11-06T10:00:00.000Z",
        },
      ],
      isPending: false,
      isError: false,
      isSuccess: true,
      isFetching: false,
      refetch: mocks.refetch,
    };
  },
}));

afterEach(() => {
  cleanup();
  mocks.role = "coordinator";
  mocks.search = null;
  mocks.phase = "idle";
  mocks.refetch.mockReset();
  mocks.downloadFinancialRecordsCsv.mockReset();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/extra-hours/financial-records"]}>
      <Routes>
        <Route path="/extra-hours/financial-records" element={<ExtraHoursFinancialRecordsPage />} />
        <Route
          path="/extra-hours/financial-records/:requestId"
          element={<p>Opened financial record detail</p>}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Extra-hours financial record list and search page", () => {
  it.each(["coordinator", "administrator"])(
    "shows the full record list to %s by default",
    (role) => {
      mocks.role = role;
      mocks.phase = "results";
      renderPage();
      expect(mocks.search).toEqual({});
      expect(screen.getByRole("list", { name: "Extra-hours financial records" })).toBeDefined();
      expect(screen.getAllByText("Mariam Example · 64-12345")).toHaveLength(2);
      expect(screen.getByText("Request 507f1f77bcf86cd799439011")).toBeDefined();
      expect(screen.getByText("507f1f77bcf86cd799439012")).toBeDefined();
      expect(screen.getByText("507f1f77bcf86cd799439022")).toBeDefined();
      expect(screen.getByText(/2,400/)).toBeDefined();
      expect(screen.getByText(/4,000/)).toBeDefined();
      expect(screen.getAllByText("Recorded")).toHaveLength(2);
    },
  );

  it.each(["coordinator", "administrator"])("lets %s search by student ID", (role) => {
    mocks.role = role;
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ criterion: "studentId", value: "64-12345" });
    expect(
      screen.getAllByText(
        (_, element) =>
          element?.tagName === "H3" &&
          Boolean(element.textContent?.includes("Mariam Example")) &&
          Boolean(element.textContent?.includes("64-12345")),
      ).length,
    ).toBe(2);
    expect(screen.getByText("507f1f77bcf86cd799439012")).toBeDefined();
    expect(screen.getByText("507f1f77bcf86cd799439022")).toBeDefined();
    expect(screen.getByText(/2,400/)).toBeDefined();
    expect(screen.getByText(/4,000/)).toBeDefined();
  });

  it.each([
    ["Request ID", "requestId", "507f1f77bcf86cd799439011"],
    ["Transaction reference", "transactionReference", "507f1f77bcf86cd799439012"],
    ["Deferred-charge reference", "deferredChargeReference", "507f1f77bcf86cd799439022"],
  ] as const)("searches by %s", (label, criterion, value) => {
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Search by"), { target: { value: criterion } });
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ criterion, value });
  });

  it("shows loading, empty and error states and clears results", () => {
    mocks.phase = "loading";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("status").textContent).toContain("Searching");

    cleanup();
    mocks.phase = "empty";
    renderPage();
    expect(screen.getByText("No extra-hours financial records found.")).toBeDefined();

    cleanup();
    mocks.phase = "error";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("alert").textContent).toContain("Could not search");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(mocks.search).toEqual({});
  });

  it.each(["advisor", "normal-student", "advising-student"])(
    "does not expose the search page to %s",
    (role) => {
      mocks.role = role;
      renderPage();
      expect(screen.queryByRole("heading", { name: "Extra-hours financial records" })).toBeNull();
    },
  );

  it("shows all records for an empty search and validates nonempty identifiers", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({});

    fireEvent.change(screen.getByLabelText("Search by"), { target: { value: "requestId" } });
    fireEvent.change(screen.getByLabelText("Request ID"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("alert").textContent).toContain("valid reference");
    expect(mocks.search).toBeNull();
  });

  it("clears stale results when the search value or criterion changes", () => {
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ criterion: "studentId", value: "64-12345" });
    expect(screen.getByText("507f1f77bcf86cd799439012")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-99999" } });
    expect(mocks.search).toBeNull();
    expect(screen.queryByText("507f1f77bcf86cd799439012")).toBeNull();
    expect(
      screen.getByText(
        "Results are cleared. Select Search to view records matching your current criteria, or select Clear to restore the full list.",
      ),
    ).toBeDefined();
    expect((screen.getByLabelText("Student ID") as HTMLInputElement).value).toBe("64-99999");

    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ criterion: "studentId", value: "64-12345" });
    expect(screen.getByText("507f1f77bcf86cd799439012")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Search by"), {
      target: { value: "transactionReference" },
    });
    expect(mocks.search).toBeNull();
    expect(screen.queryByText("507f1f77bcf86cd799439012")).toBeNull();
    expect((screen.getByLabelText("Transaction reference") as HTMLInputElement).value).toBe(
      "64-12345",
    );
  });
});

describe("Extra-hours financial record filters", () => {
  it.each(["coordinator", "administrator"])("lets %s submit date and status filters", (role) => {
    mocks.role = role;
    mocks.phase = "results";
    renderPage();
    expect(screen.getByLabelText("From date")).toBeDefined();
    expect(screen.getByLabelText("To date")).toBeDefined();
    expect(screen.getByLabelText("Settlement option")).toBeDefined();
    expect(screen.getByLabelText("Status")).toBeDefined();

    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-11-07" } });
    fireEvent.change(screen.getByLabelText("Settlement option"), {
      target: { value: "next-installment" },
    });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "outstanding" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({
      filters: {
        dateFrom: "2026-11-01",
        dateTo: "2026-11-07",
        settlementOption: "next-installment",
        status: "outstanding",
      },
    });
    expect(screen.getByText("507f1f77bcf86cd799439022")).toBeDefined();
  });

  it("composes student search with filters and clears stale results when filters change", () => {
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.change(screen.getByLabelText("Settlement option"), {
      target: { value: "pay-now" },
    });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "settled" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({
      criterion: "studentId",
      value: "64-12345",
      filters: { settlementOption: "pay-now", status: "settled" },
    });
    expect(screen.getByText("507f1f77bcf86cd799439012")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "cancelled" } });
    expect(mocks.search).toBeNull();
    expect(screen.queryByText("507f1f77bcf86cd799439012")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("Settlement option") as HTMLSelectElement).value).toBe("");
  });

  it("filters by payment method and clears it with Clear filters", () => {
    mocks.phase = "results";
    renderPage();
    expect(screen.getByLabelText("Payment method")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Payment method"), { target: { value: "wallet" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ filters: { paymentMethod: "wallet" } });

    // Editing another filter clears stale results until resubmitted.
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "settled" } });
    expect(mocks.search).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect((screen.getByLabelText("Payment method") as HTMLSelectElement).value).toBe("");
  });

  it("rejects a reversed date range before querying", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-11-08" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("alert").textContent).toContain("from date");
    expect(mocks.search).toBeNull();
  });
});

describe("Select financial record from search or filter results", () => {
  it.each(["coordinator", "administrator"])(
    "lets %s open details from displayed paid and deferred results",
    (role) => {
      mocks.role = role;
      mocks.phase = "results";
      renderPage();
      fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));

      const links = screen.getAllByRole("link", { name: "View details" });
      expect(links).toHaveLength(2);
      expect(links[0]?.getAttribute("href")).toBe(
        "/extra-hours/financial-records/507f1f77bcf86cd799439011",
      );
      expect(links[1]?.getAttribute("href")).toBe(
        "/extra-hours/financial-records/507f1f77bcf86cd799439021",
      );

      fireEvent.click(links[0]!);
      expect(screen.getByText("Opened financial record detail")).toBeDefined();
    },
  );

  it("keeps View details available after filter-only search", () => {
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Settlement option"), {
      target: { value: "next-installment" },
    });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "outstanding" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getAllByRole("link", { name: "View details" }).length).toBe(2);
  });
});

describe("Export filtered extra-hours financial records", () => {
  it.each(["coordinator", "administrator"])(
    "lets %s export the current submitted paid and deferred result set",
    (role) => {
      mocks.role = role;
      mocks.phase = "results";
      renderPage();
      expect(screen.getByRole("button", { name: "Export records" })).toBeDefined();

      fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
      fireEvent.change(screen.getByLabelText("Settlement option"), {
        target: { value: "next-installment" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(mocks.search).toEqual({
        criterion: "studentId",
        value: "64-12345",
        filters: { settlementOption: "next-installment" },
      });

      fireEvent.click(screen.getByRole("button", { name: "Export records" }));
      expect(mocks.downloadFinancialRecordsCsv).toHaveBeenCalledOnce();
      expect(mocks.downloadFinancialRecordsCsv.mock.calls[0]?.[0]).toHaveLength(2);
      expect(mocks.downloadFinancialRecordsCsv.mock.calls[0]?.[0]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            requestId: "507f1f77bcf86cd799439011",
            settlementOption: "pay-now",
            transactionReference: "507f1f77bcf86cd799439012",
          }),
          expect.objectContaining({
            requestId: "507f1f77bcf86cd799439021",
            settlementOption: "next-installment",
            deferredChargeReference: "507f1f77bcf86cd799439022",
          }),
        ]),
      );
      expect(screen.getAllByRole("link", { name: "View details" })).toHaveLength(2);
    },
  );

  it("does not export while loading, empty, or after filters are edited without resubmitting", () => {
    mocks.phase = "loading";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.queryByRole("button", { name: "Export records" })).toBeNull();

    cleanup();
    mocks.phase = "empty";
    renderPage();
    fireEvent.change(screen.getByLabelText("Student ID"), { target: { value: "64-12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.queryByRole("button", { name: "Export records" })).toBeNull();

    cleanup();
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("button", { name: "Export records" })).toBeDefined();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "settled" } });
    expect(mocks.search).toBeNull();
    expect(screen.queryByRole("button", { name: "Export records" })).toBeNull();
    expect(mocks.downloadFinancialRecordsCsv).not.toHaveBeenCalled();
  });

  it("exports filter-only submitted results without a search identifier", () => {
    mocks.phase = "results";
    renderPage();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "outstanding" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.search).toEqual({ filters: { status: "outstanding" } });
    fireEvent.click(screen.getByRole("button", { name: "Export records" }));
    expect(mocks.downloadFinancialRecordsCsv).toHaveBeenCalledOnce();
  });
});
