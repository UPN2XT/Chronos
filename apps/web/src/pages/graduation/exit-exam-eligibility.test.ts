import { describe, expect, it } from "vitest";
import { computePlanExitExamEligibility } from "./exit-exam-eligibility";

const springOnlyCourse = {
  code: "CSEN 603",
  creditHours: 3,
  prerequisites: [],
  offeringSeasons: ["spring"],
};

function baseArgs(overrides: Partial<Parameters<typeof computePlanExitExamEligibility>[0]> = {}) {
  return {
    planTerms: [
      { season: "winter" as const, academicYear: "2026/2027" },
      { season: "spring" as const, academicYear: "2025/2026" },
      { season: "summer" as const, academicYear: "2025/2026" },
    ],
    failedRemainingCourses: [springOnlyCourse],
    remainingCourses: [springOnlyCourse],
    completedCourseCodes: [],
    currentCourseCodes: [],
    allowedHours: 24,
    ...overrides,
  };
}

describe("computePlanExitExamEligibility", () => {
  it("is blocked while the plan still contains a term of the course's season", () => {
    const result = computePlanExitExamEligibility(baseArgs());

    expect(result.eligible).toBe(false);
    expect(result.blockedReason).toMatch(/can still be placed/);
  });

  it("is eligible once the plan no longer contains a term of the course's season", () => {
    const result = computePlanExitExamEligibility(
      baseArgs({
        planTerms: [
          { season: "winter", academicYear: "2026/2027" },
          { season: "summer", academicYear: "2025/2026" },
        ],
      }),
    );

    expect(result.eligible).toBe(true);
    expect(result.blockedReason).toBeNull();
    expect(result.unplaceableReasons.join(" ")).toMatch(/not offered in any of the next terms/);
  });

  it("is blocked when there are no failed remaining courses", () => {
    const result = computePlanExitExamEligibility(baseArgs({ failedRemainingCourses: [] }));

    expect(result.eligible).toBe(false);
    expect(result.blockedReason).toMatch(/no failed remaining courses/);
  });

  it("is blocked when there is more than one failed remaining course", () => {
    const result = computePlanExitExamEligibility(
      baseArgs({
        failedRemainingCourses: [
          springOnlyCourse,
          { code: "CSEN 604", creditHours: 3, prerequisites: [], offeringSeasons: ["spring"] },
        ],
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.blockedReason).toMatch(/exactly one/);
  });

  it("is eligible when the course exceeds the per-term credit-hour limit", () => {
    const oversized = { ...springOnlyCourse, creditHours: 30 };
    const result = computePlanExitExamEligibility(
      baseArgs({ failedRemainingCourses: [oversized], remainingCourses: [oversized] }),
    );

    expect(result.eligible).toBe(true);
    expect(result.unplaceableReasons.join(" ")).toMatch(/exceeds the per-term limit/);
  });
});
