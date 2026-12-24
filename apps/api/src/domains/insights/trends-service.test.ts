import { describe, expect, it } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { curriculumFixtures } from "../courses/curriculum-fixtures.js";
import {
  calculateWeightedTermGpa,
  effectiveAttemptGrade,
  gradeToGucPoints,
  isFailingGrade,
  isPassingGrade,
} from "./grading.js";
import { InsightsAccessError, resolveInsightsScope } from "./scope.js";
import {
  createInsightsTrendsService,
  type AcademicCourseRecordDoc,
  type AttemptRecord,
  type CourseCatalogRecord,
  type InsightsTrendsServiceDeps,
  type MandatoryRemovalRecord,
  type OpenExtraHoursRecord,
  type OpenSlotChangeRecord,
  type PublishedOfferingRecord,
  type ScopedStudentRecord,
  type StandingHistoryRecord,
  type TermRecord,
  type WorkflowRecord,
} from "./trends-service.js";

const ADVISOR_A = "a10000000000000000000001";
const ADVISOR_B = "a10000000000000000000002";
const COORD_ID = "c10000000000000000000001";
const ADMIN_ID = "d10000000000000000000001";

const STU_STRONG = "507f1f77bcf86cd799439011";
const STU_PROBATION_RECOVERED = "507f1f77bcf86cd799439012";
const STU_NEW_PROBATION = "507f1f77bcf86cd799439013";
const STU_OTHER_ADVISOR = "507f1f77bcf86cd799439014";
const STU_UNASSIGNED = "507f1f77bcf86cd799439015";
const STU_NO_DATA = "507f1f77bcf86cd799439016";

const TERM_W25 = "607f1f77bcf86cd799439101";
const TERM_S25 = "607f1f77bcf86cd799439102";
const TERM_W26 = "607f1f77bcf86cd799439103";
const TERM_OTHER_ONLY = "607f1f77bcf86cd799439104";

const caller = (role: CurrentAccount["role"], id: string): CurrentAccount => ({
  id,
  role,
  name: `${role} user`,
  email: role.endsWith("student") ? `${id}@student.chronos.example` : `${id}@chronos.example`,
});

function buildFixtureData() {
  const terms: TermRecord[] = [
    {
      id: TERM_W25,
      name: "Winter 2025",
      academicYear: "2024/2025",
      season: "winter",
      startsAt: new Date("2024-09-20T00:00:00Z"),
      endsAt: new Date("2025-01-20T00:00:00Z"),
    },
    {
      id: TERM_S25,
      name: "Spring 2025",
      academicYear: "2024/2025",
      season: "spring",
      startsAt: new Date("2025-02-15T00:00:00Z"),
      endsAt: new Date("2025-06-15T00:00:00Z"),
    },
    {
      id: TERM_W26,
      name: "Winter 2026",
      academicYear: "2025/2026",
      season: "winter",
      startsAt: new Date("2025-09-20T00:00:00Z"),
      endsAt: new Date("2026-01-20T00:00:00Z"),
    },
    {
      id: TERM_OTHER_ONLY,
      name: "Summer 2025",
      academicYear: "2024/2025",
      season: "summer",
      startsAt: new Date("2025-07-01T00:00:00Z"),
      endsAt: new Date("2025-08-30T00:00:00Z"),
    },
  ];

  // Build completed courses covering all sem 1-6 CS courses for STU_STRONG
  const csSem1To6 = curriculumFixtures.filter(
    (c) => c.majors.includes("CS") && c.recommendedSemesters.some((s) => s <= 6),
  );
  const allCsSem1To6Completed = [
    ...csSem1To6.map((c) => ({ courseCode: c.code, grade: "A" })),
    { courseCode: "AS 102", grade: "A" },
    { courseCode: "RPW 401", grade: "B+" },
  ];

  const students: ScopedStudentRecord[] = [
    {
      userId: STU_STRONG,
      profileId: "p07f1f77bcf86cd799439011",
      fullName: "Nour El-Din",
      studentId: "58-1001",
      studentType: "normal-student",
      major: "CS",
      currentSemester: 7,
      academicStanding: "good-academic-standing",
      gpa: 1.15,
      assignedAdvisorId: null,
      currentAcademicTermId: TERM_W26,
      advisingReasons: [],
      completedCourses: allCsSem1To6Completed,
    },
    {
      userId: STU_PROBATION_RECOVERED,
      profileId: "p07f1f77bcf86cd799439012",
      fullName: "Salma Mansour",
      studentId: "58-2002",
      studentType: "advising-student",
      major: "CS",
      currentSemester: 5,
      academicStanding: "good-academic-standing",
      gpa: 2.35,
      assignedAdvisorId: ADVISOR_A,
      currentAcademicTermId: TERM_W26,
      advisingReasons: ["failed-courses"],
      completedCourses: [
        { courseCode: "CSEN 102", grade: "B" },
        { courseCode: "MATH 103", grade: "C+" },
        { courseCode: "AS 102", grade: "B" },
      ],
    },
    {
      userId: STU_NEW_PROBATION,
      profileId: "p07f1f77bcf86cd799439013",
      fullName: "Youssef Tarek",
      studentId: "58-3003",
      studentType: "advising-student",
      major: "CS",
      currentSemester: 5,
      academicStanding: "probation",
      gpa: 4.15,
      assignedAdvisorId: ADVISOR_A,
      currentAcademicTermId: TERM_W26,
      advisingReasons: ["probation", "failed-courses"],
      completedCourses: [{ courseCode: "CSEN 102", grade: "C" }],
    },
    {
      userId: STU_OTHER_ADVISOR,
      profileId: "p07f1f77bcf86cd799439014",
      fullName: "Hana Sherif",
      studentId: "58-4004",
      studentType: "advising-student",
      major: "DMET",
      currentSemester: 8,
      academicStanding: "probation",
      gpa: 3.9,
      assignedAdvisorId: ADVISOR_B,
      currentAcademicTermId: TERM_OTHER_ONLY,
      advisingReasons: ["probation"],
      completedCourses: [{ courseCode: "DMET 501", grade: "B" }],
    },
    {
      userId: STU_UNASSIGNED,
      profileId: "p07f1f77bcf86cd799439015",
      fullName: "Omar Adel",
      studentId: "58-5005",
      studentType: "advising-student",
      major: "IET",
      currentSemester: 4,
      academicStanding: "good-academic-standing",
      gpa: 2.1,
      assignedAdvisorId: null,
      currentAcademicTermId: TERM_W26,
      advisingReasons: ["transfer"],
      completedCourses: [],
    },
    {
      userId: STU_NO_DATA,
      profileId: "p07f1f77bcf86cd799439016",
      fullName: "Laila Fathy",
      studentId: "64-6006",
      studentType: "normal-student",
      major: "CS",
      currentSemester: 3,
      academicStanding: "good-academic-standing",
      gpa: null,
      assignedAdvisorId: null,
      currentAcademicTermId: TERM_W26,
      advisingReasons: [],
      completedCourses: [],
    },
  ];

  const courses: CourseCatalogRecord[] = [
    {
      code: "CSEN 102",
      name: "Introduction to Computer Science",
      creditHours: 6,
      courseType: "core",
      majors: ["CS", "DMET"],
      recommendedSemesters: [1],
      offeringSeasons: ["winter"],
      prerequisites: [],
    },
    {
      code: "CSEN 202",
      name: "Introduction to Computer Programming",
      creditHours: 6,
      courseType: "core",
      majors: ["CS", "DMET"],
      recommendedSemesters: [2],
      offeringSeasons: ["spring"],
      prerequisites: ["CSEN 102"],
    },
    {
      code: "CSEN 401",
      name: "Computer Programming Lab",
      creditHours: 4,
      courseType: "core",
      majors: ["CS"],
      recommendedSemesters: [4],
      offeringSeasons: ["winter", "spring"],
      prerequisites: ["CSEN 202"],
    },
    {
      code: "CSEN 501",
      name: "Databases I",
      creditHours: 4,
      courseType: "core",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter"],
      prerequisites: ["CSEN 102"],
    },
    {
      code: "CSEN 502",
      name: "Theory of Computation",
      creditHours: 4,
      courseType: "core",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter"],
      prerequisites: ["CSEN 102"],
    },
    {
      code: "CSEN 601",
      name: "Computer System Architecture",
      creditHours: 4,
      courseType: "core",
      majors: ["CS"],
      recommendedSemesters: [6],
      offeringSeasons: ["spring"],
      prerequisites: ["CSEN 501"],
    },
    {
      code: "DMET 501",
      name: "Introduction to Media Engineering",
      creditHours: 4,
      courseType: "core",
      majors: ["DMET"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter", "summer"],
      prerequisites: [],
    },
    {
      code: "RPW 401",
      name: "Research Paper Writing",
      creditHours: 2,
      courseType: "huma",
      majors: ["CS", "DMET"],
      recommendedSemesters: [4],
      offeringSeasons: ["winter", "spring"],
      prerequisites: ["AS 102"],
    },
  ];

  const attempts: AttemptRecord[] = [
    // STU_PROBATION_RECOVERED: W25 failed CSEN 501 (F), S25 passed on makeup (F -> first makeup C = 3.0) + CSEN 202 (B = 2.0)
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_W25,
      courseCode: "CSEN 501",
      result: "F",
      makeups: [],
    },
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_S25,
      courseCode: "CSEN 501",
      result: "F",
      makeups: [{ attempt: "first", result: "C" }],
    },
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_S25,
      courseCode: "CSEN 202",
      result: "B",
      makeups: [],
    },

    // STU_NEW_PROBATION: W25 good standing (A = 1.0 in CSEN 102), S25 failed CSEN 501 (F) and CSEN 502 (FA), W26 failed CSEN 501 again (second makeup still F)
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_W25,
      courseCode: "CSEN 102",
      result: "A",
      makeups: [],
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_S25,
      courseCode: "CSEN 501",
      result: "F",
      makeups: [],
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_S25,
      courseCode: "CSEN 502",
      result: "FA",
      makeups: [],
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_W26,
      courseCode: "CSEN 501",
      result: "F",
      makeups: [
        { attempt: "first", result: "F" },
        { attempt: "second", result: "FF" },
      ],
    },

    // STU_STRONG: W25 A+ (0.7) in CSEN 501
    {
      studentUserId: STU_STRONG,
      academicTermId: TERM_W25,
      courseCode: "CSEN 501",
      result: "A+",
      makeups: [],
    },

    // STU_OTHER_ADVISOR: Summer 2025 only
    {
      studentUserId: STU_OTHER_ADVISOR,
      academicTermId: TERM_OTHER_ONLY,
      courseCode: "DMET 501",
      result: "D",
      makeups: [],
    },
  ];

  const standings: StandingHistoryRecord[] = [
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_W25,
      academicStanding: "probation",
    },
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_S25,
      academicStanding: "good-academic-standing",
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_W25,
      academicStanding: "good-academic-standing",
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_S25,
      academicStanding: "probation",
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_W26,
      academicStanding: "probation",
    },
  ];

  const now = new Date("2025-10-05T12:00:00Z");

  const workflows: WorkflowRecord[] = [
    {
      studentUserId: STU_PROBATION_RECOVERED,
      academicTermId: TERM_W26,
      actions: [{ action: "draft", occurredAt: new Date("2025-10-04T12:00:00Z") }], // 24h in draft
    },
    {
      studentUserId: STU_NEW_PROBATION,
      academicTermId: TERM_W26,
      actions: [
        { action: "draft", occurredAt: new Date("2025-10-01T12:00:00Z") },
        { action: "ready-for-student-review", occurredAt: new Date("2025-10-05T00:00:00Z") }, // 12h
      ],
    },
    {
      studentUserId: STU_OTHER_ADVISOR,
      academicTermId: TERM_OTHER_ONLY,
      actions: [{ action: "processed", occurredAt: new Date("2025-07-05T12:00:00Z") }],
    },
  ];

  const academicRecords: AcademicCourseRecordDoc[] = [
    {
      studentUserId: STU_NEW_PROBATION,
      courseCode: "CSEN 501",
      courseName: "Databases I",
      status: "failed",
      grade: "F",
    },
    {
      studentUserId: STU_NEW_PROBATION,
      courseCode: "CSEN 502",
      courseName: "Theory of Computation",
      status: "failed",
      grade: "FA",
    },
  ];

  const mandatoryRemovals: MandatoryRemovalRecord[] = [
    {
      studentUserId: STU_NEW_PROBATION,
      courseCode: "CSEN 502",
      status: "approved",
    },
  ];

  const openSlotChanges: OpenSlotChangeRecord[] = [
    {
      requesterProfileId: "p07f1f77bcf86cd799439013", // STU_NEW_PROBATION
      academicTermId: TERM_W26,
    },
  ];

  const openExtraHours: OpenExtraHoursRecord[] = [];
  const publishedOfferings: PublishedOfferingRecord[] = [];

  const deps: InsightsTrendsServiceDeps = {
    resolveScope: (c, filters) =>
      resolveInsightsScope(c, filters, {
        findRoleScopeStudents: async ({ id, role }) => {
          const list =
            role === "advisor" ? students.filter((s) => s.assignedAdvisorId === id) : students;
          return list.map((s) => ({
            userId: s.userId,
            studentType: s.studentType,
            major: s.major,
            currentSemester: s.currentSemester,
          }));
        },
      }),
    computeStaleness: async () => ({
      latestRecordAt: new Date("2025-10-05T00:00:00Z"),
      sourceFingerprint: "fp-test",
    }),
    now: () => now,
    findStudentsByUserIds: async (ids) => {
      const set = new Set(ids);
      return students.filter((s) => set.has(s.userId));
    },
    findAllTerms: async () => terms,
    findReferencedTermIds: async (ids) => {
      const set = new Set(ids);
      const termIds = new Set<string>();
      for (const a of attempts) if (set.has(a.studentUserId)) termIds.add(a.academicTermId);
      for (const st of standings) if (set.has(st.studentUserId)) termIds.add(st.academicTermId);
      for (const w of workflows) if (set.has(w.studentUserId)) termIds.add(w.academicTermId);
      for (const s of students)
        if (set.has(s.userId) && s.currentAcademicTermId) termIds.add(s.currentAcademicTermId);
      return [...termIds];
    },
    findAttempts: async (ids) => {
      const set = new Set(ids);
      return attempts.filter((a) => set.has(a.studentUserId));
    },
    findStandingHistory: async (ids) => {
      const set = new Set(ids);
      return standings.filter((s) => set.has(s.studentUserId));
    },
    findCourses: async () => courses,
    findWorkflows: async (ids) => {
      const set = new Set(ids);
      return workflows.filter((w) => set.has(w.studentUserId));
    },
    findAcademicCourseRecords: async (ids) => {
      const set = new Set(ids);
      return academicRecords.filter((r) => set.has(r.studentUserId));
    },
    findMandatoryRemovals: async (ids) => {
      const set = new Set(ids);
      return mandatoryRemovals.filter((r) => set.has(r.studentUserId));
    },
    findOpenSlotChangeRequests: async (profileIds) => {
      const set = new Set(profileIds);
      return openSlotChanges.filter((r) => set.has(r.requesterProfileId));
    },
    findOpenExtraHoursRequests: async (ids) => {
      const set = new Set(ids);
      return openExtraHours.filter((r) => set.has(r.studentUserId));
    },
    findPublishedOfferings: async (termId) =>
      publishedOfferings.filter((o) => o.academicTermId === termId && o.published),
  };

  return {
    deps,
    terms,
    students,
    courses,
    attempts,
    publishedOfferings,
  };
}

describe("university grading scale utilities", () => {
  it("maps university letter grades (lower is better) and returns null for non-scale grades", () => {
    expect(gradeToGucPoints("A+")).toBe(0.7);
    expect(gradeToGucPoints(" a ")).toBe(1.0);
    expect(gradeToGucPoints("D+")).toBe(3.7);
    expect(gradeToGucPoints("D")).toBe(4.0);
    expect(gradeToGucPoints("F")).toBe(5.0);
    expect(gradeToGucPoints("fa")).toBe(5.0);
    expect(gradeToGucPoints("FF")).toBe(5.0);
    expect(gradeToGucPoints("Pass")).toBeNull();
    expect(gradeToGucPoints("Fail")).toBeNull();
    expect(gradeToGucPoints("W")).toBeNull();
    expect(gradeToGucPoints("I")).toBeNull();
    expect(gradeToGucPoints(null)).toBeNull();
  });

  it("classifies passing and failing grades accurately", () => {
    expect(isPassingGrade("A+")).toBe(true);
    expect(isPassingGrade("D")).toBe(true);
    expect(isPassingGrade("Pass")).toBe(true);
    expect(isPassingGrade("F")).toBe(false);
    expect(isPassingGrade("W")).toBe(false);

    expect(isFailingGrade("F")).toBe(true);
    expect(isFailingGrade("FA")).toBe(true);
    expect(isFailingGrade("FF")).toBe(true);
    expect(isFailingGrade("Fail")).toBe(true);
    expect(isFailingGrade("D")).toBe(false);
    expect(isFailingGrade("I")).toBe(false);
  });

  it("applies second makeup over first makeup over initial result", () => {
    expect(
      effectiveAttemptGrade({
        result: "F",
        makeups: [
          { attempt: "first", result: "D" },
          { attempt: "second", result: "C+" },
        ],
      }),
    ).toBe("C+");

    expect(
      effectiveAttemptGrade({
        result: "F",
        makeups: [{ attempt: "first", result: "b-" }],
      }),
    ).toBe("B-");

    expect(effectiveAttemptGrade({ result: "A-", makeups: [] })).toBe("A-");
    expect(effectiveAttemptGrade({ result: null, makeups: [] })).toBeNull();
  });

  it("calculates weighted term GPA and returns null (never 0) when empty", () => {
    // 6 credits * 1.0 (A) + 4 credits * 3.0 (C) = 18 / 10 = 1.80
    expect(
      calculateWeightedTermGpa([
        { grade: "A", creditHours: 6 },
        { grade: "C", creditHours: 4 },
        { grade: "Pass", creditHours: 2 },
        { grade: "B", creditHours: null },
      ]),
    ).toBe(1.8);

    expect(calculateWeightedTermGpa([])).toBeNull();
    expect(
      calculateWeightedTermGpa([
        { grade: "Pass", creditHours: 2 },
        { grade: "W", creditHours: 4 },
      ]),
    ).toBeNull();
  });
});

describe("InsightsTrendsService", () => {
  it("enforces strict role scope isolation: Advisor sees only assigned students and their filterOptions", async () => {
    const { deps } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    const trends = await service.getTrends(caller("advisor", ADVISOR_A));

    // Advisor A has only STU_PROBATION_RECOVERED and STU_NEW_PROBATION (both CS sem 5 advising-students)
    expect(trends.scope.role).toBe("advisor");
    expect(trends.scope.scopeType).toBe("advisor-assigned");
    expect(trends.scope.studentCount).toBe(2);
    expect(trends.scope.totalScopeStudentCount).toBe(2);

    // Filter options MUST NOT leak DMET, IET, sem 8, normal-student, or TERM_OTHER_ONLY
    expect(trends.filterOptions.majors).toEqual(["CS"]);
    expect(trends.filterOptions.semesters).toEqual([5]);
    expect(trends.filterOptions.studentTypes).toEqual(["advising-student"]);
    expect(trends.filterOptions.terms.map((t) => t.id)).not.toContain(TERM_OTHER_ONLY);

    // Advisor A never sees unassigned-advising summary
    expect(trends.summaries.some((s) => s.id === "unassigned-advising")).toBe(false);
  });

  it("allows Coordinator and Administrator to see all students while rejecting students with 403", async () => {
    const { deps } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    const coordTrends = await service.getTrends(caller("coordinator", COORD_ID));
    expect(coordTrends.scope.scopeType).toBe("all-students");
    expect(coordTrends.scope.studentCount).toBe(6);
    expect(coordTrends.filterOptions.majors).toEqual(["CS", "DMET", "IET"]);
    expect(coordTrends.summaries.some((s) => s.id === "unassigned-advising")).toBe(true);

    const adminTrends = await service.getTrends(caller("administrator", ADMIN_ID));
    expect(adminTrends.scope.scopeType).toBe("university");
    expect(adminTrends.scope.studentCount).toBe(6);

    await expect(service.getTrends(caller("normal-student", STU_STRONG))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.getTrends(caller("advising-student", STU_NEW_PROBATION)),
    ).rejects.toBeInstanceOf(InsightsAccessError);
  });

  it("narrows scope with filters and never widens an Advisor's scope", async () => {
    const { deps } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    // Advisor A tries to filter by DMET (belongs to Advisor B's student) -> 0 students, empty averages = null
    const narrowed = await service.getTrends(caller("advisor", ADVISOR_A), { major: "DMET" });
    expect(narrowed.scope.studentCount).toBe(0);
    expect(narrowed.scope.totalScopeStudentCount).toBe(2);
    expect(narrowed.gpaTrend).toEqual([]);
    expect(narrowed.progress.averageCompletedHours).toBeNull();
    expect(narrowed.progress.averageExpectedHours).toBeNull();
  });

  it("computes term GPA (with makeups), probation transitions, course rates, progress, bachelor eligibility, and advising overview", async () => {
    const { deps } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    const trends = await service.getTrends(caller("advisor", ADVISOR_A));

    // GPA trend across W25, S25, W26
    const w25 = trends.gpaTrend.find((p) => p.academicTermId === TERM_W25)!;
    const s25 = trends.gpaTrend.find((p) => p.academicTermId === TERM_S25)!;
    const w26 = trends.gpaTrend.find((p) => p.academicTermId === TERM_W26)!;

    // W25: STU_PROBATION_RECOVERED had F (5.0), STU_NEW_PROBATION had A (1.0) -> avg 3.00
    expect(w25.averageGpa).toBe(3);
    expect(w25.studentCount).toBe(2);
    expect(w25.probationCount).toBe(1);
    expect(w25.goodStandingCount).toBe(1);

    // S25:
    // STU_PROBATION_RECOVERED: CSEN 501 makeup C (3.0 * 4) + CSEN 202 B (2.0 * 6) = 24 / 10 = 2.40
    // STU_NEW_PROBATION: CSEN 501 F (5.0 * 4) + CSEN 502 FA (5.0 * 4) = 40 / 8 = 5.00
    // Average = (2.40 + 5.00) / 2 = 3.70
    expect(s25.averageGpa).toBe(3.7);
    expect(s25.studentCount).toBe(2);

    // W26: STU_NEW_PROBATION had second makeup FF (5.0)
    expect(w26.averageGpa).toBe(5);
    expect(w26.studentCount).toBe(1);

    // Standing transitions:
    // S25: STU_PROBATION_RECOVERED moved off probation; STU_NEW_PROBATION moved onto probation
    const s25Trans = trends.standingTransitions.find((p) => p.academicTermId === TERM_S25)!;
    expect(s25Trans.movedOffProbation).toBe(1);
    expect(s25Trans.movedOntoProbation).toBe(1);
    expect(s25Trans.stayedOnProbation).toBe(0);

    // W26: STU_NEW_PROBATION stayed on probation
    const w26Trans = trends.standingTransitions.find((p) => p.academicTermId === TERM_W26)!;
    expect(w26Trans.stayedOnProbation).toBe(1);

    // Term-filtered transition still remembers W25 standing when filtering to S25
    const s25Only = await service.getTrends(caller("advisor", ADVISOR_A), {
      academicTermId: TERM_S25,
    });
    expect(s25Only.standingTransitions).toHaveLength(1);
    expect(s25Only.standingTransitions[0]!.movedOntoProbation).toBe(1);
    expect(s25Only.standingTransitions[0]!.movedOffProbation).toBe(1);

    // Course rates: S25 CSEN 501 had 2 attempts (1 passed via makeup, 1 failed)
    const s25C501 = trends.courseRates.find(
      (r) => r.academicTermId === TERM_S25 && r.courseCode === "CSEN 501",
    )!;
    expect(s25C501.totalAttempts).toBe(2);
    expect(s25C501.passedCount).toBe(1);
    expect(s25C501.failedCount).toBe(1);
    expect(s25C501.makeupCount).toBe(1);
    expect(s25C501.makeupPassCount).toBe(1);
    expect(s25C501.passRate).toBe(50);
    expect(s25C501.failRate).toBe(50);
    expect(s25C501.makeupRate).toBe(50);

    // Advising overview: STU_NEW_PROBATION has open SlotChangeRequest -> "Change request decision"
    // STU_PROBATION_RECOVERED is in "draft" (24h) -> "Complete and release draft"
    expect(trends.advising.advisingStudentCount).toBe(2);
    expect(trends.advising.blockingSteps).toEqual(
      expect.arrayContaining([
        { blockingStep: "Change request decision", count: 1 },
        { blockingStep: "Complete and release draft", count: 1 },
      ]),
    );
    const draftWf = trends.advising.workflowStatuses.find((w) => w.status === "draft")!;
    expect(draftWf.averageHoursInStatus).toBe(24);
  });

  it("expands flagged summaries within scope with specific student reasons", async () => {
    const { deps } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    const repeated = await service.getSummaryDetail(
      caller("advisor", ADVISOR_A),
      "repeated-course-failures",
    );
    expect(repeated.count).toBe(1);
    expect(repeated.students[0]!.fullName).toBe("Youssef Tarek");
    expect(repeated.students[0]!.reason).toContain("CSEN 501");
    expect(repeated.students[0]!.reason).toContain("twice");

    const multiFailed = await service.getSummaryDetail(
      caller("advisor", ADVISOR_A),
      "multiple-failed-courses",
    );
    expect(multiFailed.count).toBe(1);
    expect(multiFailed.students[0]!.id).toBe(STU_NEW_PROBATION);
    expect(multiFailed.students[0]!.reason).toContain("CSEN 501");
    expect(multiFailed.students[0]!.reason).toContain("CSEN 502");

    // Advisor A expanding unassigned-advising gets 0 students (cannot see Omar Adel)
    const advisorUnassigned = await service.getSummaryDetail(
      caller("advisor", ADVISOR_A),
      "unassigned-advising",
    );
    expect(advisorUnassigned.count).toBe(0);
    expect(advisorUnassigned.students).toEqual([]);

    // Coordinator expanding unassigned-advising sees Omar Adel
    const coordUnassigned = await service.getSummaryDetail(
      caller("coordinator", COORD_ID),
      "unassigned-advising",
    );
    expect(coordUnassigned.count).toBe(1);
    expect(coordUnassigned.students[0]!.fullName).toBe("Omar Adel");

    // Coordinator bachelor eligibility: STU_STRONG is eligible; STU_UNASSIGNED (IET) is not applicable
    const coordTrends = await service.getTrends(caller("coordinator", COORD_ID));
    expect(coordTrends.bachelorEligibility.eligibleCount).toBe(1);
    expect(coordTrends.bachelorEligibility.notApplicableCount).toBe(1);
    expect(coordTrends.progress.missingDataCount).toBeGreaterThanOrEqual(2); // STU_NO_DATA & STU_UNASSIGNED
  });

  it("builds a PII-free student dossier with strict rules-first constraints", async () => {
    const { deps, publishedOfferings } = buildFixtureData();
    const service = createInsightsTrendsService(deps);

    const dossier = await service.buildStudentDossier(STU_NEW_PROBATION, {
      targetAcademicTermId: TERM_W26,
    });

    // Zero PII in anonymizedRecord
    const serialized = JSON.stringify(dossier.anonymizedRecord);
    expect(serialized).not.toContain("Youssef Tarek");
    expect(serialized).not.toContain("58-3003");
    expect(serialized).not.toContain(STU_NEW_PROBATION);
    expect(serialized).not.toContain(ADVISOR_A);
    expect(serialized).not.toContain("@");

    // Completed terms count (W25, S25 — excludes the active target term W26)
    expect(dossier.completedTermsCount).toBe(2);

    // Probation hour allowance: Semester 5 standard = 30, 25% reduction -> ceil(22.5) = 23
    expect(dossier.rulesContext.creditHourAllowance).toEqual({
      standardHours: 30,
      allowedHours: 23,
      reductionPercent: 25,
    });

    // Target term is Winter 2026:
    // - CSEN 102 already passed -> excluded
    // - CSEN 202 is spring-only -> excluded
    // - CSEN 401 requires CSEN 202 (unmet prerequisite) -> excluded
    // - CSEN 601 requires CSEN 501 (unmet prerequisite) and spring-only -> excluded
    // - RPW 401 requires AS 102 (unmet prerequisite) -> excluded
    // - CSEN 501 (winter, prereq CSEN 102 met, failed, NO approved removal) -> eligible & isMandatory: true
    // - CSEN 502 (winter, prereq CSEN 102 met, failed, HAS approved removal) -> eligible & isMandatory: false
    // - DMET 501 is DMET-only -> excluded
    expect(dossier.rulesContext.eligibleCourses.map((c) => c.code)).toEqual([
      "CSEN 501",
      "CSEN 502",
    ]);
    expect(dossier.rulesContext.eligibleCourses[0]!.isMandatory).toBe(true);
    expect(dossier.rulesContext.eligibleCourses[1]!.isMandatory).toBe(false);
    expect(dossier.rulesContext.blockingStep).toBe("Change request decision");

    // When published offerings exist for Winter 2026 containing only CSEN 501, eligibleCourses narrows to CSEN 501
    publishedOfferings.push({
      academicTermId: TERM_W26,
      courseCode: "CSEN 501",
      published: true,
      eligibleGroups: [{ major: "CS", semester: 5 }],
    });
    const dossierWithOfferings = await service.buildStudentDossier(STU_NEW_PROBATION, {
      targetAcademicTermId: TERM_W26,
    });
    expect(dossierWithOfferings.rulesContext.eligibleCourses.map((c) => c.code)).toEqual([
      "CSEN 501",
    ]);

    // Student with no recorded results has completedTermsCount = 0
    const emptyDossier = await service.buildStudentDossier(STU_NO_DATA);
    expect(emptyDossier.completedTermsCount).toBe(0);

    // Unknown student throws 404
    await expect(service.buildStudentDossier("000000000000000000000000")).rejects.toMatchObject({
      status: 404,
    });
  });
});
