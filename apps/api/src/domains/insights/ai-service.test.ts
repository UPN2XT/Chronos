import { afterEach, describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import {
  AiNotConfiguredError,
  AiProviderError,
  AiSecurityError,
  type AiProvider,
} from "../../infrastructure/ai/index.js";
import {
  ADVISORY_NOTICE,
  type GroupAiAnalysisPayload,
  type InsightsTrendsResponse,
  type StudentAiRecommendationPayload,
  type StudentRulesContext,
} from "./contract.js";
import { InsightsAccessError, assertStaffCanAccessStudent, resolveInsightsScope } from "./scope.js";
import type { AnonymizedStudentAcademicRecord, InsightsTrendsService } from "./types.js";
import {
  assertNoStudentPii,
  buildGroupAnalysisPromptPayload,
  buildStudentAnalysisPromptPayload,
  buildTermRecommendationPromptPayload,
  createInsightsAiService,
  sanitizeStudentRecommendationsByRules,
  sanitizeTermRecommendationContent,
  type CachedInsightRecord,
  type InsightsCacheStore,
  type StoredTermRecommendationRecord,
} from "./ai-service.js";

function makeAccount(overrides: Partial<CurrentAccount> = {}): CurrentAccount {
  return {
    id: "507f1f77bcf86cd799439011",
    email: "advisor.a@chronos.example",
    name: "Dr. Amina Advisor",
    role: "advisor",
    status: "active",
    ...overrides,
  } as CurrentAccount;
}

function makeInMemoryCacheStore(
  initialTermRecs: StoredTermRecommendationRecord[] = [],
): InsightsCacheStore & {
  analysisMap: Map<string, CachedInsightRecord>;
  termRecs: StoredTermRecommendationRecord[];
  upsertCalls: number;
} {
  const analysisMap = new Map<string, CachedInsightRecord>();
  const termRecs = [...initialTermRecs];
  return {
    analysisMap,
    termRecs,
    upsertCalls: 0,
    async findAnalysisCache(kind, scopeKey) {
      return analysisMap.get(`${kind}:${scopeKey}`) ?? null;
    },
    async upsertAnalysisCache(record) {
      this.upsertCalls += 1;
      analysisMap.set(`${record.kind}:${record.scopeKey}`, record);
      return record;
    },
    async listTermRecommendationsForStudent(studentUserId) {
      return termRecs
        .filter((r) => r.studentUserId === studentUserId)
        .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime());
    },
  };
}

function makeMockProvider(options: {
  model?: string;
  configured?: boolean;
  onGenerateStructured?: (opts: {
    systemPrompt?: string;
    prompt: string;
    schema: Record<string, unknown>;
    parse: (raw: unknown) => unknown;
    temperature?: number;
    signal?: AbortSignal;
  }) => Promise<unknown>;
}): AiProvider & {
  generateStructuredSpy: ReturnType<typeof vi.fn>;
} {
  const generateStructuredSpy = vi.fn(async (callOpts) => {
    if (options.onGenerateStructured) {
      return options.onGenerateStructured(callOpts);
    }
    throw new Error("Unexpected generateStructured call");
  });

  return {
    name: "gemini",
    model: options.model ?? "gemini-3.5-flash-lite",
    isConfigured: () => options.configured ?? true,
    generateText: vi.fn(async () => ""),
    generateStructured: generateStructuredSpy as AiProvider["generateStructured"],
    chatTurn: vi.fn(async () => ({ text: "", toolCalls: [] })),
    embedBatch: vi.fn(async () => null),
    generateStructuredSpy,
  };
}

function makeSampleTrends(overrides: Partial<InsightsTrendsResponse> = {}): InsightsTrendsResponse {
  return {
    scope: {
      role: "advisor",
      scopeType: "advisor-assigned",
      label: "Your assigned students",
      studentCount: 6,
      totalScopeStudentCount: 6,
      filters: {
        major: "CSEN",
        semester: null,
        studentType: null,
        academicTermId: null,
      },
      termCount: 2,
      termsCovered: [
        {
          id: "650000000000000000000001",
          name: "Winter 2025",
          academicYear: "2025/2026",
          season: "winter",
          startsAt: "2025-10-01T00:00:00.000Z",
          endsAt: "2026-01-31T00:00:00.000Z",
        },
        {
          id: "650000000000000000000002",
          name: "Spring 2026",
          academicYear: "2025/2026",
          season: "spring",
          startsAt: "2026-02-15T00:00:00.000Z",
          endsAt: "2026-06-15T00:00:00.000Z",
        },
      ],
    },
    filterOptions: {
      majors: ["CSEN"],
      semesters: [4, 6],
      terms: [
        {
          id: "650000000000000000000001",
          name: "Winter 2025",
          academicYear: "2025/2026",
          season: "winter",
        },
      ],
      studentTypes: ["advising-student"],
    },
    gpaTrend: [
      {
        academicTermId: "650000000000000000000001",
        termName: "Winter 2025",
        academicYear: "2025/2026",
        season: "winter",
        startsAt: "2025-10-01T00:00:00.000Z",
        averageGpa: 3.15,
        studentCount: 6,
        probationCount: 2,
        goodStandingCount: 4,
      },
      {
        academicTermId: "650000000000000000000002",
        termName: "Spring 2026",
        academicYear: "2025/2026",
        season: "spring",
        startsAt: "2026-02-15T00:00:00.000Z",
        averageGpa: 3.45,
        studentCount: 6,
        probationCount: 3,
        goodStandingCount: 3,
      },
    ],
    standingTransitions: [
      {
        academicTermId: "650000000000000000000002",
        termName: "Spring 2026",
        academicYear: "2025/2026",
        season: "spring",
        probationCount: 3,
        goodStandingCount: 3,
        movedOntoProbation: 1,
        movedOffProbation: 0,
        stayedOnProbation: 2,
      },
    ],
    courseRates: [
      {
        academicTermId: "650000000000000000000002",
        termName: "Spring 2026",
        courseCode: "CSEN401",
        courseName: "Computer Programming Lab",
        totalAttempts: 6,
        passedCount: 4,
        failedCount: 2,
        makeupCount: 2,
        makeupPassCount: 1,
        passRate: 66.7,
        failRate: 33.3,
        makeupRate: 33.3,
      },
    ],
    progress: {
      evaluatedStudentCount: 6,
      missingDataCount: 0,
      onTrackCount: 4,
      behindCount: 2,
      averageCompletedHours: 84,
      averageExpectedHours: 96,
      buckets: [
        { status: "on-track", label: "On track", studentCount: 4 },
        { status: "slightly-behind", label: "Slightly behind", studentCount: 2 },
      ],
    },
    bachelorEligibility: {
      evaluatedStudentCount: 6,
      eligibleCount: 4,
      ineligibleCount: 2,
      notApplicableCount: 0,
      missingSem1To6Count: 1,
      missingEnglishRpwCount: 1,
      failedLimitExceededCount: 0,
    },
    advising: {
      advisingStudentCount: 6,
      reasonBreakdown: [{ reason: "probation", count: 3 }],
      workflowStatuses: [{ status: "advisor-review", count: 4, averageHoursInStatus: 28.5 }],
      blockingSteps: [{ blockingStep: "advisor-approval", count: 2 }],
    },
    summaries: [
      {
        id: "probation-current",
        category: "gpa-probation",
        title: "3 students currently on probation",
        description: "Students with GPA >= 3.70 on the German scale.",
        count: 3,
        severity: "warning",
      },
    ],
    latestRecordAt: "2026-06-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeSampleRulesContext(overrides: Partial<StudentRulesContext> = {}): StudentRulesContext {
  return {
    targetTerm: {
      id: "650000000000000000000003",
      name: "Winter 2026",
      season: "winter",
      academicYear: "2026/2027",
    },
    creditHourAllowance: {
      standardHours: 20,
      allowedHours: 15,
      reductionPercent: 25,
    },
    eligibleCourses: [
      {
        code: "CSEN401",
        name: "Computer Programming Lab",
        creditHours: 6,
        offeringSeasons: ["winter", "spring"],
        isMandatory: true,
      },
      {
        code: "CSEN402",
        name: "Algorithms",
        creditHours: 6,
        offeringSeasons: ["winter"],
        isMandatory: true,
      },
      {
        code: "CSEN403",
        name: "Software Engineering",
        creditHours: 6,
        offeringSeasons: ["winter"],
        isMandatory: false,
      },
      {
        code: "HUM401",
        name: "Technical Writing",
        creditHours: 3,
        offeringSeasons: ["winter", "spring"],
        isMandatory: false,
      },
    ],
    bachelorEligibility: {
      eligible: false,
      missingCourses: ["CSEN501"],
      failedCourses: ["CSEN401"],
      englishComplete: false,
    },
    workflowStatus: "advisor-review",
    blockingStep: "advisor-approval",
    ...overrides,
  };
}

function makeSampleAnonymizedRecord(
  overrides: Partial<AnonymizedStudentAcademicRecord> = {},
): AnonymizedStudentAcademicRecord {
  const rulesContext = overrides.rulesContext ?? makeSampleRulesContext();
  return {
    studentType: "advising-student",
    major: "CSEN",
    currentSemester: 6,
    academicStanding: "probation",
    cumulativeGpa: 3.85,
    advisingReasons: ["probation", "failed-mandatory-course"],
    completedCreditHours: 84,
    expectedCreditHours: 100,
    termResults: [
      {
        termName: "Spring 2026",
        academicYear: "2025/2026",
        season: "spring",
        termGpa: 3.92,
        courses: [
          {
            courseCode: "CSEN401",
            courseName: "Computer Programming Lab",
            creditHours: 6,
            initialResult: "F",
            finalResult: "F",
            makeupCount: 1,
          },
          {
            courseCode: "CSEN301",
            courseName: "Data Structures",
            creditHours: 6,
            initialResult: "B",
            finalResult: "B",
            makeupCount: 0,
          },
        ],
      },
    ],
    remainingRequiredCourses: [
      {
        code: "CSEN401",
        name: "Computer Programming Lab",
        creditHours: 6,
        offeringSeasons: ["winter", "spring"],
        prerequisites: ["CSEN301"],
        prerequisitesMet: true,
        isMandatory: true,
      },
      {
        code: "CSEN501",
        name: "Distributed Systems",
        creditHours: 6,
        offeringSeasons: ["spring"],
        prerequisites: ["CSEN401"],
        prerequisitesMet: false,
        isMandatory: true,
      },
    ],
    rulesContext,
    ...overrides,
  };
}

const originalFastModelEnv = process.env["GEMINI_FAST_MODEL"];

afterEach(() => {
  if (originalFastModelEnv === undefined) {
    delete process.env["GEMINI_FAST_MODEL"];
  } else {
    process.env["GEMINI_FAST_MODEL"] = originalFastModelEnv;
  }
});

describe("insights ai-service", () => {
  describe("group analysis privacy, caching, staleness, and advisor isolation", () => {
    it("sends ONLY aggregated metrics with zero student PII and cites German scale", async () => {
      const advisorA = makeAccount({ id: "advisor-a", role: "advisor" });
      const cacheStore = makeInMemoryCacheStore();
      const trendsResponse = makeSampleTrends();

      const mockProvider = makeMockProvider({
        model: "gemini-3.5-flash-lite",
        onGenerateStructured: async ({ parse }) =>
          parse({
            summary: "Probation counts rose from 2 to 3 across the 6 assigned CSEN students.",
            conclusions: [
              {
                text: "Average GPA worsened from 3.15 to 3.45 on the German scale.",
                citedMetric: "averageGpa: 3.15 (Winter 2025) -> 3.45 (Spring 2026)",
                isHypothesis: false,
              },
              {
                text: "This may reflect the 33.3% failure rate in CSEN401.",
                citedMetric: "CSEN401 failRate: 33.3% (2/6 attempts)",
                isHypothesis: false, // should be promoted to true due to hypothesis phrasing
              },
            ],
            recommendedActions: [
              {
                title: "Review advising plans for students on probation",
                detail: "Prioritize the 3 probation students before advising deadlines.",
                citedMetric: "probationCount: 3 in Spring 2026",
                priority: "high",
              },
            ],
          } satisfies GroupAiAnalysisPayload),
      });

      const trendsService: InsightsTrendsService = {
        getTrends: vi.fn(async () => trendsResponse),
        getSummaryDetail: vi.fn(),
        buildStudentDossier: vi.fn(),
      };

      const service = createInsightsAiService({
        trends: trendsService,
        createProvider: () => mockProvider,
        resolveScope: (caller, filters) =>
          resolveInsightsScope(caller, filters, {
            findRoleScopeStudents: async () => [
              {
                userId: "student-user-1",
                studentType: "advising-student",
                major: "CSEN",
                currentSemester: 6,
              },
            ],
          }),
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-06-01T10:00:00.000Z"),
          sourceFingerprint: "fp-initial",
        }),
        cacheStore,
        now: () => new Date("2026-06-02T12:00:00.000Z"),
      });

      const result = await service.regenerateGroupAnalysis(advisorA, { major: "CSEN" });

      expect(mockProvider.generateStructuredSpy).toHaveBeenCalledTimes(1);
      const callArgs = mockProvider.generateStructuredSpy.mock.calls[0]?.[0] as {
        systemPrompt: string;
        prompt: string;
      };

      // Prompt contains aggregates only — zero names, student IDs, user IDs, or emails.
      expect(callArgs.prompt).toContain("Winter 2025");
      expect(callArgs.prompt).toContain("CSEN401");
      expect(callArgs.prompt).not.toContain("student-user-1");
      expect(callArgs.prompt).not.toContain("@chronos.example");
      expect(callArgs.prompt).not.toContain("@student.chronos.example");
      expect(callArgs.prompt).not.toContain("advisor.a");
      expect(callArgs.prompt).not.toMatch(/\b\d{2}-\d{4,5}\b/);
      expect(callArgs.systemPrompt).toContain("Lower GPA is BETTER");

      expect(result.analysis).not.toBeNull();
      expect(result.analysis?.model).toBe("gemini-3.5-flash-lite");
      expect(result.analysis?.generatedAt).toBe("2026-06-02T12:00:00.000Z");
      expect(result.analysis?.isStale).toBe(false);
      expect(result.analysis?.advisoryNotice).toBe(ADVISORY_NOTICE);
      // Hypothesis phrasing promoted isHypothesis to true
      expect(result.analysis?.conclusions[1]?.isHypothesis).toBe(true);
    });

    it("returns cached result as fresh and flips isStale to true when records or fingerprint change", async () => {
      const advisorA = makeAccount({ id: "advisor-a", role: "advisor" });
      const cacheStore = makeInMemoryCacheStore();
      let latestRecordAt = new Date("2026-06-01T10:00:00.000Z");
      let sourceFingerprint = "fp-1";

      const mockProvider = makeMockProvider({
        onGenerateStructured: async ({ parse }) =>
          parse({
            summary: "Cohort overview.",
            conclusions: [
              {
                text: "4 of 6 students are on track.",
                citedMetric: "onTrackCount: 4 / 6",
                isHypothesis: false,
              },
            ],
            recommendedActions: [],
          }),
      });

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(async () => makeSampleTrends()),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(),
        },
        createProvider: () => mockProvider,
        resolveScope: (caller, filters) =>
          resolveInsightsScope(caller, filters, {
            findRoleScopeStudents: async () => [
              {
                userId: "student-1",
                studentType: "advising-student",
                major: "CSEN",
                currentSemester: 6,
              },
            ],
          }),
        computeStaleness: async () => ({ latestRecordAt, sourceFingerprint }),
        cacheStore,
        now: () => new Date("2026-06-02T12:00:00.000Z"),
      });

      await service.regenerateGroupAnalysis(advisorA);

      // Fresh immediately after generation
      const fresh = await service.getCachedGroupAnalysis(advisorA);
      expect(fresh.analysis?.isStale).toBe(false);
      expect(fresh.analysis?.generatedAt).toBe("2026-06-02T12:00:00.000Z");
      expect(fresh.analysis?.model).toBe("gemini-3.5-flash-lite");

      // Record updated after generatedAt -> stale
      latestRecordAt = new Date("2026-06-03T08:00:00.000Z");
      const staleByTime = await service.getCachedGroupAnalysis(advisorA);
      expect(staleByTime.analysis?.isStale).toBe(true);
      expect(staleByTime.analysis?.staleReason).toBeTruthy();

      // Revert timestamp, change fingerprint (e.g., advisor assignment or standing change) -> stale
      latestRecordAt = new Date("2026-06-01T10:00:00.000Z");
      sourceFingerprint = "fp-2";
      const staleByFingerprint = await service.getCachedGroupAnalysis(advisorA);
      expect(staleByFingerprint.analysis?.isStale).toBe(true);
    });

    it("isolates Advisor A cached analysis from Advisor B using distinct scope keys", async () => {
      const advisorA = makeAccount({ id: "advisor-a", role: "advisor" });
      const advisorB = makeAccount({ id: "advisor-b", role: "advisor" });
      const cacheStore = makeInMemoryCacheStore();

      const mockProvider = makeMockProvider({
        onGenerateStructured: async ({ parse }) =>
          parse({
            summary: "Advisor A summary.",
            conclusions: [],
            recommendedActions: [],
          }),
      });

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(async () => makeSampleTrends()),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(),
        },
        createProvider: () => mockProvider,
        resolveScope: (caller, filters) =>
          resolveInsightsScope(caller, filters, {
            findRoleScopeStudents: async (c) =>
              c.id === "advisor-a"
                ? [
                    {
                      userId: "stu-a",
                      studentType: "advising-student",
                      major: "CSEN",
                      currentSemester: 6,
                    },
                  ]
                : [
                    {
                      userId: "stu-b",
                      studentType: "advising-student",
                      major: "CSEN",
                      currentSemester: 6,
                    },
                  ],
          }),
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-06-01T10:00:00.000Z"),
          sourceFingerprint: "fp-same",
        }),
        cacheStore,
        now: () => new Date("2026-06-02T12:00:00.000Z"),
      });

      const generatedA = await service.regenerateGroupAnalysis(advisorA, { major: "CSEN" });
      expect(generatedA.analysis?.scopeKey).toContain("advisor:advisor-a");

      // Advisor B with the exact same filter must NOT see Advisor A's cached entry
      const cachedForB = await service.getCachedGroupAnalysis(advisorB, { major: "CSEN" });
      expect(cachedForB.analysis).toBeNull();
    });
  });

  describe("per-student privacy, access control, and rules-first enforcement", () => {
    it("never sends student fullName, studentId, or email to generateStructured", async () => {
      const advisorA = makeAccount({ id: "advisor-a", role: "advisor" });
      const cacheStore = makeInMemoryCacheStore();
      const anonymizedRecord = makeSampleAnonymizedRecord();
      // Simulate accidental PII attached at runtime to ensure buildStudentAnalysisPromptPayload strips it
      const noisyRecord = Object.assign({}, anonymizedRecord, {
        fullName: "Mina Tadros",
        studentId: "49-8821",
        email: "mina.tadros@student.chronos.example",
      }) as AnonymizedStudentAcademicRecord;

      const mockProvider = makeMockProvider({
        onGenerateStructured: async ({ parse }) =>
          parse({
            assessment: "Student is on probation with 15 allowed hours for Winter 2026.",
            nextSteps: [
              {
                title: "Retake CSEN401 and take CSEN402",
                detail: "Focus on mandatory courses within your 15-hour limit.",
                citedFact: "CSEN401 failed in Spring 2026; allowedHours is 15.",
                category: "course-plan",
                recommendedCourses: ["CSEN401", "CSEN402"],
              },
            ],
          } satisfies StudentAiRecommendationPayload),
      });

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(async () => ({
            anonymizedRecord: noisyRecord,
            rulesContext: anonymizedRecord.rulesContext,
            completedTermsCount: 2,
          })),
        },
        createProvider: () => mockProvider,
        assertStudentAccess: (caller, id) =>
          assertStaffCanAccessStudent(caller, id, {
            findStudentByIdentifier: async () => ({
              userId: "student-1",
              studentId: "49-8821",
              fullName: "Mina Tadros",
              studentType: "advising-student",
              assignedAdvisorId: "advisor-a",
              major: "CSEN",
              currentSemester: 6,
              academicStanding: "probation",
            }),
          }),
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-06-01T10:00:00.000Z"),
          sourceFingerprint: "stu-fp-1",
        }),
        cacheStore,
        now: () => new Date("2026-06-02T12:00:00.000Z"),
      });

      await service.regenerateStudentRecommendations(advisorA, "49-8821");

      const callArgs = mockProvider.generateStructuredSpy.mock.calls[0]?.[0] as {
        prompt: string;
      };
      expect(callArgs.prompt).not.toContain("Mina Tadros");
      expect(callArgs.prompt).not.toContain("49-8821");
      expect(callArgs.prompt).not.toContain("mina.tadros@student.chronos.example");
      expect(callArgs.prompt).not.toContain("student-1");
      expect(callArgs.prompt).toContain("CSEN401");
    });

    it("assertNoStudentPii throws AiSecurityError when name, ID, or email leaks", () => {
      expect(() =>
        assertNoStudentPii("Student Mina Tadros has GPA 3.8", { fullName: "Mina Tadros" }),
      ).toThrow(AiSecurityError);
      expect(() =>
        assertNoStudentPii("Record for 49-8821 in CSEN", { studentId: "49-8821" }),
      ).toThrow(AiSecurityError);
      expect(() => assertNoStudentPii("Contact test.user@student.chronos.example")).toThrow(
        AiSecurityError,
      );
    });

    it("removes ineligible courses and clamps courses exceeding probation allowedHours (mandatory first)", () => {
      const rulesContext = makeSampleRulesContext({
        creditHourAllowance: {
          standardHours: 20,
          allowedHours: 15,
          reductionPercent: 25,
        },
      });
      // Eligible courses:
      // CSEN401 (6h, mandatory), CSEN402 (6h, mandatory), CSEN403 (6h, optional), HUM401 (3h, optional)
      // Ineligible: CSEN501 (missing prereq / spring-only), MATH999 (non-existent)

      const rawAiPayload: StudentAiRecommendationPayload = {
        assessment: "Take four courses next term.",
        nextSteps: [
          {
            title: "Register for CSEN403, CSEN501, CSEN401, CSEN402, HUM401",
            detail: "Take CSEN403, CSEN501, CSEN401, CSEN402, and HUM401 in Winter 2026.",
            citedFact: "", // empty citedFact must be backfilled
            category: "course-plan",
            // Optional CSEN403 listed BEFORE mandatory CSEN401/CSEN402, plus ineligible CSEN501 & MATH999
            recommendedCourses: ["CSEN403", "CSEN501", "CSEN401", "CSEN402", "HUM401", "MATH999"],
          },
          {
            title: "Try CSEN501 anyway",
            detail: "Add CSEN501 if possible.",
            citedFact: "CSEN501 is remaining.",
            category: "course-plan",
            recommendedCourses: ["CSEN501"],
          },
        ],
      };

      const sanitized = sanitizeStudentRecommendationsByRules(rawAiPayload, rulesContext);

      const allRecommended = sanitized.nextSteps.flatMap((s) => s.recommendedCourses);
      // Ineligible courses strictly removed
      expect(allRecommended).not.toContain("CSEN501");
      expect(allRecommended).not.toContain("MATH999");
      // Mandatory courses (CSEN401 6h + CSEN402 6h = 12h) prioritized over optional CSEN403 (6h -> 18h > 15h dropped),
      // while HUM401 (3h -> 15h <= 15h) fits!
      expect(allRecommended).toContain("CSEN401");
      expect(allRecommended).toContain("CSEN402");
      expect(allRecommended).toContain("HUM401");
      expect(allRecommended).not.toContain("CSEN403");

      const creditMap = new Map(
        rulesContext.eligibleCourses.map((c) => [c.code, c.creditHours ?? 0]),
      );
      const totalHours = allRecommended.reduce((sum, code) => sum + (creditMap.get(code) ?? 0), 0);
      expect(totalHours).toBeLessThanOrEqual(15);

      // Step 2 (only ineligible CSEN501) was dropped, and Step 1 text no longer mentions CSEN501 or CSEN403
      for (const step of sanitized.nextSteps) {
        expect(step.citedFact.trim().length).toBeGreaterThan(0);
        expect(step.detail).not.toContain("CSEN501");
        expect(step.title).not.toContain("CSEN501");
      }
    });

    it("rejects an advisor accessing an unassigned student with 403", async () => {
      const advisorB = makeAccount({ id: "advisor-b", role: "advisor" });
      const buildDossierSpy = vi.fn();
      const mockProvider = makeMockProvider({});

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: buildDossierSpy,
        },
        createProvider: () => mockProvider,
        assertStudentAccess: (caller, id) =>
          assertStaffCanAccessStudent(caller, id, {
            findStudentByIdentifier: async () => ({
              userId: "student-1",
              studentId: "49-8821",
              fullName: "Mina Tadros",
              studentType: "advising-student",
              assignedAdvisorId: "advisor-a", // assigned to advisor-a, NOT advisor-b
              major: "CSEN",
              currentSemester: 6,
              academicStanding: "probation",
            }),
          }),
        cacheStore: makeInMemoryCacheStore(),
      });

      await expect(service.getStudentRecommendations(advisorB, "student-1")).rejects.toThrow(
        InsightsAccessError,
      );
      await expect(
        service.regenerateStudentRecommendations(advisorB, "student-1"),
      ).rejects.toMatchObject({ status: 403 });
      expect(buildDossierSpy).not.toHaveBeenCalled();
      expect(mockProvider.generateStructuredSpy).not.toHaveBeenCalled();
    });

    it("includes semesterHistory with staleness flags when staff views student recommendations", async () => {
      const coordinator = makeAccount({ id: "coord-1", role: "coordinator" });
      const cacheStore = makeInMemoryCacheStore([
        {
          id: "term-rec-1",
          studentUserId: "student-1",
          academicTermId: "term-w26",
          termName: "Winter 2026",
          academicYear: "2026/2027",
          termSeason: "winter",
          model: "gemini-3.5-flash-lite",
          generatedAt: new Date("2026-10-01T08:00:00.000Z"),
          latestRecordAt: new Date("2026-09-20T08:00:00.000Z"),
          sourceFingerprint: "old-fp",
          title: "Winter 2026 recommendations",
          body: "Focus on CSEN401 and CSEN402.",
          steps: [
            {
              summary: "Prioritize CSEN401",
              detail: "You are eligible for CSEN401 this Winter.",
              factBasis: "Eligible course list includes CSEN401.",
              actionUrl: "/schedule",
            },
          ],
          actionUrl: "/schedule",
          notifiedAt: new Date("2026-10-01T08:01:00.000Z"),
        },
      ]);

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(async () => ({
            anonymizedRecord: makeSampleAnonymizedRecord(),
            rulesContext: makeSampleRulesContext(),
            completedTermsCount: 2,
          })),
        },
        assertStudentAccess: (caller, id) =>
          assertStaffCanAccessStudent(caller, id, {
            findStudentByIdentifier: async () => ({
              userId: "student-1",
              studentId: "49-8821",
              fullName: "Mina Tadros",
              studentType: "advising-student",
              assignedAdvisorId: "advisor-a",
              major: "CSEN",
              currentSemester: 6,
              academicStanding: "probation",
            }),
          }),
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-10-05T08:00:00.000Z"),
          sourceFingerprint: "new-fp",
        }),
        cacheStore,
      });

      const response = await service.getStudentRecommendations(coordinator, "student-1");
      expect(response.semesterHistory).toHaveLength(1);
      expect(response.semesterHistory[0]?.isStale).toBe(true);
      expect(response.semesterHistory[0]?.advisoryNotice).toBe(ADVISORY_NOTICE);
    });
  });

  describe("getMyTermRecommendations", () => {
    it("rejects staff roles with 403 and returns generatedAt + isStale for students", async () => {
      const advisor = makeAccount({ id: "advisor-a", role: "advisor" });
      const student = makeAccount({ id: "student-1", role: "normal-student" });

      const cacheStore = makeInMemoryCacheStore([
        {
          id: "rec-older",
          studentUserId: "student-1",
          academicTermId: "term-s26",
          termName: "Spring 2026",
          academicYear: "2025/2026",
          termSeason: "spring",
          model: "gemini-3.5-flash-lite",
          generatedAt: new Date("2026-02-15T08:00:00.000Z"),
          latestRecordAt: new Date("2026-02-01T08:00:00.000Z"),
          sourceFingerprint: "fp-old",
          title: "Spring 2026 recommendations",
          body: "Stay on track with your registered courses.",
          steps: [],
          actionUrl: "/schedule",
          notifiedAt: new Date("2026-02-15T08:01:00.000Z"),
        },
        {
          id: "rec-latest",
          studentUserId: "student-1",
          academicTermId: "term-w26",
          termName: "Winter 2026",
          academicYear: "2026/2027",
          termSeason: "winter",
          model: "gemini-3.5-flash-lite",
          generatedAt: new Date("2026-10-01T08:00:00.000Z"),
          latestRecordAt: new Date("2026-09-25T08:00:00.000Z"),
          sourceFingerprint: "fp-current",
          title: "Winter 2026 recommendations",
          body: "You are eligible for CSEN401 this Winter.",
          steps: [
            {
              summary: "Prioritize CSEN401",
              detail: "You are eligible for CSEN401 this Winter.",
              factBasis: "All prerequisites met.",
              actionUrl: "/schedule",
            },
          ],
          actionUrl: "/schedule",
          notifiedAt: new Date("2026-10-01T08:02:00.000Z"),
        },
      ]);

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(),
        },
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-09-25T08:00:00.000Z"),
          sourceFingerprint: "fp-current",
        }),
        cacheStore,
      });

      await expect(service.getMyTermRecommendations(advisor)).rejects.toMatchObject({
        status: 403,
      });

      const result = await service.getMyTermRecommendations(student);
      expect(result.latest?.id).toBe("rec-latest");
      expect(result.latest?.generatedAt).toBe("2026-10-01T08:00:00.000Z");
      expect(result.latest?.isStale).toBe(false);
      expect(result.latest?.advisoryNotice).toBe(ADVISORY_NOTICE);
      expect(result.history).toHaveLength(2);
      expect(result.history[1]?.id).toBe("rec-older");
      expect(result.history[1]?.isStale).toBe(true);
    });
  });

  describe("generateTermRecommendationForStudent and content safety guard", () => {
    it("uses fast model, sends zero PII, enforces 1-3 steps and length limits", async () => {
      process.env["GEMINI_FAST_MODEL"] = "gemini-3.5-flash-lite-custom";
      const createProviderSpy = vi.fn((opts?: { model?: string }) =>
        makeMockProvider({
          model: opts?.model ?? "gemini-3.5-flash-lite",
          onGenerateStructured: async ({ parse }) =>
            parse({
              title: `Winter 2026 plan ${"guide ".repeat(40)}`, // > 160 chars
              body: `Great progress this term! ${"Keep working through your eligible courses. ".repeat(65)}`, // > 2000 chars
              actionUrl: "/schedule",
              steps: [
                {
                  summary: "Start with CSEN401",
                  detail: "You are eligible for CSEN401 this Winter.",
                  factBasis: "CSEN401 prerequisites are satisfied.",
                  actionUrl: "/schedule",
                  recommendedCourses: ["CSEN401"],
                },
                {
                  summary: "Add CSEN402 within your hour limit",
                  detail: "CSEN402 fits inside your 15-credit-hour allowance.",
                  factBasis: "Probation credit-hour allowance is 15.",
                  actionUrl: "/scheduling-preferences",
                  recommendedCourses: ["CSEN402"],
                },
                {
                  summary: "Complete English/RPW",
                  detail: "Complete RPW to become eligible for the bachelor project.",
                  factBasis: "English/RPW requirement incomplete.",
                  actionUrl: "/my-graduation-plan",
                  recommendedCourses: [],
                },
                {
                  summary: "Extra fourth step",
                  detail: "Should be trimmed to max 3 steps.",
                  factBasis: "Extra step.",
                  actionUrl: "/profile",
                  recommendedCourses: [],
                },
              ],
            }),
        }),
      );

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(),
        },
        createProvider: createProviderSpy,
        cacheStore: makeInMemoryCacheStore(),
      });

      const output = await service.generateTermRecommendationForStudent({
        studentUserId: "student-user-99",
        academicTermId: "650000000000000000000003",
        termName: "Winter 2026",
        academicYear: "2026/2027",
        termSeason: "winter",
        anonymizedRecord: makeSampleAnonymizedRecord(),
        latestRecordAt: new Date("2026-09-25T08:00:00.000Z"),
        sourceFingerprint: "fp-term-1",
      });

      expect(createProviderSpy).toHaveBeenCalledWith({ model: "gemini-3.5-flash-lite-custom" });
      expect(output.model).toBe("gemini-3.5-flash-lite-custom");
      expect(output.steps.length).toBe(3);
      expect(output.title.length).toBeLessThanOrEqual(160);
      expect(output.body.length).toBeLessThanOrEqual(2000);
      expect(output.actionUrl).toBe("/schedule");
    });

    it("blocks risk scores, failure predictions, peer comparisons, and staff-only text with safe fallback", () => {
      const record = makeSampleAnonymizedRecord();
      const sanitized = sanitizeTermRecommendationContent(
        {
          title: "High-risk alert: risk score 88/100",
          body: "Advisor note: student is likely to fail compared to other students and peers. Escalate to coordinator.",
          actionUrl: "/my-graduation-plan",
          steps: [
            {
              summary: "High-risk score 88/100",
              detail: "You are predicted to fail CSEN401 with 75% probability of failing.",
              factBasis: "Risk index is critical.",
              actionUrl: "/schedule",
            },
            {
              summary: "Behind cohort average",
              detail: "Your GPA is in the bottom 15% compared to other students and your peers.",
              factBasis: "Class average comparison.",
              actionUrl: "/transcript",
            },
            {
              summary: "Internal advisor note",
              detail: "Flag for coordinator review and escalate to coordinator immediately.",
              factBasis: "Staff assessment.",
              actionUrl: "/profile",
            },
          ],
        },
        {
          termName: "Winter 2026",
          academicYear: "2026/2027",
          termSeason: "winter",
          anonymizedRecord: record,
        },
      );

      const combined = [
        sanitized.title,
        sanitized.body,
        ...sanitized.steps.flatMap((s) => [s.summary, s.detail, s.factBasis]),
      ].join(" ");

      expect(sanitized.steps.length).toBeGreaterThanOrEqual(1);
      expect(sanitized.steps.length).toBeLessThanOrEqual(3);
      expect(combined).not.toMatch(/risk\s*score|high-risk|88\/100/i);
      expect(combined).not.toMatch(/predicted to fail|probability of failing|likely to fail/i);
      expect(combined).not.toMatch(/other students|peers|cohort average|bottom 15%/i);
      expect(combined).not.toMatch(/advisor note|escalate to coordinator|staff assessment/i);
      // Fallback still references valid rule-grounded advice
      expect(combined).toContain("CSEN401");
      expect(combined).toContain("15");
    });

    it("never gives normal students advising-only actionUrls and rejects ineligible/over-limit courses", () => {
      const normalStudentRecord = makeSampleAnonymizedRecord({
        studentType: "normal-student",
        academicStanding: "probation",
        rulesContext: makeSampleRulesContext({
          creditHourAllowance: {
            standardHours: 20,
            allowedHours: 12,
            reductionPercent: 25,
          },
        }),
      });

      const sanitized = sanitizeTermRecommendationContent(
        {
          title: "Winter 2026 next steps",
          body: "Plan your graduation courses and check your academic history.",
          actionUrl: "/my-graduation-plan",
          steps: [
            {
              summary: "Take CSEN501 this Winter",
              detail: "You are eligible for CSEN501 this Winter.",
              factBasis: "Remaining course.",
              actionUrl: "/academic-history",
              recommendedCourses: ["CSEN501"], // ineligible
            },
            {
              summary: "Review your Winter 2026 credit limit",
              detail: "Probation limits you to 12 credit hours this Winter.",
              factBasis: "Allowed hours: 12.",
              actionUrl: "/scheduling-preferences", // advising-only link!
              recommendedCourses: [],
            },
          ],
        },
        {
          termName: "Winter 2026",
          academicYear: "2026/2027",
          termSeason: "winter",
          anonymizedRecord: normalStudentRecord,
        },
      );

      const advisingOnlyUrls = [
        "/my-graduation-plan",
        "/academic-history",
        "/transcript",
        "/scheduling-preferences",
      ];

      expect(advisingOnlyUrls).not.toContain(sanitized.actionUrl);
      for (const step of sanitized.steps) {
        expect(advisingOnlyUrls).not.toContain(step.actionUrl);
        expect(step.detail).not.toContain("CSEN501");
      }
      expect(sanitized.body).not.toContain("CSEN501");
    });

    it("blocks prose-only ineligible course recommendations in per-student steps, assessment, and term title/body, and excludes null-credit courses under hour caps", () => {
      const record = makeSampleAnonymizedRecord({
        rulesContext: makeSampleRulesContext({
          creditHourAllowance: {
            standardHours: 20,
            allowedHours: 12,
            reductionPercent: 25,
          },
          eligibleCourses: [
            {
              code: "CSEN 401",
              name: "Computer Programming Lab",
              creditHours: 6,
              offeringSeasons: ["winter"],
              isMandatory: true,
            },
            {
              code: "UNMEASURED 101",
              name: "Unmeasured Seminar",
              creditHours: null,
              offeringSeasons: ["winter"],
              isMandatory: false,
            },
          ],
        }),
        remainingRequiredCourses: [
          {
            code: "CSEN 401",
            name: "Computer Programming Lab",
            creditHours: 6,
            offeringSeasons: ["winter"],
            prerequisites: [],
            prerequisitesMet: true,
            isMandatory: true,
          },
          {
            code: "CSEN 501",
            name: "Databases",
            creditHours: 6,
            offeringSeasons: ["spring"],
            prerequisites: ["CSEN 401"],
            prerequisitesMet: false,
            isMandatory: false,
          },
        ],
      });

      const staffSanitized = sanitizeStudentRecommendationsByRules(
        {
          assessment: "Student should register for CSEN501 next term.",
          nextSteps: [
            {
              title: "Take CSEN  501 in Winter",
              detail: "Plan to enroll in CSEN501 right away.",
              citedFact: "CSEN 501 is remaining.",
              category: "advising-focus",
              recommendedCourses: [],
            },
            {
              title: "Take CSEN 401 and UNMEASURED 101",
              detail: "Register for CSEN 401 and UNMEASURED 101.",
              citedFact: "CSEN 401 is mandatory.",
              category: "course-plan",
              recommendedCourses: ["CSEN 401", "UNMEASURED 101"],
            },
          ],
        },
        record.rulesContext,
        record.remainingRequiredCourses,
      );

      expect(staffSanitized.assessment).not.toMatch(/CSEN\s*501/i);
      const recommended = staffSanitized.nextSteps.flatMap((s) => s.recommendedCourses);
      expect(recommended).toEqual(["CSEN 401"]);
      expect(recommended).not.toContain("UNMEASURED 101");
      for (const step of staffSanitized.nextSteps) {
        expect(`${step.title} ${step.detail}`).not.toMatch(/CSEN\s*501/i);
      }

      const termSanitized = sanitizeTermRecommendationContent(
        {
          title: "Register for CSEN 501 this Winter",
          body: "You are eligible for CSEN501 this term.",
          actionUrl: "/schedule",
          steps: [
            {
              summary: "Focus on CSEN 401",
              detail: "You are eligible for CSEN 401 this Winter.",
              factBasis: "CSEN 401 prerequisites are satisfied.",
              actionUrl: "/schedule",
              recommendedCourses: ["CSEN 401"],
            },
          ],
        },
        {
          termName: "Winter 2026",
          academicYear: "2026/2027",
          termSeason: "winter",
          anonymizedRecord: record,
        },
      );

      expect(termSanitized.title).not.toMatch(/CSEN\s*501/i);
      expect(termSanitized.body).not.toMatch(/CSEN\s*501/i);
    });
  });

  describe("AI provider failure propagation and cache preservation", () => {
    it("propagates AiProviderError and AiNotConfiguredError without corrupting existing cache", async () => {
      const advisorA = makeAccount({ id: "advisor-a", role: "advisor" });
      const cacheStore = makeInMemoryCacheStore();
      let currentFingerprint = "fp-1";
      let shouldFailWith: "none" | "provider" | "unconfigured" = "none";

      const createProvider = () =>
        makeMockProvider({
          configured: shouldFailWith !== "unconfigured",
          onGenerateStructured: async ({ parse }) => {
            if (shouldFailWith === "provider") {
              throw new AiProviderError("Upstream Gemini 502 error", 502);
            }
            return parse({
              summary: "Initial valid analysis.",
              conclusions: [
                {
                  text: "Average GPA is 3.15.",
                  citedMetric: "averageGpa: 3.15",
                  isHypothesis: false,
                },
              ],
              recommendedActions: [],
            });
          },
        });

      const service = createInsightsAiService({
        trends: {
          getTrends: vi.fn(async () => makeSampleTrends()),
          getSummaryDetail: vi.fn(),
          buildStudentDossier: vi.fn(),
        },
        createProvider,
        resolveScope: (caller, filters) =>
          resolveInsightsScope(caller, filters, {
            findRoleScopeStudents: async () => [
              {
                userId: "student-1",
                studentType: "advising-student",
                major: "CSEN",
                currentSemester: 6,
              },
            ],
          }),
        computeStaleness: async () => ({
          latestRecordAt: new Date("2026-06-01T10:00:00.000Z"),
          sourceFingerprint: currentFingerprint,
        }),
        cacheStore,
        now: () => new Date("2026-06-02T12:00:00.000Z"),
      });

      // Seed initial cache
      await service.regenerateGroupAnalysis(advisorA);
      expect(cacheStore.upsertCalls).toBe(1);

      // Underlying record changes -> existing cache becomes stale
      currentFingerprint = "fp-2";
      shouldFailWith = "provider";

      await expect(service.regenerateGroupAnalysis(advisorA)).rejects.toThrow(AiProviderError);
      expect(cacheStore.upsertCalls).toBe(1); // Cache was NOT overwritten or cleared

      shouldFailWith = "unconfigured";
      await expect(service.regenerateGroupAnalysis(advisorA)).rejects.toThrow(AiNotConfiguredError);
      expect(cacheStore.upsertCalls).toBe(1);

      // Reading cached analysis still shows the previous entry truthfully marked as stale
      const cachedAfterFailure = await service.getCachedGroupAnalysis(advisorA);
      expect(cachedAfterFailure.analysis?.summary).toBe("Initial valid analysis.");
      expect(cachedAfterFailure.analysis?.isStale).toBe(true);
    });
  });

  describe("pure prompt payload builders", () => {
    it("buildGroupAnalysisPromptPayload excludes raw term IDs and individual student data", () => {
      const payload = buildGroupAnalysisPromptPayload(makeSampleTrends());
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain("650000000000000000000001");
      expect(serialized).toContain("Winter 2025");
      expect(serialized).toContain("CSEN401");
    });

    it("buildStudentAnalysisPromptPayload and buildTermRecommendationPromptPayload whitelist anonymized fields", () => {
      const record = makeSampleAnonymizedRecord();
      const studentPayload = buildStudentAnalysisPromptPayload(record);
      expect(studentPayload.rulesContext.eligibleCourses.map((c) => c.code)).toContain("CSEN401");
      expect(JSON.stringify(studentPayload)).not.toContain("650000000000000000000003");

      const termPayload = buildTermRecommendationPromptPayload({
        termName: "Winter 2026",
        academicYear: "2026/2027",
        termSeason: "winter",
        anonymizedRecord: { ...record, studentType: "normal-student" },
      });
      expect(termPayload.allowedActionUrls).not.toContain("/my-graduation-plan");
      expect(termPayload.allowedActionUrls).toContain("/schedule");
    });
  });
});
