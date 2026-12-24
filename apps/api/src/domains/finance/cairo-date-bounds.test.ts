import { describe, expect, it } from "vitest";
import { cairoCalendarDayStart, matchesFinancialRecordFilters } from "./service.js";

function record(overrides: {
  recordedAt: string;
  settlementOption?: "pay-now" | "next-installment";
  settlementStatus?: "outstanding" | "settled" | "cancelled" | null;
}) {
  return {
    requestId: "req-1",
    student: { id: "u1", fullName: "Test Student", studentId: "64-12345" },
    amount: 100,
    status: (overrides.settlementOption === "next-installment" ? "deferred" : "paid") as
      | "paid"
      | "deferred",
    settlementOption: overrides.settlementOption ?? ("pay-now" as const),
    paymentMethod: overrides.settlementOption === "next-installment" ? null : ("wallet" as const),
    settlementStatus: overrides.settlementStatus ?? ("settled" as const),
    transactionReference: "tx-1",
    deferredChargeReference: null,
    recordedAt: overrides.recordedAt,
  };
}

describe("Cairo calendar day bounds (DST-safe)", () => {
  it("A: keeps a normal non-transition Cairo day at UTC+02:00 midnight", () => {
    expect(cairoCalendarDayStart("2026-11-01").toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect(cairoCalendarDayStart("2026-11-02").toISOString()).toBe("2026-11-01T22:00:00.000Z");
  });

  it("B: uses the first actual instant of Cairo 2026-04-24 after DST start", () => {
    expect(cairoCalendarDayStart("2026-04-24").toISOString()).toBe("2026-04-23T22:00:00.000Z");
    expect(cairoCalendarDayStart("2026-04-24").toISOString()).not.toBe("2026-04-23T21:00:00.000Z");
  });

  it("C: exclusive upper bound for inclusive dateTo=2026-04-23 is first instant of April 24", () => {
    const exclusiveUpper = cairoCalendarDayStart("2026-04-24");
    expect(exclusiveUpper.toISOString()).toBe("2026-04-23T22:00:00.000Z");
    // Final valid hour of Cairo April 23 (21:00–22:00 UTC) remains inside the range.
    expect(new Date("2026-04-23T21:30:00.000Z") < exclusiveUpper).toBe(true);
  });

  it("D: dateFrom/dateTo include only instants belonging to the requested Cairo calendar days", () => {
    const lastOfApril23 = "2026-04-23T21:59:59.999Z";
    const firstOfApril24 = "2026-04-23T22:00:00.000Z";
    const laterApril24 = "2026-04-24T10:00:00.000Z";

    expect(
      matchesFinancialRecordFilters(record({ recordedAt: lastOfApril23 }), {
        dateFrom: "2026-04-24",
      }),
    ).toBe(false);
    expect(
      matchesFinancialRecordFilters(record({ recordedAt: firstOfApril24 }), {
        dateFrom: "2026-04-24",
      }),
    ).toBe(true);
    expect(
      matchesFinancialRecordFilters(record({ recordedAt: laterApril24 }), {
        dateFrom: "2026-04-24",
      }),
    ).toBe(true);

    expect(
      matchesFinancialRecordFilters(record({ recordedAt: lastOfApril23 }), {
        dateTo: "2026-04-23",
      }),
    ).toBe(true);
    expect(
      matchesFinancialRecordFilters(record({ recordedAt: firstOfApril24 }), {
        dateTo: "2026-04-23",
      }),
    ).toBe(false);
    expect(
      matchesFinancialRecordFilters(record({ recordedAt: laterApril24 }), {
        dateTo: "2026-04-23",
      }),
    ).toBe(false);
  });

  it("E: composes Cairo date bounds with settlement option and status filters", () => {
    const april24Paid = record({
      recordedAt: "2026-04-23T22:00:00.000Z",
      settlementOption: "pay-now",
      settlementStatus: "settled",
    });
    const april24Deferred = record({
      recordedAt: "2026-04-24T10:00:00.000Z",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });
    const april23Paid = record({
      recordedAt: "2026-04-23T21:30:00.000Z",
      settlementOption: "pay-now",
      settlementStatus: "settled",
    });

    expect(
      matchesFinancialRecordFilters(april24Paid, {
        dateFrom: "2026-04-24",
        dateTo: "2026-04-24",
        settlementOption: "pay-now",
        status: "settled",
      }),
    ).toBe(true);
    expect(
      matchesFinancialRecordFilters(april24Deferred, {
        dateFrom: "2026-04-24",
        dateTo: "2026-04-24",
        settlementOption: "pay-now",
        status: "settled",
      }),
    ).toBe(false);
    expect(
      matchesFinancialRecordFilters(april24Deferred, {
        dateFrom: "2026-04-24",
        dateTo: "2026-04-24",
        settlementOption: "next-installment",
        status: "outstanding",
      }),
    ).toBe(true);
    expect(
      matchesFinancialRecordFilters(april23Paid, {
        dateFrom: "2026-04-24",
        dateTo: "2026-04-24",
        settlementOption: "pay-now",
        status: "settled",
      }),
    ).toBe(false);
  });
});
