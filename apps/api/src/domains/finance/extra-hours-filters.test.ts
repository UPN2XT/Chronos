import { describe, expect, it, vi } from "vitest";
import {
  createExtraCreditHoursService,
  extraHoursSearchCriteria,
  mappedSettlementOption,
} from "./extra-credit-hours.js";
import { extraHoursRequestHistory } from "./extra-hours-history.js";

describe("Extra-hours filter criteria", () => {
  it("keeps every stored status when no filter is active", () => {
    expect(extraHoursSearchCriteria()).toEqual({
      statuses: [
        "pending",
        "awaiting-payment-choice",
        "deferred",
        "paid",
        "rejected",
        "withdrawn",
        "cancelled",
      ],
    });
  });

  it("filters by requesting Advisor without narrowing status", () => {
    expect(extraHoursSearchCriteria({ advisorId: "advisor-a" })).toEqual({
      statuses: [
        "pending",
        "awaiting-payment-choice",
        "deferred",
        "paid",
        "rejected",
        "withdrawn",
        "cancelled",
      ],
      advisorId: "advisor-a",
    });
  });

  it("maps Coordinator decision onto the stored request statuses", () => {
    expect(extraHoursSearchCriteria({ decision: "pending" }).statuses).toEqual(["pending"]);
    expect(extraHoursSearchCriteria({ decision: "approved" }).statuses).toEqual([
      "awaiting-payment-choice",
      "deferred",
      "paid",
      "cancelled",
    ]);
    expect(extraHoursSearchCriteria({ decision: "rejected" }).statuses).toEqual(["rejected"]);
    expect(
      extraHoursSearchCriteria({ decision: "rejected", settlementOption: "next-installment" })
        .statuses,
    ).toBeNull();
  });

  it("maps the stored next-installment choice and leaves an unchosen request unmatched", () => {
    expect(extraHoursSearchCriteria({ settlementOption: "next-installment" })).toEqual({
      statuses: ["deferred", "cancelled"],
      settlementOption: "next-installment",
    });
  });

  it("maps a confirmed wallet payment to the pay-now settlement option", () => {
    expect(extraHoursSearchCriteria({ settlementOption: "pay-now" })).toEqual({
      statuses: ["paid", "cancelled"],
      settlementOption: "pay-now",
    });
  });

  it("keeps settlement status separate from the request status", () => {
    expect(extraHoursSearchCriteria({ settlementStatus: "outstanding" })).toEqual({
      statuses: [
        "pending",
        "awaiting-payment-choice",
        "deferred",
        "paid",
        "rejected",
        "withdrawn",
        "cancelled",
      ],
      settlementStatus: "outstanding",
    });
    expect(extraHoursSearchCriteria({ settlementStatus: "settled" }).settlementStatus).toBe(
      "settled",
    );
    expect(extraHoursSearchCriteria({ settlementStatus: "cancelled" }).settlementStatus).toBe(
      "cancelled",
    );
  });

  it("combines two, three, and four filters with AND semantics", () => {
    expect(
      extraHoursSearchCriteria({ advisorId: "advisor-a", decision: "approved" }),
    ).toMatchObject({
      advisorId: "advisor-a",
      statuses: ["awaiting-payment-choice", "deferred", "paid", "cancelled"],
    });
    expect(
      extraHoursSearchCriteria({
        advisorId: "advisor-a",
        decision: "approved",
        settlementOption: "next-installment",
      }),
    ).toEqual({
      statuses: ["deferred", "cancelled"],
      advisorId: "advisor-a",
      settlementOption: "next-installment",
    });
    expect(
      extraHoursSearchCriteria({
        advisorId: "advisor-a",
        decision: "approved",
        settlementOption: "next-installment",
        settlementStatus: "outstanding",
      }),
    ).toEqual({
      statuses: ["deferred", "cancelled"],
      advisorId: "advisor-a",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });
  });

  it("returns no statuses when the selected decision and settlement option cannot occur together", () => {
    expect(
      extraHoursSearchCriteria({ decision: "pending", settlementOption: "next-installment" })
        .statuses,
    ).toBeNull();
  });
});

describe("Extra-hours filter query", () => {
  it("forwards the filters and does not create or change a request", async () => {
    const createRequest = vi.fn();
    const listRequests = vi.fn(async () => []);
    const service = createExtraCreditHoursService(
      { createRequest },
      {
        findStudentsByStudentId: async () => [
          { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
        ],
        getIdentity: async () => null,
        listRequests,
      },
    );

    await service.searchByStudentId("64-12345", {
      advisorId: "advisor-a",
      decision: "approved",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });

    expect(listRequests).toHaveBeenCalledWith(["student-a"], {
      advisorId: "advisor-a",
      decision: "approved",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("does not query when the filters cannot match a stored request", async () => {
    const listRequests = vi.fn(async () => []);
    const service = createExtraCreditHoursService(
      {},
      {
        findStudentsByStudentId: async () => [
          { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
        ],
        listRequests,
      },
    );

    expect(
      await service.searchByStudentId("64-12345", {
        decision: "pending",
        settlementOption: "next-installment",
      }),
    ).toEqual([]);
    expect(listRequests).not.toHaveBeenCalled();
  });

  it("maps cancellation origins to distinct settlement options", () => {
    expect(mappedSettlementOption("paid")).toBe("pay-now");
    expect(mappedSettlementOption("deferred")).toBe("next-installment");
    expect(mappedSettlementOption("cancelled", "refund")).toBe("pay-now");
    expect(mappedSettlementOption("cancelled", "deferred-charge-cancellation")).toBe(
      "next-installment",
    );
    expect(mappedSettlementOption("cancelled")).toBeNull();
    expect(mappedSettlementOption("cancelled", null)).toBeNull();
    expect(mappedSettlementOption("pending")).toBeNull();
    expect(mappedSettlementOption("awaiting-payment-choice")).toBeNull();
  });

  it("reports a settlement option only after next-installment is stored", async () => {
    const listRequests = vi.fn(async () => [
      stored("awaiting", "awaiting-payment-choice"),
      stored("deferred", "deferred"),
      stored("paid", "paid"),
      stored("pending", "pending"),
      stored("refunded", "cancelled", "refund"),
      stored("deferred-cancelled", "cancelled", "deferred-charge-cancellation"),
    ]);
    const service = createExtraCreditHoursService(
      {},
      {
        findStudentsByStudentId: async () => [
          { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
        ],
        getIdentity: async () => ({
          id: "advisor-a",
          fullName: "Dr. Nour",
          email: "nour@chronos.example",
          role: "advisor" as const,
          active: true,
        }),
        listRequests,
      },
    );

    const results = await service.searchByStudentId("64-12345");
    expect(results.map((result) => result.settlementOption)).toEqual([
      null,
      "next-installment",
      "pay-now",
      null,
      "pay-now",
      "next-installment",
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "awaiting-payment-choice",
      "deferred",
      "paid",
      "pending",
      "cancelled",
      "cancelled",
    ]);
  });

  it("lists every requesting account for the student, including inactive and former Advisors", async () => {
    const listAdvisorIds = vi.fn(async () => ["inactive", "active", "former"]);
    const getIdentity = vi.fn(async (id: string) => {
      if (id === "active") {
        return {
          id,
          fullName: "Active Advisor",
          email: "active@chronos.example",
          role: "advisor" as const,
          active: true,
        };
      }
      if (id === "inactive") {
        return {
          id,
          fullName: "Inactive Advisor",
          email: "inactive@chronos.example",
          role: "advisor" as const,
          active: false,
        };
      }
      return {
        id,
        fullName: "Former Advisor",
        email: "former@chronos.example",
        role: "coordinator" as const,
        active: true,
      };
    });
    const createRequest = vi.fn();
    const service = createExtraCreditHoursService(
      { createRequest },
      {
        findStudentsByStudentId: async () => [
          { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
        ],
        getIdentity,
        listAdvisorIds,
      },
    );

    expect(await service.listRequestingAdvisors("64-12345")).toEqual([
      { id: "active", fullName: "Active Advisor" },
      { id: "former", fullName: "Former Advisor" },
      { id: "inactive", fullName: "Inactive Advisor" },
    ]);
    expect(listAdvisorIds).toHaveBeenCalledWith(["student-a"]);
    expect(getIdentity.mock.calls.map(([id]) => id)).toEqual(["inactive", "active", "former"]);
    expect(createRequest).not.toHaveBeenCalled();
  });
});

function stored(
  id: string,
  status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "cancelled",
  reversalType?: "refund" | "deferred-charge-cancellation",
) {
  return {
    id,
    studentUserId: "student-a",
    advisorUserId: "advisor-a",
    academicTermId: "term-1",
    status,
    settlementStatus:
      status === "paid"
        ? ("settled" as const)
        : status === "cancelled"
          ? ("cancelled" as const)
          : null,
    ...(reversalType ? { reversalType } : {}),
    courses: [],
    requestedHours: 3,
    totalCost: 2400,
    eligibilitySnapshot: {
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
    responseNote: null,
    decidedAt: null,
    submittedAt: new Date("2026-11-06T08:00:00.000Z"),
    requestHistory: extraHoursRequestHistory({ status, reversalType: reversalType ?? null }),
  };
}
