/**
 * university grading scale utilities.
 * On the German scale, lower GPA is better (0.7 = A+, 5.0 = F/FA/FF) and
 * academic probation starts at GPA >= 3.70.
 */

export const PROBATION_GPA_THRESHOLD = 3.7;

export const GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 0.7,
  A: 1.0,
  "A-": 1.3,
  "B+": 1.7,
  B: 2.0,
  "B-": 2.3,
  "C+": 2.7,
  C: 3.0,
  "C-": 3.3,
  "D+": 3.7,
  D: 4.0,
  F: 5.0,
  FA: 5.0,
  FF: 5.0,
};

const PASSING_GRADES = new Set([
  "A+",
  "A",
  "A-",
  "B+",
  "B",
  "B-",
  "C+",
  "C",
  "C-",
  "D+",
  "D",
  "PASS",
]);

const FAILING_GRADES = new Set(["F", "FA", "FF", "FAIL"]);

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function normalizeGrade(grade: string | null | undefined): string | null {
  if (typeof grade !== "string") return null;
  const trimmed = grade.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function gradeToGucPoints(grade: string | null | undefined): number | null {
  const normalized = normalizeGrade(grade);
  if (!normalized) return null;
  const points = GRADE_POINTS[normalized];
  return typeof points === "number" ? points : null;
}

export function effectiveAttemptGrade(attempt: {
  result?: string | null;
  makeups?: ReadonlyArray<{ attempt: "first" | "second"; result: string }>;
}): string | null {
  const makeups = attempt.makeups ?? [];
  const second = makeups.find((m) => m.attempt === "second");
  if (second) {
    const normalized = normalizeGrade(second.result);
    if (normalized) return normalized;
  }
  const first = makeups.find((m) => m.attempt === "first");
  if (first) {
    const normalized = normalizeGrade(first.result);
    if (normalized) return normalized;
  }
  return normalizeGrade(attempt.result ?? null);
}

export function isPassingGrade(grade: string | null | undefined): boolean {
  const normalized = normalizeGrade(grade);
  return normalized !== null && PASSING_GRADES.has(normalized);
}

export function isFailingGrade(grade: string | null | undefined): boolean {
  const normalized = normalizeGrade(grade);
  return normalized !== null && FAILING_GRADES.has(normalized);
}

export function calculateWeightedTermGpa(
  attempts: ReadonlyArray<{ grade: string | null; creditHours: number | null }>,
): number | null {
  let weightedSum = 0;
  let totalCredits = 0;

  for (const attempt of attempts) {
    const points = gradeToGucPoints(attempt.grade);
    if (points === null) continue;
    if (
      attempt.creditHours === null ||
      !Number.isFinite(attempt.creditHours) ||
      attempt.creditHours <= 0
    ) {
      continue;
    }
    weightedSum += points * attempt.creditHours;
    totalCredits += attempt.creditHours;
  }

  if (totalCredits === 0) return null;
  return roundTo(weightedSum / totalCredits, 2);
}
