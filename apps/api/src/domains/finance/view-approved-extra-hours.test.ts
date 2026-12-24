import { describe, expect, it } from "vitest";
import { approvedExtraHoursRequestSchema, myExtraHoursHistoryRecordSchema } from "./contract.js";

describe("Approved extra-hours view contract", () => {
  it("requires courses, credit hours, price per hour, subtotals and total cost on the approved DTO", () => {
    const parsed = approvedExtraHoursRequestSchema.parse({
      id: "request-88",
      academicTermId: "winter-2026",
      courses: [
        {
          courseCode: "CSEN 401",
          courseName: "Networks",
          creditHours: 3,
          pricePerHour: 800,
          subtotal: 2400,
        },
      ],
      totalCost: 2400,
      approvedAt: "2026-11-05T10:00:00.000Z",
      nextInstallment: null,
      gatewayPaymentStatus: null,
    });
    expect(parsed.courses[0]).toEqual({
      courseCode: "CSEN 401",
      courseName: "Networks",
      creditHours: 3,
      pricePerHour: 800,
      subtotal: 2400,
    });
    expect(parsed.totalCost).toBe(2400);
    expect(() =>
      approvedExtraHoursRequestSchema.parse({
        ...parsed,
        courses: [
          { courseCode: "CSEN 401", courseName: "Networks", creditHours: 3, subtotal: 2400 },
        ],
      }),
    ).toThrow();
  });

  it("requires the same itemization on the student's own history records", () => {
    const parsed = myExtraHoursHistoryRecordSchema.parse({
      id: "request-88-deferred",
      academicTermId: "winter-2026",
      status: "deferred",
      settlementOption: "next-installment",
      paymentMethod: null,
      settlementStatus: "outstanding",
      courses: [
        {
          courseCode: "MATH 301",
          courseName: "Calculus",
          creditHours: 4,
          pricePerHour: 1000,
          subtotal: 4000,
        },
      ],
      totalCost: 4000,
      approvedAt: "2026-11-01T10:00:00.000Z",
      submittedAt: "2026-10-31T10:00:00.000Z",
      requestHistory: {
        status: "deferred",
        decision: {
          result: "approved",
          decidedAt: "2026-11-01T10:00:00.000Z",
          responseNote: null,
        },
        events: [
          { kind: "awaiting-payment-choice", occurredAt: "2026-11-01T10:00:00.000Z" },
          { kind: "deferred", occurredAt: "2026-11-02T10:00:00.000Z" },
        ],
      },
    });
    expect(parsed.approvedAt).toBe("2026-11-01T10:00:00.000Z");
    expect(parsed.courses[0]?.pricePerHour).toBe(1000);
    expect(() =>
      myExtraHoursHistoryRecordSchema.parse({
        ...parsed,
        courses: [
          {
            courseCode: "MATH 301",
            courseName: "Calculus",
            creditHours: 4,
            subtotal: 4000,
          },
        ],
      }),
    ).toThrow();
  });
});
