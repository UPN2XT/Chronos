import { curriculumFixtures } from "../courses/curriculum-fixtures.js";

// Semesters 1–2 have no specified standard allowance.
export function calculateCreditHourAllowance(
  semester: number | null | undefined,
  standing: "good-academic-standing" | "probation" | null | undefined,
) {
  if (!semester || !Number.isInteger(semester) || semester < 3 || !standing) return null;
  const standardHours = semester <= 4 ? 34 : semester <= 6 ? 30 : semester === 7 ? 28 : 24;
  const reductionPercent: 0 | 25 = standing === "probation" ? 25 : 0;
  return {
    standardHours,
    allowedHours: Math.ceil((standardHours * (100 - reductionPercent)) / 100),
    reductionPercent,
  };
}

export function calculateAcademicStanding(
  gpa: number | null | undefined,
): "good-academic-standing" | "probation" | null {
  if (gpa === null || gpa === undefined) return null;

  return gpa >= 3.7 ? "probation" : "good-academic-standing";
}

export function calculateBachelorProjectEligibility(
  major: string | null | undefined,
  completedCourses: { courseCode: string; grade: string }[],
) {
  if (major !== "CS" && major !== "DMET") return null;

  const requiredCourses = curriculumFixtures.filter(
    (course) =>
      course.majors.includes(major) &&
      course.recommendedSemesters.some((semester) => semester <= 6),
  );

  const recordedGrades = new Map(
    completedCourses.map((course) => [course.courseCode, course.grade]),
  );

  const missingCourses = requiredCourses
    .filter((course) => !recordedGrades.has(course.code))
    .map((course) => course.code);

  const failedCourses = requiredCourses
    .filter((course) => recordedGrades.get(course.code) === "F")
    .map((course) => course.code);

  const englishCourses = ["AS 102", "RPW 401"];

  const missingEnglishCourses = englishCourses.filter((code) => !recordedGrades.has(code));

  const failedEnglishCourses = englishCourses.filter((code) => recordedGrades.get(code) === "F");

  const englishComplete = missingEnglishCourses.length === 0 && failedEnglishCourses.length === 0;

  const eligible = englishComplete && missingCourses.length === 0 && failedCourses.length <= 2;

  return {
    eligible,
    failedCourses,
    missingCourses,
    englishComplete,
  };
}
