import { describe, expect, it } from "vitest";
import { createExtraCreditHoursService, extraHoursSearchCriteria } from "./extra-credit-hours.js";

describe("Withdrawn status handling", () => {
  it("keeps withdrawn visible in unfiltered history while decision/settlement filters exclude it", () => {
    expect(extraHoursSearchCriteria().statuses).toContain("withdrawn");
    expect(extraHoursSearchCriteria({ decision: "pending" }).statuses).not.toContain("withdrawn");
    expect(extraHoursSearchCriteria({ decision: "approved" }).statuses).not.toContain("withdrawn");
    expect(extraHoursSearchCriteria({ decision: "rejected" }).statuses).not.toContain("withdrawn");
    expect(extraHoursSearchCriteria({ settlementOption: "pay-now" }).statuses).toEqual([
      "paid",
      "cancelled",
    ]);
    expect(extraHoursSearchCriteria({ settlementOption: "pay-now" }).statuses).not.toContain(
      "withdrawn",
    );
  });

  it("reports withdrawn explicitly in Coordinator results instead of mapping it to approved", async () => {
    const service = createExtraCreditHoursService(
      {},
      {
        findStudentsByStudentId: async () => [
          { id: "student-1", fullName: "Mariam Example", studentId: "64-12345" },
        ],
        getIdentity: async () => null,
        listRequests: async () => [
          {
            id: "request-1",
            studentUserId: "student-1",
            advisorUserId: "advisor-1",
            academicTermId: "term-1",
            status: "withdrawn",
            courses: [
              {
                courseCode: "CSEN 501",
                courseName: "Networks",
                creditHours: 2,
                classification: "new",
                pricePerHour: 800,
                subtotal: 1600,
              },
            ],
            requestedHours: 2,
            totalCost: 1600,
            settlementStatus: null,
            eligibilitySnapshot: {
              academicStanding: "good-academic-standing" as const,
              currentCreditHours: 28,
              standardAllowance: 30,
              graduatingWithinOneYear: false,
              allowedExtraHours: 2,
              requestedHours: 2,
              resultingTotalHours: 30,
              maximumTotalHours: 33,
              absoluteMaximumHours: 34,
              withinAbsoluteMaximum: true,
              eligible: true,
            },
            responseNote: null,
            decidedAt: null,
            submittedAt: new Date("2026-11-16T10:00:00.000Z"),
            requestHistory: {
              status: "withdrawn",
              decision: { result: "withdrawn", decidedAt: null, responseNote: null },
              events: [{ kind: "withdrawn", occurredAt: null }],
            },
          },
        ],
      },
    );
    const [record] = await service.searchByStudentId("64-12345");
    expect(record).toMatchObject({
      status: "withdrawn",
      decision: "withdrawn",
      settlementOption: null,
    });
  });
});
