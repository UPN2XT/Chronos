// Client-side mirror of the API's exit-exam eligibility rules.
// The placement window is the advisor's current plan term rows, so removing a
// season from the plan (e.g. Spring) immediately unlocks the exit-exam option
// for a failed course that can only be taken in that season — even when the
// academic term list still contains a term of that season.

export interface PlanTermRow {
  season: "winter" | "spring" | "summer";
  academicYear: string;
}

export interface EligibilityCourse {
  code: string;
  creditHours: number | null;
  prerequisites?: string[];
  offeringSeasons?: string[];
}

export interface PlanExitExamEligibility {
  eligible: boolean;
  blockedReason: string | null;
  unplaceableReasons: string[];
}

export function computePlanExitExamEligibility(args: {
  planTerms: PlanTermRow[];
  failedRemainingCourses: EligibilityCourse[];
  remainingCourses: EligibilityCourse[];
  completedCourseCodes: string[];
  currentCourseCodes: string[];
  allowedHours: number;
}): PlanExitExamEligibility {
  const { planTerms, failedRemainingCourses } = args;

  if (failedRemainingCourses.length === 0) {
    return {
      eligible: false,
      blockedReason:
        "The student has no failed remaining courses that could be replaced by an exit exam.",
      unplaceableReasons: [],
    };
  }

  if (failedRemainingCourses.length > 1) {
    return {
      eligible: false,
      blockedReason: `The student has ${failedRemainingCourses.length} failed remaining courses; an exit exam can replace exactly one.`,
      unplaceableReasons: [],
    };
  }

  const course = failedRemainingCourses[0]!;
  // The plan can cover at most the next three terms (Winter, Spring, Summer).
  const nextTerms = planTerms.slice(0, 3);
  const nextSeasons = new Set<string>(nextTerms.map((term) => term.season));
  const nextTermNames = nextTerms.map((term) => `${term.season} ${term.academicYear}`).join(", ");

  const unplaceableReasons: string[] = [];
  if (!course.offeringSeasons?.some((season) => nextSeasons.has(season))) {
    unplaceableReasons.push(
      `Course ${course.code} is not offered in any of the next terms (${nextTermNames}).`,
    );
  }
  if (course.creditHours !== null && course.creditHours > args.allowedHours) {
    unplaceableReasons.push(
      `Course ${course.code} (${course.creditHours} credit hours) exceeds the per-term limit of ${args.allowedHours} credit hours, so no valid placement remains.`,
    );
  }

  const completedCodes = new Set(args.completedCourseCodes.map((c) => c.toUpperCase()));
  const currentCodes = new Set(args.currentCourseCodes.map((c) => c.toUpperCase()));
  const remainingByCode = new Map(args.remainingCourses.map((c) => [c.code.toUpperCase(), c]));
  for (const rawPrerequisite of course.prerequisites ?? []) {
    const prerequisite = rawPrerequisite.trim().toUpperCase();
    if (completedCodes.has(prerequisite) || currentCodes.has(prerequisite)) continue;
    const prerequisiteCourse = remainingByCode.get(prerequisite);
    if (!prerequisiteCourse) continue;
    if (!prerequisiteCourse.offeringSeasons?.some((season) => nextSeasons.has(season))) {
      unplaceableReasons.push(
        `Prerequisite ${prerequisite} of course ${course.code} is also not offered in the next terms, so ${course.code} cannot be scheduled after it.`,
      );
    }
  }

  if (unplaceableReasons.length === 0) {
    return {
      eligible: false,
      blockedReason: `Course ${course.code} can still be placed in the next Winter, Spring or Summer term. Assign it to a term instead of requesting an exit exam.`,
      unplaceableReasons: [],
    };
  }

  return { eligible: true, blockedReason: null, unplaceableReasons };
}
