import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth, type Auth } from "../../infrastructure/auth.js";
import { demoSeedTag, demoUsers } from "../../infrastructure/demo-fixtures.js";
import {
  calculateAcademicStanding,
  calculateBachelorProjectEligibility,
  calculateCreditHourAllowance,
} from "../accounts/academic-policy.js";
import { StudentProfile } from "../accounts/model.js";
import { AcademicStandingHistory } from "../accounts/probation-model.js";
import { ProbationWarningOutbox } from "../accounts/probation-notification-model.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "../advising/model.js";
import { curriculumFixtures } from "../courses/curriculum-fixtures.js";
import { Notification } from "../notifications/model.js";
import { ScheduleWorkflow, StudentSchedule } from "../schedules/model.js";
import { AcademicTerm } from "../terms/model.js";
import { CourseAttemptResult, StudentTermAttendance } from "../transcripts/model.js";
import {
  buildInsightsCompletedCourses,
  deleteDemoInsights,
  deleteDemoInsightsTerm,
  effectiveAttemptGrade,
  insightsDemoAdvisors,
  insightsDemoUsers,
  insightsHistoricalTerms,
  insightsStudentScenarios,
  provisionDemoInsights,
  type InsightsHistoricalTermKey,
} from "./demo-insights.js";
import { InsightAnalysisCache, TermStudentRecommendation } from "./model.js";

const GRADE_POINTS: Record<string, number> = {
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
};

const courseByCode = new Map(curriculumFixtures.map((course) => [course.code, course]));
const termByKey = new Map(insightsHistoricalTerms.map((term) => [term.key, term]));
const termOrder: readonly InsightsHistoricalTermKey[] = [
  "winter-2023",
  "spring-2024",
  "winter-2025",
  "spring-2026",
];

function computeWeightedTermGpa(
  attempts: readonly {
    courseCode: string;
    result: string;
    makeups?: readonly { result: string }[];
  }[],
): number | null {
  let weightedSum = 0;
  let totalHours = 0;
  for (const attempt of attempts) {
    const course = courseByCode.get(attempt.courseCode);
    const hours = course?.creditHours ?? 0;
    const finalGrade = effectiveAttemptGrade(attempt as never);
    const points = GRADE_POINTS[finalGrade];
    if (points === undefined || hours <= 0) continue;
    weightedSum += points * hours;
    totalHours += hours;
  }
  return totalHours > 0 ? weightedSum / totalHours : null;
}

describe("academic insights demo fixtures", () => {
  it("covers all 8 required student archetypes from the spec", () => {
    const archetypes = new Set(insightsStudentScenarios.map((scenario) => scenario.archetype));
    expect(archetypes).toEqual(
      new Set([
        "consistently-strong",
        "probation-recovered",
        "newly-on-probation",
        "repeated-course-fail",
        "behind-expected-hours",
        "missing-rpw-english",
        "normal-on-track",
        "no-results",
        "cohort-member",
      ]),
    );
  });

  it("defines at least two advisors with disjoint assigned students plus unassigned advising students", () => {
    expect(insightsDemoAdvisors.length).toBeGreaterThanOrEqual(2);
    const assignedByAdvisor = new Map<string, string[]>();
    for (const advisor of insightsDemoAdvisors) {
      assignedByAdvisor.set(advisor.key, []);
    }
    const unassignedAdvising: string[] = [];
    for (const scenario of insightsStudentScenarios) {
      if (scenario.assignedAdvisorKey) {
        assignedByAdvisor.get(scenario.assignedAdvisorKey)?.push(scenario.key);
      } else if (scenario.role === "advising-student") {
        unassignedAdvising.push(scenario.key);
      }
    }
    for (const advisor of insightsDemoAdvisors) {
      expect(assignedByAdvisor.get(advisor.key)!.length).toBeGreaterThanOrEqual(3);
    }
    expect(unassignedAdvising.length).toBeGreaterThanOrEqual(2);
  });

  it("uses unique XX-XXXX student IDs and non-colliding demo user keys", () => {
    const existingKeys = new Set(demoUsers.map((user) => user.key));
    const seenKeys = new Set<string>();
    for (const user of insightsDemoUsers) {
      expect(existingKeys.has(user.key)).toBe(false);
      expect(seenKeys.has(user.key)).toBe(false);
      seenKeys.add(user.key);
    }

    const seenStudentIds = new Set<string>();
    for (const scenario of insightsStudentScenarios) {
      expect(scenario.studentId).toMatch(/^\d{2}-\d{4}$/);
      expect(seenStudentIds.has(scenario.studentId)).toBe(false);
      seenStudentIds.add(scenario.studentId);
    }
  });

  it.each(insightsStudentScenarios.map((scenario) => [scenario.key, scenario] as const))(
    "%s satisfies catalogue codes, majors, offering seasons, chronological prerequisites, hour allowances, and standing alignment",
    (_key, scenario) => {
      const completed = buildInsightsCompletedCourses(scenario);
      for (const entry of completed) {
        const course = courseByCode.get(entry.courseCode);
        expect(course, `Unknown completed course ${entry.courseCode}`).toBeDefined();
        expect(course!.majors).toContain(scenario.major);
        expect(entry.grade).not.toBe("F");
      }

      for (const record of scenario.failedAcademicRecords ?? []) {
        const course = courseByCode.get(record.courseCode);
        expect(course, `Unknown academic record course ${record.courseCode}`).toBeDefined();
        expect(course!.majors).toContain(scenario.major);
      }

      // Pre-history foundation courses (Sem 1–2 and languages completed before Winter 2023).
      const passedBeforeTerm = new Set<string>();
      for (const entry of completed) {
        const course = courseByCode.get(entry.courseCode)!;
        const minSem = Math.min(...course.recommendedSemesters);
        if (minSem <= 2 || course.courseType === "huma") {
          passedBeforeTerm.add(entry.courseCode);
        }
      }

      let previousStanding: "good-academic-standing" | "probation" = "good-academic-standing";

      for (const [termIndex, termKey] of termOrder.entries()) {
        const term = termByKey.get(termKey)!;
        const termAttempts = scenario.attempts.filter((attempt) => attempt.termKey === termKey);
        if (termAttempts.length === 0) continue;

        let termHours = 0;
        for (const attempt of termAttempts) {
          const course = courseByCode.get(attempt.courseCode);
          expect(course, `Unknown attempt course ${attempt.courseCode}`).toBeDefined();
          expect(course!.majors).toContain(scenario.major);
          expect(course!.offeringSeasons).toContain(term.season);
          for (const prereq of course!.prerequisites) {
            expect(
              passedBeforeTerm.has(prereq),
              `${scenario.key} attempted ${attempt.courseCode} in ${termKey} without prerequisite ${prereq}`,
            ).toBe(true);
          }
          termHours += course!.creditHours;
        }

        const semesterAtTerm = Math.max(3, scenario.currentSemester - (4 - termIndex));
        const allowance = calculateCreditHourAllowance(semesterAtTerm, previousStanding);
        expect(allowance).not.toBeNull();
        expect(termHours).toBeLessThanOrEqual(allowance!.allowedHours);

        const termGpa = computeWeightedTermGpa(termAttempts);
        expect(termGpa).not.toBeNull();
        const expectedStanding = calculateAcademicStanding(termGpa);
        const recordedStanding = scenario.standings.find((s) => s.termKey === termKey);
        expect(recordedStanding?.standing).toBe(expectedStanding);

        for (const attempt of termAttempts) {
          if (effectiveAttemptGrade(attempt) !== "F") {
            passedBeforeTerm.add(attempt.courseCode);
          }
        }
        previousStanding = recordedStanding!.standing;
      }
    },
  );

  it("models each archetype's exact academic signature", () => {
    const byKey = new Map(insightsStudentScenarios.map((s) => [s.key, s]));

    // Consistently strong
    const strong = byKey.get("insights-strong")!;
    for (const termKey of termOrder) {
      const gpa = computeWeightedTermGpa(strong.attempts.filter((a) => a.termKey === termKey));
      expect(gpa).toBeLessThanOrEqual(1.2);
    }
    expect(
      calculateBachelorProjectEligibility(strong.major, buildInsightsCompletedCourses(strong))
        ?.eligible,
    ).toBe(true);

    // Probation then recovered (with makeup pass)
    const recovered = byKey.get("insights-recovered")!;
    expect(recovered.standings.map((s) => s.standing)).toEqual([
      "good-academic-standing",
      "probation",
      "probation",
      "good-academic-standing",
    ]);
    expect(
      recovered.attempts.some(
        (a) =>
          a.termKey === "spring-2026" &&
          (a.makeups?.length ?? 0) > 0 &&
          effectiveAttemptGrade(a) !== "F",
      ),
    ).toBe(true);

    // Newly on probation
    const newProbation = byKey.get("insights-new-probation")!;
    expect(newProbation.standings.map((s) => s.standing)).toEqual([
      "good-academic-standing",
      "good-academic-standing",
      "good-academic-standing",
      "probation",
    ]);
    expect(newProbation.academicStanding).toBe("probation");

    // Repeatedly fails one course (with first & second makeup)
    const repeatFail = byKey.get("insights-repeat-fail")!;
    const csen501Fails = repeatFail.attempts.filter(
      (a) => a.courseCode === "CSEN 501" && effectiveAttemptGrade(a) === "F",
    );
    expect(csen501Fails.length).toBeGreaterThanOrEqual(2);
    expect(csen501Fails.some((a) => a.makeups?.some((m) => m.attempt === "second"))).toBe(true);

    // Behind on expected hours
    const behind = byKey.get("insights-behind-hours")!;
    const behindHours = buildInsightsCompletedCourses(behind).reduce(
      (sum, entry) => sum + (courseByCode.get(entry.courseCode)?.creditHours ?? 0),
      0,
    );
    expect(behind.currentSemester).toBe(6);
    expect(behindHours).toBeLessThan(95);

    // Missing RPW/English for bachelor eligibility
    const missingRpw = byKey.get("insights-missing-rpw")!;
    const rpwEligibility = calculateBachelorProjectEligibility(
      missingRpw.major,
      buildInsightsCompletedCourses(missingRpw),
    );
    expect(rpwEligibility).toEqual({
      eligible: false,
      failedCourses: [],
      missingCourses: ["RPW 401"],
      englishComplete: false,
    });
    expect(missingRpw.assignedAdvisorKey).toBeNull();

    // On-track normal student
    const normal = byKey.get("insights-normal-ontrack")!;
    expect(normal.role).toBe("normal-student");
    expect(normal.assignedAdvisorKey).toBeNull();
    expect(normal.attempts.length).toBeGreaterThanOrEqual(12);
    expect(
      calculateBachelorProjectEligibility(normal.major, buildInsightsCompletedCourses(normal))
        ?.eligible,
    ).toBe(true);

    // Student with no results (must be skipped by per-semester recommendation job)
    const noResults = byKey.get("insights-no-results")!;
    expect(noResults.attempts).toHaveLength(0);
    expect(noResults.standings).toHaveLength(0);
    expect(buildInsightsCompletedCourses(noResults)).toHaveLength(0);
    expect(noResults.gpa).toBeNull();
  });

  it("includes enough student attempts per core course and both first and second makeups for trend charts", () => {
    const attemptsByCourse = new Map<string, number>();
    let firstMakeupCount = 0;
    let secondMakeupCount = 0;

    for (const scenario of insightsStudentScenarios) {
      for (const attempt of scenario.attempts) {
        attemptsByCourse.set(
          attempt.courseCode,
          (attemptsByCourse.get(attempt.courseCode) ?? 0) + 1,
        );
        for (const entry of attempt.makeups ?? []) {
          if (entry.attempt === "first") firstMakeupCount += 1;
          if (entry.attempt === "second") secondMakeupCount += 1;
        }
      }
    }

    for (const code of ["CSEN 301", "CSEN 401", "CSEN 501", "MATH 501", "CSEN 601", "CSEN 602"]) {
      expect(
        attemptsByCourse.get(code) ?? 0,
        `Too few attempts for ${code}`,
      ).toBeGreaterThanOrEqual(8);
    }
    expect(firstMakeupCount).toBeGreaterThanOrEqual(6);
    expect(secondMakeupCount).toBeGreaterThanOrEqual(2);
  });
});

describe("deleteDemoInsights cleanup unit checks", () => {
  it("removes insights caches, term recommendations, notifications, academic records, profiles, and users for tagged demo accounts only", async () => {
    const fakeUsersByEmail = new Map<string, { id: string; email: string; seedTag: string }>();
    insightsDemoUsers.forEach((fixture, idx) => {
      const domain = fixture.role.endsWith("student")
        ? "student.chronos.example"
        : "chronos.example";
      const email = `${fixture.key}@${domain}`;
      fakeUsersByEmail.set(email, {
        id: `507f1f77bcf86cd7994390${String(idx + 10).padStart(2, "0")}`,
        email,
        seedTag: demoSeedTag,
      });
    });

    const deletedUserIds: string[] = [];
    const fakeAuth = {
      $context: Promise.resolve({
        internalAdapter: {
          findUserByEmail: vi.fn(async (email: string) => {
            const user = fakeUsersByEmail.get(email);
            return user ? { user } : null;
          }),
          deleteUser: vi.fn(async (id: string) => {
            deletedUserIds.push(id);
          }),
          deleteVerificationByIdentifier: vi.fn(async () => {}),
        },
      }),
    } as unknown as Auth;

    const spies = [
      vi.spyOn(InsightAnalysisCache, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi
        .spyOn(TermStudentRecommendation, "deleteMany")
        .mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(Notification, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(CourseAttemptResult, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(StudentTermAttendance, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi
        .spyOn(AcademicStandingHistory, "deleteMany")
        .mockResolvedValue({ deletedCount: 1 } as never),
      vi
        .spyOn(ProbationWarningOutbox, "deleteMany")
        .mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(AcademicCourseRecord, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi
        .spyOn(MandatoryCourseRemovalRequest, "deleteMany")
        .mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(ScheduleWorkflow, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(StudentSchedule, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(StudentProfile, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(AcademicTerm, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(AcademicTerm, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never),
      vi.spyOn(console, "log").mockImplementation(() => {}),
    ];

    try {
      await deleteDemoInsights(fakeAuth);
      const protectedTermId = "507f1f77bcf86cd799439099";
      await deleteDemoInsightsTerm([protectedTermId]);

      expect(InsightAnalysisCache.deleteMany).toHaveBeenCalledTimes(1);
      expect(TermStudentRecommendation.deleteMany).toHaveBeenCalledTimes(1);
      expect(Notification.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          $or: expect.arrayContaining([
            expect.objectContaining({ type: "insights.term-recommendation" }),
          ]),
        }),
      );
      expect(CourseAttemptResult.deleteMany).toHaveBeenCalledTimes(1);
      expect(StudentTermAttendance.deleteMany).toHaveBeenCalledTimes(1);
      expect(AcademicStandingHistory.deleteMany).toHaveBeenCalledTimes(1);
      expect(AcademicCourseRecord.deleteMany).toHaveBeenCalledTimes(1);
      expect(ScheduleWorkflow.deleteMany).toHaveBeenCalledTimes(1);
      expect(StudentProfile.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({ seedTag: demoSeedTag }),
      );
      expect(deletedUserIds).toHaveLength(insightsDemoUsers.length);
      expect(AcademicTerm.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          seedTag: demoSeedTag,
          _id: { $nin: [protectedTermId] },
        }),
      );
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "academic insights demo provisioning integration",
  { timeout: 20000 },
  () => {
    const databaseName = `chronos_insights_demo_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv("BETTER_AUTH_SECRET", "chronos-insights-demo-test-secret-at-least-32-characters");
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      auth = createAuth(mongoose.connection, async () => {});
    });

    beforeEach(async () => {
      const collections = await mongoose.connection.db!.collections();
      for (const collection of collections) await collection.deleteMany({});
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_insights_demo_[a-f\d]{32}$/.test(mongoose.connection.name)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
      }
    });

    it("seeds idempotently and deletes every insights demo record while preserving unrelated data", async () => {
      await provisionDemoInsights(auth, "create", "DemoPassword123!");
      const firstProfileCount = await StudentProfile.countDocuments();
      const firstAttemptCount = await CourseAttemptResult.countDocuments();
      const firstStandingCount = await AcademicStandingHistory.countDocuments();
      const firstTermCount = await AcademicTerm.countDocuments();

      expect(firstProfileCount).toBe(insightsStudentScenarios.length);
      expect(firstAttemptCount).toBeGreaterThan(100);
      expect(firstStandingCount).toBe(44);
      expect(firstTermCount).toBe(5);

      // Rerun must be 100% idempotent.
      await provisionDemoInsights(auth, "create", "DemoPassword123!");
      expect(await StudentProfile.countDocuments()).toBe(firstProfileCount);
      expect(await CourseAttemptResult.countDocuments()).toBe(firstAttemptCount);
      expect(await AcademicStandingHistory.countDocuments()).toBe(firstStandingCount);
      expect(await AcademicTerm.countDocuments()).toBe(firstTermCount);

      // Seed an unrelated non-demo profile and cache entry to verify cleanup isolation.
      const unrelatedUserId = new mongoose.Types.ObjectId().toString();
      await StudentProfile.create({
        userId: unrelatedUserId,
        studentId: "65-7777",
        faculty: "MET",
        major: "CS",
        currentSemester: 3,
        academicStanding: "good-academic-standing",
      });
      await InsightAnalysisCache.create({
        kind: "group",
        scopeKey: "coordinator|major=*|semester=*|studentType=*|term=*",
        ownerRole: "coordinator",
        ownerUserId: unrelatedUserId,
        model: "gemini-2.5-flash",
        generatedAt: new Date(),
        sourceFingerprint: "unrelated-fingerprint",
        payload: { summary: "keep", conclusions: [], recommendedActions: [] },
      });

      await provisionDemoInsights(auth, "delete");

      expect(await StudentProfile.countDocuments()).toBe(1);
      expect(await CourseAttemptResult.countDocuments()).toBe(0);
      expect(await StudentTermAttendance.countDocuments()).toBe(0);
      expect(await AcademicStandingHistory.countDocuments()).toBe(0);
      expect(await AcademicCourseRecord.countDocuments()).toBe(0);
      expect(await ScheduleWorkflow.countDocuments()).toBe(0);
      expect(await AcademicTerm.countDocuments()).toBe(0);
      expect(await InsightAnalysisCache.countDocuments()).toBe(1);
    });
  },
);
