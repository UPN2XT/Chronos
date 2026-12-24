import { describe, expect, it } from "vitest";
import {
  extraHoursFinancialRecordSchema,
  extraHoursFinancialRecordSearchQuerySchema,
} from "./contract.js";
import {
  isExactExtraHoursDeferredChargeLineage,
  isExactExtraHoursPaymentLineage,
} from "./service.js";

describe("Extra-hours financial record search contract", () => {
  it("allows an empty query to list all eligible financial records", () => {
    expect(extraHoursFinancialRecordSearchQuerySchema.parse({})).toEqual({});
  });

  it("requires the staff financial-record DTO fields", () => {
    const parsed = extraHoursFinancialRecordSchema.parse({
      requestId: "507f1f77bcf86cd799439011",
      student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
      amount: 2400,
      status: "paid",
      settlementOption: "pay-now",
      paymentMethod: "wallet",
      settlementStatus: "settled",
      transactionReference: "507f1f77bcf86cd799439012",
      deferredChargeReference: null,
      recordedAt: "2026-11-07T10:00:00.000Z",
    });
    expect(parsed.transactionReference).toBe("507f1f77bcf86cd799439012");
    expect(() =>
      extraHoursFinancialRecordSchema.parse({
        ...parsed,
        status: "pending",
      }),
    ).toThrow();
  });

  it("accepts exactly one of the four search identifiers", () => {
    expect(extraHoursFinancialRecordSearchQuerySchema.parse({ studentId: "64-12345" })).toEqual({
      studentId: "64-12345",
    });
    expect(
      extraHoursFinancialRecordSearchQuerySchema.parse({
        requestId: "507f1f77bcf86cd799439011",
      }),
    ).toEqual({ requestId: "507f1f77bcf86cd799439011" });
    expect(
      extraHoursFinancialRecordSearchQuerySchema.parse({
        transactionReference: "507f1f77bcf86cd799439012",
      }),
    ).toEqual({ transactionReference: "507f1f77bcf86cd799439012" });
    expect(
      extraHoursFinancialRecordSearchQuerySchema.parse({
        deferredChargeReference: "507f1f77bcf86cd799439013",
      }),
    ).toEqual({ deferredChargeReference: "507f1f77bcf86cd799439013" });
  });

  it("rejects malformed, combined and unknown search fields", () => {
    expect(extraHoursFinancialRecordSearchQuerySchema.parse({ studentId: " " })).toEqual({});
    expect(() =>
      extraHoursFinancialRecordSearchQuerySchema.parse({ studentId: "6412345" }),
    ).toThrow();
    expect(() =>
      extraHoursFinancialRecordSearchQuerySchema.parse({ requestId: "not-an-id" }),
    ).toThrow();
    expect(() =>
      extraHoursFinancialRecordSearchQuerySchema.parse({
        studentId: "64-12345",
        requestId: "507f1f77bcf86cd799439011",
      }),
    ).toThrow(/exactly one/i);
    expect(() =>
      extraHoursFinancialRecordSearchQuerySchema.parse({
        studentId: "64-12345",
        unknown: "x",
      }),
    ).toThrow();
    expect(extraHoursFinancialRecordSearchQuerySchema.parse({ studentId: " 64-12345 " })).toEqual({
      studentId: "64-12345",
    });
  });

  it("accepts filters alone or combined with one search identifier", () => {
    expect(
      extraHoursFinancialRecordSearchQuerySchema.parse({
        settlementOption: "pay-now",
        status: "settled",
        dateFrom: "2026-11-01",
        dateTo: "2026-11-07",
      }),
    ).toEqual({
      settlementOption: "pay-now",
      status: "settled",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-07",
    });
    expect(
      extraHoursFinancialRecordSearchQuerySchema.parse({
        studentId: "64-12345",
        status: "outstanding",
      }),
    ).toEqual({ studentId: "64-12345", status: "outstanding" });
    expect(() =>
      extraHoursFinancialRecordSearchQuerySchema.parse({
        dateFrom: "2026-11-08",
        dateTo: "2026-11-01",
      }),
    ).toThrow(/from date/i);
  });
});

describe("Exact financial lineage helpers", () => {
  const requestId = "507f1f77bcf86cd799439011";

  it("accepts only payment-debits owned by the exact request with matching amount", () => {
    expect(
      isExactExtraHoursPaymentLineage(
        {
          type: "payment-debit",
          amount: 2400,
          occurredAt: new Date("2026-11-02T10:00:00.000Z"),
          related: { type: "request", id: requestId },
        },
        requestId,
        2400,
      ),
    ).toBe(true);
    expect(
      isExactExtraHoursPaymentLineage(
        {
          type: "payment-debit",
          amount: 2400,
          occurredAt: new Date("2026-11-02T10:00:00.000Z"),
          related: { type: "request", id: "507f1f77bcf86cd799439099" },
        },
        requestId,
        2400,
      ),
    ).toBe(false);
    expect(
      isExactExtraHoursPaymentLineage(
        {
          type: "payment-debit",
          amount: 9999,
          occurredAt: new Date("2026-11-02T10:00:00.000Z"),
          related: { type: "request", id: requestId },
        },
        requestId,
        2400,
      ),
    ).toBe(false);
  });

  it("accepts only deferred charges owned by the exact request with matching amount", () => {
    expect(
      isExactExtraHoursDeferredChargeLineage(
        {
          requestId,
          amount: 4000,
          status: "outstanding",
          confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
        },
        requestId,
        4000,
      ),
    ).toBe(true);
    expect(
      isExactExtraHoursDeferredChargeLineage(
        {
          requestId: "507f1f77bcf86cd799439099",
          amount: 4000,
          status: "outstanding",
          confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
        },
        requestId,
        4000,
      ),
    ).toBe(false);
    expect(
      isExactExtraHoursDeferredChargeLineage(
        {
          requestId,
          amount: 1111,
          status: "outstanding",
          confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
        },
        requestId,
        4000,
      ),
    ).toBe(false);
  });
});
