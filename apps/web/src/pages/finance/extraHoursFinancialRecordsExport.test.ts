// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EXTRA_HOURS_FINANCIAL_RECORD_CSV_HEADERS,
  downloadFinancialRecordsCsv,
  financialRecordsCsv,
  financialRecordsCsvFilename,
  type ExtraHoursFinancialRecordExportRow,
} from "./extraHoursFinancialRecordsExport";

function record(
  overrides: Partial<ExtraHoursFinancialRecordExportRow> & {
    student?: Partial<ExtraHoursFinancialRecordExportRow["student"]>;
  } = {},
): ExtraHoursFinancialRecordExportRow {
  return {
    requestId: "507f1f77bcf86cd799439011",
    student: {
      id: "student-a",
      fullName: "Mariam Example",
      studentId: "64-12345",
      ...overrides.student,
    },
    amount: 2400,
    status: "paid",
    settlementOption: "pay-now",
    paymentMethod: "wallet",
    settlementStatus: "settled",
    transactionReference: "507f1f77bcf86cd799439012",
    deferredChargeReference: null,
    recordedAt: "2026-11-07T10:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:finance"), revokeObjectURL: vi.fn() }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Extra-hours financial records CSV", () => {
  it("keeps a stable header order and one row per financial record", () => {
    const csv = financialRecordsCsv([
      record(),
      record({
        requestId: "507f1f77bcf86cd799439021",
        amount: 4000,
        status: "deferred",
        settlementOption: "next-installment",
        paymentMethod: null,
        settlementStatus: "outstanding",
        transactionReference: null,
        deferredChargeReference: "507f1f77bcf86cd799439022",
        recordedAt: "2026-11-06T10:00:00.000Z",
      }),
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(EXTRA_HOURS_FINANCIAL_RECORD_CSV_HEADERS.map((h) => `"${h}"`).join(","));
    expect(csv).toContain('"64-12345","Mariam Example","507f1f77bcf86cd799439011"');
    expect(csv).toContain(
      '"paid","pay-now","wallet","settled","2026-11-07T10:00:00.000Z","2400","507f1f77bcf86cd799439012",""',
    );
    expect(csv).toContain(
      '"deferred","next-installment","","outstanding","2026-11-06T10:00:00.000Z","4000","","507f1f77bcf86cd799439022"',
    );
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(3);
  });

  it("escapes commas, quotes and newlines", () => {
    const csv = financialRecordsCsv([
      record({
        student: {
          id: "student-a",
          fullName: 'Mariam, "Example"\nAhmed',
          studentId: "64-12345",
        },
      }),
    ]);
    expect(csv).toContain('"Mariam, ""Example""\nAhmed"');
  });

  it.each(['=HYPERLINK("evil")', "+SUM(1)", "-1+2", "@SUM(1)", " =1", "\tformula"])(
    "neutralizes spreadsheet formulas in %s",
    (label) => {
      const csv = financialRecordsCsv([
        record({
          student: { id: "student-a", fullName: label, studentId: "64-12345" },
        }),
      ]);
      expect(csv).toContain(`"'${label.replaceAll('"', '""')}"`);
    },
  );

  it("uses a date-only safe filename", () => {
    expect(financialRecordsCsvFilename(new Date("2026-11-08T15:30:00.000Z"))).toBe(
      "extra-hours-financial-records-2026-11-08.csv",
    );
  });

  it("downloads a named CSV and releases the object URL", () => {
    vi.useFakeTimers();
    const append = vi.spyOn(document.body, "append");
    downloadFinancialRecordsCsv([record()], new Date("2026-11-08T12:00:00.000Z"));
    const link = append.mock.calls[0]![0] as HTMLAnchorElement;
    expect(link.download).toBe("extra-hours-financial-records-2026-11-08.csv");
    expect(link.href).toBe("blob:finance");
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(document.body.contains(link)).toBe(false);
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:finance");
  });

  it("does not create a download for an empty record set", () => {
    downloadFinancialRecordsCsv([]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
