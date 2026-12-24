import type { CurrentAccount } from "../accounts/service.js";
import {
  AiNotConfiguredError,
  AiSecurityError,
  createDefaultAiProvider,
  type AiProvider,
} from "../../infrastructure/ai/index.js";
import {
  ADVISORY_NOTICE,
  groupAiAnalysisPayloadSchema,
  studentAiRecommendationPayloadSchema,
  type CachedGroupAnalysisResponse,
  type CachedGroupAnalysisView,
  type CachedStudentRecommendationView,
  type GroupAiAnalysisPayload,
  type InsightsFilterQuery,
  type InsightsStaffRole,
  type InsightsTrendsResponse,
  type MyTermRecommendationsResponse,
  type NormalizedInsightsFilters,
  type StudentAiRecommendationPayload,
  type StudentInsightsResponse,
  type StudentRulesContext,
  type StudentRulesEligibleCourse,
  type TermRecommendationItem,
  type TermRecommendationStep,
} from "./contract.js";
import {
  InsightAnalysisCache,
  TermStudentRecommendation,
  computeRecordsStalenessSnapshot,
  evaluateCacheStaleness,
  type StalenessSnapshot,
} from "./model.js";
import {
  InsightsAccessError,
  assertStaffCanAccessStudent,
  canRegenerateInsights,
  isInsightsStudentRole,
  resolveInsightsScope,
} from "./scope.js";
import type {
  AnonymizedStudentAcademicRecord,
  InsightsAiService,
  InsightsTrendsService,
} from "./types.js";
import { z } from "zod";

const DEFAULT_FAST_MODEL = "gemini-3.5-flash-lite";
const NOTIFICATION_TITLE_MAX_LENGTH = 160;
const NOTIFICATION_BODY_MAX_LENGTH = 2000;

const NORMAL_STUDENT_ACTION_URLS = ["/schedule", "/profile", "/timetable"] as const;
const ADVISING_STUDENT_ACTION_URLS = [
  "/schedule",
  "/my-graduation-plan",
  "/academic-history",
  "/transcript",
  "/scheduling-preferences",
  "/profile",
  "/timetable",
] as const;

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const STUDENT_ID_PATTERN = /\b\d{2}-\d{4,5}\b/;

const HYPOTHESIS_CUE_PATTERN =
  /\b(may|might|could|possibly|potentially|suggests?|hypothesis|likely\s+due|possible\s+(?:cause|factor|reason))\b/i;

const FORBIDDEN_STUDENT_CONTENT_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  // Risk scores & risk classifications
  {
    label: "risk-score",
    pattern:
      /\brisk\s*(?:score|index|rating|level|tier|band|category|classification|meter|percentage)\b/i,
  },
  {
    label: "risk-level",
    pattern:
      /\b(?:high|medium|moderate|low|elevated|critical|severe)[\s-]*risk(?:\s+student|\s+score|\s+level|\s+category)?\b/i,
  },
  {
    label: "at-risk-label",
    pattern: /\bat[\s-]*risk(?:\s+score|\s+flag|\s+status|\s+student|\s+category)?\b/i,
  },
  { label: "numeric-risk", pattern: /\brisk\s*[:=]\s*\d+/i },
  { label: "score-out-of-100", pattern: /\b\d+\s*\/\s*100\s*(?:risk|score)\b/i },

  // Failure & dropout predictions
  {
    label: "failure-prediction",
    pattern:
      /\b(?:likely|predicted|expected|projected|forecasted|bound|going|destined)\s+to\s+(?:fail|drop\s*out|withdraw|be\s+dismissed|enter\s+probation|fall\s+onto\s+probation)\b/i,
  },
  {
    label: "will-fail",
    pattern: /\b(?:will|may|might)\s+(?:likely\s+|probably\s+)?fail\b/i,
  },
  {
    label: "failure-probability",
    pattern:
      /\b(?:probability|chance|likelihood|odds|prediction|forecast)\s+of\s+(?:failing|failure|probation|dropping\s*out|dismissal)\b/i,
  },
  {
    label: "failure-forecast",
    pattern: /\bfailure\s+(?:prediction|probability|likelihood|forecast|risk)\b/i,
  },
  {
    label: "predict-fail",
    pattern: /\bpredict(?:ed|ing|s|ion)?\b[^.?!]*\b(?:fail|probation|drop\s*out|dismiss)\b/i,
  },

  // Peer / cohort comparisons
  {
    label: "peer-comparison",
    pattern:
      /\b(?:compared|comparing|relative)\s+(?:to|with)\s+(?:other\s+students|your\s+peers|peers|classmates|the\s+cohort|the\s+class|the\s+average)\b/i,
  },
  { label: "percentile", pattern: /\b(?:percentile|quartile|decile)\b/i },
  {
    label: "cohort-average",
    pattern:
      /\b(?:cohort|class|peer|group|department|university)\s+(?:average|mean|median|benchmark|norm)\b/i,
  },
  {
    label: "peer-ranking",
    pattern:
      /\b(?:behind|ahead\s+of|below|above|worse\s+than|better\s+than|lower\s+than|higher\s+than)\s+(?:most\s+|other\s+|your\s+)?(?:peers|classmates|other\s+students|the\s+cohort|the\s+class|average\s+student)\b/i,
  },
  { label: "other-students", pattern: /\bother\s+students\b/i },
  { label: "peers-mention", pattern: /\b(?:your\s+)?peers\b/i },
  { label: "rank-percent", pattern: /\b(?:top|bottom)\s+\d+%\b/i },

  // Staff-only assessment text
  {
    label: "staff-note",
    pattern:
      /\b(?:advisor|adviser|coordinator|admin|administrator|staff)[\s-]*(?:note|notes|only|assessment|memo|remark|remarks|internal|flag|review\s+note|comment|escalation)\b/i,
  },
  {
    label: "internal-only",
    pattern:
      /\b(?:internal\s+note|internal\s+only|staff[\s-]*only|for\s+staff\s+only|for\s+advisor\s+use|confidential\s+staff)\b/i,
  },
  {
    label: "staff-escalation",
    pattern:
      /\b(?:escalate|escalating|escalation)\s+to\s+(?:the\s+)?(?:coordinator|advisor|administrator|dean|committee|staff)\b/i,
  },
  {
    label: "staff-flag",
    pattern: /\bflag(?:ged)?\s+for\s+(?:advisor|coordinator|staff|intervention|review)\b/i,
  },
  { label: "staff-intervention", pattern: /\brequires?\s+staff\s+intervention\b/i },
];

export type CachedInsightRecord = {
  kind: "group" | "student";
  scopeKey: string;
  ownerRole: InsightsStaffRole;
  ownerUserId: string | null;
  studentUserId: string | null;
  filters: NormalizedInsightsFilters;
  model: string;
  generatedAt: Date;
  latestRecordAt: Date | null;
  sourceFingerprint: string;
  payload: unknown;
};

export type StoredTermRecommendationRecord = {
  id: string;
  studentUserId: string;
  academicTermId: string;
  termName: string;
  academicYear: string;
  termSeason: "winter" | "spring" | "summer";
  model: string;
  generatedAt: Date;
  latestRecordAt: Date | null;
  sourceFingerprint: string;
  title: string;
  body: string;
  steps: TermRecommendationStep[];
  actionUrl: string;
  notifiedAt: Date | null;
};

export type InsightsCacheStore = {
  findAnalysisCache(
    kind: "group" | "student",
    scopeKey: string,
  ): Promise<CachedInsightRecord | null>;
  upsertAnalysisCache(record: CachedInsightRecord): Promise<CachedInsightRecord>;
  listTermRecommendationsForStudent(
    studentUserId: string,
  ): Promise<StoredTermRecommendationRecord[]>;
};

export type InsightsAiServiceDeps = {
  trends: InsightsTrendsService;
  createProvider?: (options?: { model?: string }) => AiProvider;
  resolveScope?: typeof resolveInsightsScope;
  assertStudentAccess?: typeof assertStaffCanAccessStudent;
  computeStaleness?: typeof computeRecordsStalenessSnapshot;
  cacheStore?: InsightsCacheStore;
  now?: () => Date;
};

export type GroupAnalysisPromptPayload = {
  scope: {
    role: InsightsStaffRole;
    scopeType: string;
    label: string;
    studentCount: number;
    totalScopeStudentCount: number;
    filters: {
      major: string | null;
      semester: number | null;
      studentType: string | null;
      termName: string | null;
    };
    termCount: number;
    termsCovered: Array<{
      name: string;
      academicYear: string;
      season: "winter" | "spring" | "summer";
    }>;
  };
  gpaScaleNote: string;
  gpaTrend: Array<{
    termName: string;
    academicYear: string;
    season: "winter" | "spring" | "summer";
    averageGpa: number | null;
    studentCount: number;
    probationCount: number;
    goodStandingCount: number;
  }>;
  standingTransitions: Array<{
    termName: string;
    academicYear: string;
    season: "winter" | "spring" | "summer";
    probationCount: number;
    goodStandingCount: number;
    movedOntoProbation: number;
    movedOffProbation: number;
    stayedOnProbation: number;
  }>;
  courseRates: Array<{
    termName: string;
    courseCode: string;
    courseName: string;
    totalAttempts: number;
    passedCount: number;
    failedCount: number;
    makeupCount: number;
    makeupPassCount: number;
    passRate: number | null;
    failRate: number | null;
    makeupRate: number | null;
  }>;
  progress: InsightsTrendsResponse["progress"];
  bachelorEligibility: InsightsTrendsResponse["bachelorEligibility"];
  advising: InsightsTrendsResponse["advising"];
  flaggedSummaries: Array<{
    id: string;
    category: string;
    title: string;
    description: string;
    count: number;
    severity: string;
  }>;
};

export type StudentAnalysisPromptPayload = {
  gpaScaleNote: string;
  studentType: "normal-student" | "advising-student";
  major: string | null;
  currentSemester: number | null;
  academicStanding: "good-academic-standing" | "probation" | null;
  cumulativeGpa: number | null;
  advisingReasons: string[];
  completedCreditHours: number;
  expectedCreditHours: number | null;
  termResults: AnonymizedStudentAcademicRecord["termResults"];
  remainingRequiredCourses: AnonymizedStudentAcademicRecord["remainingRequiredCourses"];
  rulesContext: {
    targetTerm: {
      name: string;
      season: "winter" | "spring" | "summer";
      academicYear: string;
    } | null;
    creditHourAllowance: StudentRulesContext["creditHourAllowance"];
    eligibleCourses: StudentRulesEligibleCourse[];
    bachelorEligibility: StudentRulesContext["bachelorEligibility"];
    workflowStatus: string;
    blockingStep: string | null;
  };
};

export type TermRecommendationPromptPayload = {
  term: {
    name: string;
    academicYear: string;
    season: "winter" | "spring" | "summer";
  };
  allowedActionUrls: readonly string[];
  studentRecord: StudentAnalysisPromptPayload;
};

export type RawTermRecommendationOutput = {
  title: string;
  body: string;
  actionUrl?: string;
  steps: Array<{
    summary: string;
    detail: string;
    factBasis: string;
    actionUrl?: string;
    recommendedCourses?: string[];
  }>;
};

export type SanitizedTermRecommendation = {
  title: string;
  body: string;
  actionUrl: string;
  steps: TermRecommendationStep[];
};

const rawTermRecommendationStepSchema = z.object({
  summary: z.string(),
  detail: z.string(),
  factBasis: z.string(),
  actionUrl: z.string().optional().default("/schedule"),
  recommendedCourses: z.array(z.string()).optional().default([]),
});

const rawTermRecommendationPayloadSchema = z.object({
  title: z.string(),
  body: z.string(),
  actionUrl: z.string().optional().default("/schedule"),
  steps: z.array(rawTermRecommendationStepSchema),
});

const GROUP_ANALYSIS_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "conclusions", "recommendedActions"],
  properties: {
    summary: { type: "string" },
    conclusions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "citedMetric", "isHypothesis"],
        properties: {
          text: { type: "string" },
          citedMetric: { type: "string" },
          isHypothesis: { type: "boolean" },
        },
      },
    },
    recommendedActions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "citedMetric", "priority"],
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          citedMetric: { type: "string" },
          priority: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
  },
};

const STUDENT_RECOMMENDATION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["assessment", "nextSteps"],
  properties: {
    assessment: { type: "string" },
    nextSteps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "citedFact", "category", "recommendedCourses"],
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          citedFact: { type: "string" },
          category: {
            type: "string",
            enum: ["course-plan", "advising-focus", "eligibility", "follow-up"],
          },
          recommendedCourses: {
            type: "array",
            items: { type: "string" },
          },
        },
      },
    },
  },
};

const TERM_RECOMMENDATION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["title", "body", "actionUrl", "steps"],
  properties: {
    title: { type: "string" },
    body: { type: "string" },
    actionUrl: { type: "string" },
    steps: {
      type: "array",
      minItems: 1,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["summary", "detail", "factBasis", "actionUrl", "recommendedCourses"],
        properties: {
          summary: { type: "string" },
          detail: { type: "string" },
          factBasis: { type: "string" },
          actionUrl: { type: "string" },
          recommendedCourses: {
            type: "array",
            items: { type: "string" },
          },
        },
      },
    },
  },
};

const GROUP_ANALYSIS_SYSTEM_PROMPT = [
  "You are an academic insights analyst for Chronos at the university.",
  "IMPORTANT GPA SCALE: Lower GPA is BETTER (0.70 is the top grade; 3.70 or above is academic probation).",
  "You are given strictly aggregated metrics for a staff member's authorized scope. Never infer or invent individual student details.",
  "Every conclusion and every recommended action MUST cite the exact aggregate metric from the input data in `citedMetric`.",
  "Any possible cause, explanation, or hypothesis beyond the direct numbers MUST set `isHypothesis: true` and be phrased explicitly as a suggestion (e.g. 'This may suggest...' or 'A possible factor is...'), never stated as a proven fact.",
  "If a metric is null or has zero evaluated students, treat it as missing/empty data rather than zero performance.",
  "All guidance is advisory only and does not modify records, standings, schedules, or workflows.",
].join("\n");

const STUDENT_RECOMMENDATION_SYSTEM_PROMPT = [
  "You are an academic advising assistant for Chronos staff at the university.",
  "IMPORTANT GPA SCALE: Lower GPA is BETTER (0.70 is the top grade; 3.70 or above is academic probation).",
  "You are given one anonymized student's academic record and pre-computed rule constraints.",
  "RULES-FIRST CONSTRAINT (STRICT):",
  "- You may ONLY recommend course codes that appear in `rulesContext.eligibleCourses`.",
  "- Never propose any course outside `rulesContext.eligibleCourses`, never violate prerequisites or offering seasons, and never exceed `rulesContext.creditHourAllowance.allowedHours`.",
  "- Prioritize `isMandatory: true` courses before optional courses when credit hours are limited.",
  "- Every item in `nextSteps` MUST include a concrete, specific `citedFact` grounded in the provided record.",
  "- Refer to the student generically ('the student'). Never invent a name, ID, or email.",
  "- Write for university staff in plain English. Never mention input field names such as `rulesContext`, `eligibleCourses` or `bachelorEligibility`.",
  "- Output is advisory only and never changes records, statuses, schedules, or workflows.",
].join("\n");

const TERM_RECOMMENDATION_SYSTEM_PROMPT = [
  "You write short, encouraging, factual per-semester academic recommendations for a student at the start of a new academic term.",
  "IMPORTANT GPA SCALE: Lower GPA is BETTER (0.70 is the top grade; 3.70 or above is academic probation).",
  "RULES-FIRST CONSTRAINT (STRICT):",
  "- Give 1 to 3 concrete, rule-grounded next steps focused on the term that just started.",
  "- ONLY suggest course codes listed in `studentRecord.rulesContext.eligibleCourses` and keep total recommended credit hours within `studentRecord.rulesContext.creditHourAllowance.allowedHours`.",
  "- Pick `actionUrl` strictly from the `allowedActionUrls` list provided in the input.",
  "- Keep `title` under 160 characters and `body` under 2000 characters.",
  "STRICT CONTENT SAFETY RULES (NEVER INCLUDE):",
  "- NEVER include risk scores, risk ratings, or 'high-risk' / 'at-risk' labels.",
  "- NEVER include failure predictions, dropout forecasts, or probabilities of failing.",
  "- NEVER compare the student with other students, peers, classmates, percentiles, or cohort/class averages.",
  "- NEVER include staff-only assessment language, internal advisor notes, or escalation instructions.",
  "- Use a supportive, clear, factual tone addressed directly to the student ('you').",
  "- Advisory only: do not claim that records or schedules have been changed.",
].join("\n");

export function resolveFastInsightsModel(): string {
  return process.env["GEMINI_FAST_MODEL"]?.trim() || DEFAULT_FAST_MODEL;
}

export function resolveStaffInsightsModel(): string | undefined {
  const configured =
    process.env["GEMINI_INSIGHTS_MODEL"]?.trim() ||
    process.env["GEMINI_MODEL"]?.trim() ||
    process.env["GEMINI_FAST_MODEL"]?.trim();
  return configured || undefined;
}

function normalizeCourseCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, " ");
}

function capitalize(word: string): string {
  return word.length > 0 ? `${word[0]!.toUpperCase()}${word.slice(1)}` : word;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

function truncateAtWordBoundary(text: string, maxLength: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  if (maxLength <= 1) return cleaned.slice(0, maxLength);

  const sliceLimit = maxLength - 1;
  const candidate = cleaned.slice(0, sliceLimit);
  const lastSpace = candidate.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(sliceLimit * 0.5) ? candidate.slice(0, lastSpace) : candidate;
  return `${cut.trimEnd()}…`;
}

export function containsForbiddenStudentContent(text: string): boolean {
  for (const { pattern } of FORBIDDEN_STUDENT_CONTENT_PATTERNS) {
    if (pattern.test(text)) return true;
  }
  return false;
}

/**
 * Runtime defense-in-depth check ensuring no student PII (name, student ID, or email)
 * is ever transmitted inside a prompt sent to the AI model.
 */
export function assertNoStudentPii(
  promptText: string,
  student?: {
    fullName?: string | null;
    studentId?: string | null;
    email?: string | null;
  },
): void {
  if (EMAIL_PATTERN.test(promptText)) {
    throw new AiSecurityError(
      "Refusing to send prompt containing an email address to the AI provider.",
      500,
      "AI_PII_GUARD",
    );
  }

  if (STUDENT_ID_PATTERN.test(promptText)) {
    throw new AiSecurityError(
      "Refusing to send prompt containing a student ID pattern to the AI provider.",
      500,
      "AI_PII_GUARD",
    );
  }

  const lowerPrompt = promptText.toLowerCase();

  const fullName = student?.fullName?.trim();
  if (fullName && fullName.length >= 3 && lowerPrompt.includes(fullName.toLowerCase())) {
    throw new AiSecurityError(
      "Refusing to send prompt containing a student's name to the AI provider.",
      500,
      "AI_PII_GUARD",
    );
  }

  const studentId = student?.studentId?.trim();
  if (studentId && studentId.length > 0 && lowerPrompt.includes(studentId.toLowerCase())) {
    throw new AiSecurityError(
      "Refusing to send prompt containing a student's ID to the AI provider.",
      500,
      "AI_PII_GUARD",
    );
  }

  const email = student?.email?.trim();
  if (email && email.length > 0 && lowerPrompt.includes(email.toLowerCase())) {
    throw new AiSecurityError(
      "Refusing to send prompt containing a student's email to the AI provider.",
      500,
      "AI_PII_GUARD",
    );
  }
}

/**
 * Builds a strictly aggregates-only payload for group AI analysis.
 * Never includes student names, student IDs, emails, user IDs, or individual student records.
 */
export function buildGroupAnalysisPromptPayload(
  trends: InsightsTrendsResponse,
): GroupAnalysisPromptPayload {
  const activeFilterTerm = trends.scope.filters.academicTermId
    ? (trends.scope.termsCovered.find((t) => t.id === trends.scope.filters.academicTermId)?.name ??
      trends.filterOptions.terms.find((t) => t.id === trends.scope.filters.academicTermId)?.name ??
      null)
    : null;

  return {
    scope: {
      role: trends.scope.role,
      scopeType: trends.scope.scopeType,
      label: trends.scope.label,
      studentCount: trends.scope.studentCount,
      totalScopeStudentCount: trends.scope.totalScopeStudentCount,
      filters: {
        major: trends.scope.filters.major,
        semester: trends.scope.filters.semester,
        studentType: trends.scope.filters.studentType,
        termName: activeFilterTerm,
      },
      termCount: trends.scope.termCount,
      termsCovered: trends.scope.termsCovered.map((term) => ({
        name: term.name,
        academicYear: term.academicYear,
        season: term.season,
      })),
    },
    gpaScaleNote:
      "GPA scale (German 0.7–5.0): lower is better (0.70 best, >= 3.70 academic probation).",
    gpaTrend: trends.gpaTrend.map((point) => ({
      termName: point.termName,
      academicYear: point.academicYear,
      season: point.season,
      averageGpa: point.averageGpa,
      studentCount: point.studentCount,
      probationCount: point.probationCount,
      goodStandingCount: point.goodStandingCount,
    })),
    standingTransitions: trends.standingTransitions.map((point) => ({
      termName: point.termName,
      academicYear: point.academicYear,
      season: point.season,
      probationCount: point.probationCount,
      goodStandingCount: point.goodStandingCount,
      movedOntoProbation: point.movedOntoProbation,
      movedOffProbation: point.movedOffProbation,
      stayedOnProbation: point.stayedOnProbation,
    })),
    courseRates: trends.courseRates.map((rate) => ({
      termName: rate.termName,
      courseCode: rate.courseCode,
      courseName: rate.courseName,
      totalAttempts: rate.totalAttempts,
      passedCount: rate.passedCount,
      failedCount: rate.failedCount,
      makeupCount: rate.makeupCount,
      makeupPassCount: rate.makeupPassCount,
      passRate: rate.passRate,
      failRate: rate.failRate,
      makeupRate: rate.makeupRate,
    })),
    progress: {
      evaluatedStudentCount: trends.progress.evaluatedStudentCount,
      missingDataCount: trends.progress.missingDataCount,
      onTrackCount: trends.progress.onTrackCount,
      behindCount: trends.progress.behindCount,
      averageCompletedHours: trends.progress.averageCompletedHours,
      averageExpectedHours: trends.progress.averageExpectedHours,
      buckets: trends.progress.buckets.map((bucket) => ({
        status: bucket.status,
        label: bucket.label,
        studentCount: bucket.studentCount,
      })),
    },
    bachelorEligibility: {
      evaluatedStudentCount: trends.bachelorEligibility.evaluatedStudentCount,
      eligibleCount: trends.bachelorEligibility.eligibleCount,
      ineligibleCount: trends.bachelorEligibility.ineligibleCount,
      notApplicableCount: trends.bachelorEligibility.notApplicableCount,
      missingSem1To6Count: trends.bachelorEligibility.missingSem1To6Count,
      missingEnglishRpwCount: trends.bachelorEligibility.missingEnglishRpwCount,
      failedLimitExceededCount: trends.bachelorEligibility.failedLimitExceededCount,
    },
    advising: {
      advisingStudentCount: trends.advising.advisingStudentCount,
      reasonBreakdown: trends.advising.reasonBreakdown.map((item) => ({
        reason: item.reason,
        count: item.count,
      })),
      workflowStatuses: trends.advising.workflowStatuses.map((item) => ({
        status: item.status,
        count: item.count,
        averageHoursInStatus: item.averageHoursInStatus,
      })),
      blockingSteps: trends.advising.blockingSteps.map((item) => ({
        blockingStep: item.blockingStep,
        count: item.count,
      })),
    },
    flaggedSummaries: trends.summaries.map((summary) => ({
      id: summary.id,
      category: summary.category,
      title: summary.title,
      description: summary.description,
      count: summary.count,
      severity: summary.severity,
    })),
  };
}

/**
 * Explicitly whitelists anonymized academic fields for per-student AI analysis.
 * Strips any unexpected identity or contact fields.
 */
export function buildStudentAnalysisPromptPayload(
  anonymizedRecord: AnonymizedStudentAcademicRecord,
): StudentAnalysisPromptPayload {
  return {
    gpaScaleNote:
      "GPA scale (German 0.7–5.0): lower is better (0.70 best, >= 3.70 academic probation).",
    studentType: anonymizedRecord.studentType,
    major: anonymizedRecord.major,
    currentSemester: anonymizedRecord.currentSemester,
    academicStanding: anonymizedRecord.academicStanding,
    cumulativeGpa: anonymizedRecord.cumulativeGpa,
    advisingReasons: [...anonymizedRecord.advisingReasons],
    completedCreditHours: anonymizedRecord.completedCreditHours,
    expectedCreditHours: anonymizedRecord.expectedCreditHours,
    termResults: anonymizedRecord.termResults.map((term) => ({
      termName: term.termName,
      academicYear: term.academicYear,
      season: term.season,
      termGpa: term.termGpa,
      courses: term.courses.map((course) => ({
        courseCode: course.courseCode,
        courseName: course.courseName,
        creditHours: course.creditHours,
        initialResult: course.initialResult,
        finalResult: course.finalResult,
        makeupCount: course.makeupCount,
      })),
    })),
    remainingRequiredCourses: anonymizedRecord.remainingRequiredCourses.map((course) => ({
      code: course.code,
      name: course.name,
      creditHours: course.creditHours,
      offeringSeasons: [...course.offeringSeasons],
      prerequisites: [...course.prerequisites],
      prerequisitesMet: course.prerequisitesMet,
      isMandatory: course.isMandatory,
    })),
    rulesContext: {
      targetTerm: anonymizedRecord.rulesContext.targetTerm
        ? {
            name: anonymizedRecord.rulesContext.targetTerm.name,
            season: anonymizedRecord.rulesContext.targetTerm.season,
            academicYear: anonymizedRecord.rulesContext.targetTerm.academicYear,
          }
        : null,
      creditHourAllowance: anonymizedRecord.rulesContext.creditHourAllowance
        ? {
            standardHours: anonymizedRecord.rulesContext.creditHourAllowance.standardHours,
            allowedHours: anonymizedRecord.rulesContext.creditHourAllowance.allowedHours,
            reductionPercent: anonymizedRecord.rulesContext.creditHourAllowance.reductionPercent,
          }
        : null,
      eligibleCourses: anonymizedRecord.rulesContext.eligibleCourses.map((course) => ({
        code: course.code,
        name: course.name,
        creditHours: course.creditHours,
        offeringSeasons: [...course.offeringSeasons],
        isMandatory: course.isMandatory,
      })),
      bachelorEligibility: anonymizedRecord.rulesContext.bachelorEligibility
        ? {
            eligible: anonymizedRecord.rulesContext.bachelorEligibility.eligible,
            missingCourses: [...anonymizedRecord.rulesContext.bachelorEligibility.missingCourses],
            failedCourses: [...anonymizedRecord.rulesContext.bachelorEligibility.failedCourses],
            englishComplete: anonymizedRecord.rulesContext.bachelorEligibility.englishComplete,
          }
        : null,
      workflowStatus: anonymizedRecord.rulesContext.workflowStatus,
      blockingStep: anonymizedRecord.rulesContext.blockingStep,
    },
  };
}

/**
 * Builds the anonymized prompt payload for a student's per-semester notification.
 */
export function buildTermRecommendationPromptPayload(input: {
  termName: string;
  academicYear: string;
  termSeason: "winter" | "spring" | "summer";
  anonymizedRecord: AnonymizedStudentAcademicRecord;
}): TermRecommendationPromptPayload {
  const allowedActionUrls =
    input.anonymizedRecord.studentType === "advising-student"
      ? ADVISING_STUDENT_ACTION_URLS
      : NORMAL_STUDENT_ACTION_URLS;

  return {
    term: {
      name: input.termName,
      academicYear: input.academicYear,
      season: input.termSeason,
    },
    allowedActionUrls,
    studentRecord: buildStudentAnalysisPromptPayload(input.anonymizedRecord),
  };
}

function selectCoursesWithinAllowance(
  proposedCodes: readonly string[],
  eligibleByCode: ReadonlyMap<string, StudentRulesEligibleCourse>,
  allowedHours: number | null,
): {
  selectedCodes: Set<string>;
  droppedIneligible: string[];
  droppedOverLimit: string[];
} {
  const seenEligible: Array<{ course: StudentRulesEligibleCourse; order: number }> = [];
  const seenKeys = new Set<string>();
  const droppedIneligible: string[] = [];

  for (let i = 0; i < proposedCodes.length; i += 1) {
    const raw = proposedCodes[i];
    if (!raw) continue;
    const normalized = normalizeCourseCode(raw);
    const eligible = eligibleByCode.get(normalized);
    if (!eligible) {
      droppedIneligible.push(normalized);
      continue;
    }
    if (seenKeys.has(eligible.code)) continue;
    seenKeys.add(eligible.code);
    seenEligible.push({ course: eligible, order: i });
  }

  // Prioritize mandatory courses first, then preserve order proposed by the AI.
  seenEligible.sort((a, b) => {
    if (a.course.isMandatory !== b.course.isMandatory) {
      return a.course.isMandatory ? -1 : 1;
    }
    return a.order - b.order;
  });

  const selectedCodes = new Set<string>();
  const droppedOverLimit: string[] = [];
  let cumulativeHours = 0;

  for (const { course } of seenEligible) {
    // Under a credit-hour cap, courses without measured creditHours cannot be verified within the cap.
    if (
      allowedHours !== null &&
      (typeof course.creditHours !== "number" || course.creditHours <= 0)
    ) {
      droppedOverLimit.push(course.code);
      continue;
    }
    const hours =
      typeof course.creditHours === "number" && course.creditHours > 0 ? course.creditHours : 0;
    if (allowedHours !== null && cumulativeHours + hours > allowedHours) {
      droppedOverLimit.push(course.code);
      continue;
    }
    selectedCodes.add(course.code);
    cumulativeHours += hours;
  }

  return { selectedCodes, droppedIneligible, droppedOverLimit };
}

function buildFlexibleCourseCodePattern(code: string): string {
  const normalized = normalizeCourseCode(code);
  const parts = normalized.split(" ").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return parts.join("\\s*");
}

function textMentionsCourseCode(text: string, code: string): boolean {
  return new RegExp(`\\b${buildFlexibleCourseCodePattern(code)}\\b`, "i").test(text);
}

function textRecommendsCourseCode(text: string, code: string): boolean {
  const pattern = buildFlexibleCourseCodePattern(code);
  if (!new RegExp(`\\b${pattern}\\b`, "i").test(text)) return false;
  return new RegExp(
    `\\b(?:eligible\\s+for|register(?:\\s+for)?|enroll(?:\\s+in)?|take|add|plan(?:\\s+for)?|schedule|prioritize|recommend(?:ed|ing)?)\\b[^.?!]{0,50}\\b${pattern}\\b`,
    "i",
  ).test(text);
}

function buildFallbackStudentFact(rulesContext: StudentRulesContext): string {
  const parts: string[] = [];
  if (rulesContext.targetTerm) {
    parts.push(`Target term: ${rulesContext.targetTerm.name}`);
  }
  if (rulesContext.creditHourAllowance) {
    parts.push(
      `Allowed credit hours: ${rulesContext.creditHourAllowance.allowedHours}/${rulesContext.creditHourAllowance.standardHours}`,
    );
  }
  parts.push(`Eligible courses: ${rulesContext.eligibleCourses.length}`);
  if (rulesContext.workflowStatus) {
    parts.push(`Workflow status: ${rulesContext.workflowStatus}`);
  }
  return parts.join("; ");
}

function pickDefaultEligibleCoursePlan(
  rulesContext: StudentRulesContext,
  maxCourses = 4,
): { courses: StudentRulesEligibleCourse[]; totalHours: number } {
  const allowedHours = rulesContext.creditHourAllowance?.allowedHours ?? null;
  const sorted = [...rulesContext.eligibleCourses].sort((a, b) => {
    if (a.isMandatory !== b.isMandatory) return a.isMandatory ? -1 : 1;
    return a.code.localeCompare(b.code);
  });

  const chosen: StudentRulesEligibleCourse[] = [];
  let totalHours = 0;

  for (const course of sorted) {
    if (chosen.length >= maxCourses) break;
    if (
      allowedHours !== null &&
      (typeof course.creditHours !== "number" || course.creditHours <= 0)
    ) {
      continue;
    }
    const hours =
      typeof course.creditHours === "number" && course.creditHours > 0 ? course.creditHours : 0;
    if (allowedHours !== null && totalHours + hours > allowedHours) continue;
    chosen.push(course);
    totalHours += hours;
  }

  return { courses: chosen, totalHours };
}

/**
 * Rules-first post-validator for per-student staff recommendations.
 * Ensures recommended courses strictly belong to `rulesContext.eligibleCourses`
 * and never exceed `rulesContext.creditHourAllowance.allowedHours` (prioritizing mandatory courses).
 */
export function sanitizeStudentRecommendationsByRules(
  payload: StudentAiRecommendationPayload,
  rulesContext: StudentRulesContext,
  remainingRequiredCourses?: AnonymizedStudentAcademicRecord["remainingRequiredCourses"],
): StudentAiRecommendationPayload {
  const eligibleByCode = new Map<string, StudentRulesEligibleCourse>();
  for (const course of rulesContext.eligibleCourses) {
    eligibleByCode.set(normalizeCourseCode(course.code), course);
  }

  const ineligibleRemainingCodes = new Set<string>();
  for (const course of remainingRequiredCourses ?? []) {
    const norm = normalizeCourseCode(course.code);
    if (!eligibleByCode.has(norm)) {
      ineligibleRemainingCodes.add(course.code);
    }
  }

  const allowedHours = rulesContext.creditHourAllowance?.allowedHours ?? null;

  // Gather all proposed courses across steps, prioritizing course-plan steps first so
  // ordering reflects the primary course plan.
  const orderedProposedCodes: string[] = [];
  for (const step of payload.nextSteps) {
    if (step.category === "course-plan") {
      orderedProposedCodes.push(...step.recommendedCourses);
    }
  }
  for (const step of payload.nextSteps) {
    if (step.category !== "course-plan") {
      orderedProposedCodes.push(...step.recommendedCourses);
    }
  }

  const { selectedCodes, droppedIneligible, droppedOverLimit } = selectCoursesWithinAllowance(
    orderedProposedCodes,
    eligibleByCode,
    allowedHours,
  );
  const allDropped = [...new Set([...droppedIneligible, ...droppedOverLimit])];

  // Assign each selected course to at most one step so total hours across all steps
  // never exceeds allowedHours even when summed without deduplication.
  const assignedCourses = new Set<string>();
  const fallbackFact = buildFallbackStudentFact(rulesContext);
  const sanitizedSteps: StudentAiRecommendationPayload["nextSteps"] = [];

  for (const step of payload.nextSteps) {
    const rawProposed = step.recommendedCourses;
    const stepKept: string[] = [];
    for (const rawCode of rawProposed) {
      const eligible = eligibleByCode.get(normalizeCourseCode(rawCode));
      if (!eligible) continue;
      if (!selectedCodes.has(eligible.code)) continue;
      if (assignedCourses.has(eligible.code)) continue;
      assignedCourses.add(eligible.code);
      stepKept.push(eligible.code);
    }

    const hadProposedCourses = rawProposed.length > 0;
    const title = step.title.trim();
    const detail = step.detail.trim();
    const citedFact = step.citedFact.trim() || fallbackFact;

    // If a course-plan step had proposed courses and ALL of them were invalid or over-limit, skip it.
    if (step.category === "course-plan" && hadProposedCourses && stepKept.length === 0) {
      continue;
    }

    let safeTitle = title || "Recommended academic step";
    let safeDetail = detail || citedFact;

    // Check EVERY step's prose (even when recommendedCourses is empty) against dropped courses
    // and against actively recommending any ineligible remaining course.
    const stepText = `${safeTitle} ${safeDetail}`;
    const mentionsDropped = allDropped.some((code) => textMentionsCourseCode(stepText, code));
    const recommendsIneligibleInProse = [...ineligibleRemainingCodes].some((code) =>
      textRecommendsCourseCode(stepText, code),
    );

    if (mentionsDropped || recommendsIneligibleInProse) {
      if (stepKept.length > 0) {
        const keptHours = stepKept.reduce((sum, code) => {
          const h = eligibleByCode.get(normalizeCourseCode(code))?.creditHours;
          return sum + (typeof h === "number" && h > 0 ? h : 0);
        }, 0);
        const termLabel = rulesContext.targetTerm?.name ?? "the upcoming term";
        const limitNote =
          allowedHours !== null ? ` within the ${allowedHours}-credit-hour allowance` : "";
        safeTitle = `Prioritize eligible courses (${stepKept.join(", ")})`;
        safeDetail = `Focus on eligible courses ${stepKept.join(", ")} (${keptHours} credit hours) for ${termLabel}${limitNote}.`;
      } else {
        continue;
      }
    }

    sanitizedSteps.push({
      title: safeTitle,
      detail: safeDetail,
      citedFact,
      category: step.category,
      recommendedCourses: stepKept,
    });
  }

  if (sanitizedSteps.length === 0) {
    const plan = pickDefaultEligibleCoursePlan(rulesContext, 3);
    const termLabel = rulesContext.targetTerm?.name ?? "the next term";
    if (plan.courses.length > 0) {
      const codes = plan.courses.map((c) => c.code);
      const limitNote =
        allowedHours !== null ? ` within the ${allowedHours}-credit-hour limit` : "";
      sanitizedSteps.push({
        title: `Plan eligible courses for ${termLabel}`,
        detail: `Prioritize eligible courses ${codes.join(", ")} (${plan.totalHours} credit hours)${limitNote}.`,
        citedFact: fallbackFact,
        category: "course-plan",
        recommendedCourses: codes,
      });
    } else {
      sanitizedSteps.push({
        title: "Review advising and eligibility status",
        detail: `No eligible courses are currently available for ${termLabel}; review prerequisites, offering seasons, and workflow status (${rulesContext.workflowStatus}).`,
        citedFact: fallbackFact,
        category: "advising-focus",
        recommendedCourses: [],
      });
    }
  }

  const rawAssessment = payload.assessment.trim();
  const assessmentViolatesRules =
    allDropped.some((code) => textMentionsCourseCode(rawAssessment, code)) ||
    [...ineligibleRemainingCodes].some((code) => textRecommendsCourseCode(rawAssessment, code));

  const assessment =
    rawAssessment && !assessmentViolatesRules
      ? rawAssessment
      : `Based on the academic rules for this record. ${fallbackFact}.`;

  return {
    assessment,
    nextSteps: sanitizedSteps,
  };
}

function sanitizeGroupAnalysisPayload(
  payload: GroupAiAnalysisPayload,
  trends: InsightsTrendsResponse,
): GroupAiAnalysisPayload {
  const defaultCitation = `${trends.scope.studentCount} students in scope across ${trends.scope.termCount} term(s)`;

  const conclusions = payload.conclusions
    .map((item) => {
      const text = item.text.trim();
      if (!text) return null;
      const citedMetric = item.citedMetric.trim() || defaultCitation;
      const isHypothesis = item.isHypothesis || HYPOTHESIS_CUE_PATTERN.test(text);
      return { text, citedMetric, isHypothesis };
    })
    .filter((item): item is GroupAiAnalysisPayload["conclusions"][number] => item !== null);

  const recommendedActions = payload.recommendedActions
    .map((item) => {
      const title = item.title.trim();
      const detail = item.detail.trim();
      if (!title || !detail) return null;
      const citedMetric = item.citedMetric.trim() || defaultCitation;
      return {
        title,
        detail,
        citedMetric,
        priority: item.priority,
      };
    })
    .filter((item): item is GroupAiAnalysisPayload["recommendedActions"][number] => item !== null);

  const summary =
    payload.summary.trim() ||
    `Aggregate academic insights across ${trends.scope.studentCount} students (${trends.scope.label}).`;

  return {
    summary,
    conclusions,
    recommendedActions,
  };
}

function resolveStudentActionUrl(
  candidate: string | undefined,
  studentType: "normal-student" | "advising-student",
  topicText: string,
): string {
  const trimmed = candidate?.trim() ?? "";
  const allowed: readonly string[] =
    studentType === "advising-student" ? ADVISING_STUDENT_ACTION_URLS : NORMAL_STUDENT_ACTION_URLS;

  if (trimmed && allowed.includes(trimmed)) {
    return trimmed;
  }

  const lower = topicText.toLowerCase();

  if (studentType === "advising-student") {
    if (
      trimmed === "/my-graduation-plan" ||
      /\b(graduation|bachelor|rpw|english|exit exam)\b/.test(lower)
    ) {
      return "/my-graduation-plan";
    }
    if (
      trimmed === "/scheduling-preferences" ||
      /\b(preference|days off|slot preference)\b/.test(lower)
    ) {
      return "/scheduling-preferences";
    }
    if (trimmed === "/transcript" || /\b(transcript|gpa)\b/.test(lower)) {
      return "/transcript";
    }
    if (
      trimmed === "/academic-history" ||
      /\b(remaining|prerequisite|academic history|completed hours|credit progress)\b/.test(lower)
    ) {
      return "/academic-history";
    }
    if (trimmed === "/profile" || /\b(probation|standing)\b/.test(lower)) {
      return "/profile";
    }
    return "/schedule";
  }

  // Normal students never receive advising-only URLs such as /my-graduation-plan,
  // /academic-history, /transcript, or /scheduling-preferences.
  if (trimmed === "/transcript" || /\b(probation|standing|gpa|profile)\b/.test(lower)) {
    return "/profile";
  }
  if (trimmed === "/timetable" || /\b(timetable|weekly)\b/.test(lower)) {
    return "/timetable";
  }
  return "/schedule";
}

function buildFallbackTermSteps(context: {
  termName: string;
  termSeason: "winter" | "spring" | "summer";
  anonymizedRecord: AnonymizedStudentAcademicRecord;
}): TermRecommendationStep[] {
  const { termName, termSeason, anonymizedRecord } = context;
  const { rulesContext, studentType } = anonymizedRecord;
  const steps: TermRecommendationStep[] = [];
  const seasonLabel = capitalize(termSeason);

  const plan = pickDefaultEligibleCoursePlan(rulesContext, 3);
  const allowance = rulesContext.creditHourAllowance;

  if (plan.courses.length > 0) {
    const codes = plan.courses.map((c) => c.code);
    const hoursNote =
      allowance !== null
        ? ` (${plan.totalHours} credit hours, within your ${allowance.allowedHours}-hour limit)`
        : plan.totalHours > 0
          ? ` (${plan.totalHours} credit hours)`
          : "";
    steps.push({
      summary: `Prioritize ${codes.join(", ")} for ${termName}`,
      detail: `You are eligible for ${codes.join(", ")} this ${seasonLabel}${hoursNote}, with prerequisites and offering rules already verified.`,
      factBasis: `Eligible courses for ${termName}: ${codes.join(", ")}.`,
      actionUrl: "/schedule",
    });
  }

  if (
    allowance &&
    (allowance.reductionPercent > 0 || anonymizedRecord.academicStanding === "probation")
  ) {
    steps.push({
      summary: `Plan within your ${allowance.allowedHours}-hour limit this term`,
      detail: `Academic probation limits you to ${allowance.allowedHours} credit hours this ${seasonLabel} (from ${allowance.standardHours} standard hours), so focusing on mandatory courses first sets you up for steady progress.`,
      factBasis: `Probation credit-hour allowance: ${allowance.allowedHours} of ${allowance.standardHours} standard hours.`,
      actionUrl: studentType === "advising-student" ? "/scheduling-preferences" : "/profile",
    });
  }

  const bachelor = rulesContext.bachelorEligibility;
  if (bachelor && !bachelor.eligible && steps.length < 3) {
    if (!bachelor.englishComplete) {
      steps.push({
        summary: "Complete English/RPW to unlock bachelor eligibility",
        detail:
          "Completing your remaining English/RPW requirement is an important step toward becoming eligible for the bachelor project.",
        factBasis: "Bachelor eligibility check shows English/RPW courses are incomplete.",
        actionUrl: studentType === "advising-student" ? "/my-graduation-plan" : "/schedule",
      });
    } else if (bachelor.missingCourses.length > 0) {
      const sample = bachelor.missingCourses.slice(0, 3).join(", ");
      steps.push({
        summary: "Stay focused on remaining semester 1–6 courses",
        detail: `Completing your remaining semester 1–6 courses (${sample}) keeps you on track for bachelor project eligibility.`,
        factBasis: `Remaining semester 1–6 courses for bachelor eligibility: ${sample}.`,
        actionUrl: studentType === "advising-student" ? "/academic-history" : "/schedule",
      });
    }
  }

  if (steps.length === 0) {
    const gpaNote =
      anonymizedRecord.cumulativeGpa !== null
        ? ` and a cumulative GPA of ${anonymizedRecord.cumulativeGpa.toFixed(2)}`
        : "";
    const progressNote =
      anonymizedRecord.expectedCreditHours !== null
        ? `${anonymizedRecord.completedCreditHours} of ${anonymizedRecord.expectedCreditHours} expected credit hours`
        : `${anonymizedRecord.completedCreditHours} completed credit hours`;

    steps.push({
      summary: `Review your ${termName} schedule before the advising deadline`,
      detail: `You have ${progressNote}${gpaNote}. Check your ${termName} schedule early to confirm your courses for this ${seasonLabel}.`,
      factBasis: `Record shows ${progressNote}${gpaNote}.`,
      actionUrl: "/schedule",
    });
  }

  return steps.slice(0, 3);
}

/**
 * Validates and sanitizes per-semester student notification content:
 * - Enforces course eligibility & credit-hour allowance rules.
 * - Blocks risk scores, failure predictions, peer comparisons, and staff-only text.
 * - Enforces student-type-valid local actionUrl values.
 * - Enforces notification title (<= 160) and body (<= 2000) character limits.
 */
export function sanitizeTermRecommendationContent(
  raw: RawTermRecommendationOutput,
  context: {
    termName: string;
    academicYear: string;
    termSeason: "winter" | "spring" | "summer";
    anonymizedRecord: AnonymizedStudentAcademicRecord;
  },
): SanitizedTermRecommendation {
  const { termName, anonymizedRecord } = context;
  const { rulesContext, studentType } = anonymizedRecord;

  const eligibleByCode = new Map<string, StudentRulesEligibleCourse>();
  for (const course of rulesContext.eligibleCourses) {
    eligibleByCode.set(normalizeCourseCode(course.code), course);
  }

  const ineligibleRemainingCodes = new Set<string>();
  for (const course of anonymizedRecord.remainingRequiredCourses) {
    const code = normalizeCourseCode(course.code);
    if (!eligibleByCode.has(code)) {
      ineligibleRemainingCodes.add(code);
    }
  }

  const allowedHours = rulesContext.creditHourAllowance?.allowedHours ?? null;

  // Validate all proposed course codes across steps against eligibleCourses + allowedHours.
  const allProposed = raw.steps.flatMap((step) => step.recommendedCourses ?? []);
  const { selectedCodes, droppedIneligible, droppedOverLimit } = selectCoursesWithinAllowance(
    allProposed,
    eligibleByCode,
    allowedHours,
  );
  const droppedCourses = new Set<string>([...droppedIneligible, ...droppedOverLimit]);

  const safeSteps: TermRecommendationStep[] = [];
  let hadRejectedStep = false;

  for (const step of raw.steps) {
    if (safeSteps.length >= 3) break;

    const summary = step.summary.trim();
    const detail = step.detail.trim();
    const factBasis = step.factBasis.trim();
    if (!summary || !detail) {
      hadRejectedStep = true;
      continue;
    }

    const combinedText = `${summary} ${detail} ${factBasis}`;
    if (containsForbiddenStudentContent(combinedText)) {
      hadRejectedStep = true;
      continue;
    }

    // Check structured recommendedCourses on this step.
    const stepProposed = step.recommendedCourses ?? [];
    const invalidStepCourse = stepProposed.some((rawCode) => {
      const normalized = normalizeCourseCode(rawCode);
      const eligible = eligibleByCode.get(normalized);
      return !eligible || !selectedCodes.has(eligible.code);
    });
    if (invalidStepCourse) {
      hadRejectedStep = true;
      continue;
    }

    // Check prose for any dropped course or an ineligible remaining course being recommended.
    const mentionsDroppedCourse = [...droppedCourses].some((code) =>
      textMentionsCourseCode(combinedText, code),
    );
    if (mentionsDroppedCourse) {
      hadRejectedStep = true;
      continue;
    }

    const recommendsIneligibleRemainingInProse = [...ineligibleRemainingCodes].some((code) =>
      textRecommendsCourseCode(`${summary} ${detail}`, code),
    );
    if (recommendsIneligibleRemainingInProse) {
      hadRejectedStep = true;
      continue;
    }

    const actionUrl = resolveStudentActionUrl(step.actionUrl, studentType, `${summary} ${detail}`);
    safeSteps.push({
      summary,
      detail,
      factBasis: factBasis || `Based on your ${termName} academic record and eligibility rules.`,
      actionUrl,
    });
  }

  const finalSteps = safeSteps.length > 0 ? safeSteps.slice(0, 3) : buildFallbackTermSteps(context);

  const rawTitle = raw.title.trim();
  const titleSafe =
    rawTitle.length > 0 &&
    !containsForbiddenStudentContent(rawTitle) &&
    ![...droppedCourses].some((code) => textMentionsCourseCode(rawTitle, code)) &&
    ![...ineligibleRemainingCodes].some((code) => textRecommendsCourseCode(rawTitle, code));
  const title = truncateAtWordBoundary(
    titleSafe ? rawTitle : `${termName} academic recommendations`,
    NOTIFICATION_TITLE_MAX_LENGTH,
  );

  const rawBody = raw.body.trim();
  const bodySafe =
    !hadRejectedStep &&
    safeSteps.length > 0 &&
    rawBody.length > 0 &&
    !containsForbiddenStudentContent(rawBody) &&
    ![...droppedCourses].some((code) => textMentionsCourseCode(rawBody, code)) &&
    ![...ineligibleRemainingCodes].some((code) => textRecommendsCourseCode(rawBody, code));

  const fallbackBody = `Here are your ${termName} next steps: ${finalSteps
    .map((step, index) => `${index + 1}) ${step.summary} — ${step.detail}`)
    .join(" ")}`;

  const body = truncateAtWordBoundary(
    bodySafe ? rawBody : fallbackBody,
    NOTIFICATION_BODY_MAX_LENGTH,
  );

  const primaryActionUrl = resolveStudentActionUrl(
    !hadRejectedStep && safeSteps.length > 0
      ? (raw.actionUrl ?? finalSteps[0]?.actionUrl)
      : finalSteps[0]?.actionUrl,
    studentType,
    `${finalSteps[0]?.summary ?? ""} ${finalSteps[0]?.detail ?? ""}`,
  );

  return {
    title,
    body,
    actionUrl: primaryActionUrl,
    steps: finalSteps,
  };
}

function createDefaultCacheStore(): InsightsCacheStore {
  return {
    async findAnalysisCache(kind, scopeKey) {
      const doc = await InsightAnalysisCache.findOne({ kind, scopeKey }).lean();
      if (!doc) return null;
      return {
        kind: doc.kind as "group" | "student",
        scopeKey: doc.scopeKey,
        ownerRole: doc.ownerRole as InsightsStaffRole,
        ownerUserId: doc.ownerUserId ?? null,
        studentUserId: doc.studentUserId ?? null,
        filters: {
          major: doc.filters?.major ?? null,
          semester: doc.filters?.semester ?? null,
          studentType:
            (doc.filters?.studentType as NormalizedInsightsFilters["studentType"]) ?? null,
          academicTermId: doc.filters?.academicTermId ?? null,
        },
        model: doc.model,
        generatedAt: toDate(doc.generatedAt),
        latestRecordAt: toNullableDate(doc.latestRecordAt),
        sourceFingerprint: doc.sourceFingerprint,
        payload: doc.payload,
      };
    },

    async upsertAnalysisCache(record) {
      const updated = await InsightAnalysisCache.findOneAndUpdate(
        { kind: record.kind, scopeKey: record.scopeKey },
        {
          $set: {
            kind: record.kind,
            scopeKey: record.scopeKey,
            ownerRole: record.ownerRole,
            ownerUserId: record.ownerUserId,
            studentUserId: record.studentUserId,
            filters: record.filters,
            model: record.model,
            generatedAt: record.generatedAt,
            latestRecordAt: record.latestRecordAt,
            sourceFingerprint: record.sourceFingerprint,
            payload: record.payload,
          },
        },
        { upsert: true, returnDocument: "after" },
      ).lean();

      if (!updated) return record;

      return {
        kind: updated.kind as "group" | "student",
        scopeKey: updated.scopeKey,
        ownerRole: updated.ownerRole as InsightsStaffRole,
        ownerUserId: updated.ownerUserId ?? null,
        studentUserId: updated.studentUserId ?? null,
        filters: {
          major: updated.filters?.major ?? null,
          semester: updated.filters?.semester ?? null,
          studentType:
            (updated.filters?.studentType as NormalizedInsightsFilters["studentType"]) ?? null,
          academicTermId: updated.filters?.academicTermId ?? null,
        },
        model: updated.model,
        generatedAt: toDate(updated.generatedAt),
        latestRecordAt: toNullableDate(updated.latestRecordAt),
        sourceFingerprint: updated.sourceFingerprint,
        payload: updated.payload,
      };
    },

    async listTermRecommendationsForStudent(studentUserId) {
      const docs = await TermStudentRecommendation.find({ studentUserId })
        .sort({ generatedAt: -1 })
        .lean();

      return docs.map((doc) => ({
        id: String(doc._id),
        studentUserId: doc.studentUserId,
        academicTermId: doc.academicTermId,
        termName: doc.termName,
        academicYear: doc.academicYear,
        termSeason: doc.termSeason as "winter" | "spring" | "summer",
        model: doc.model,
        generatedAt: toDate(doc.generatedAt),
        latestRecordAt: toNullableDate(doc.latestRecordAt),
        sourceFingerprint: doc.sourceFingerprint,
        title: doc.title,
        body: doc.body,
        steps: (doc.steps ?? []).map((step) => ({
          summary: step.summary,
          detail: step.detail,
          factBasis: step.factBasis,
          actionUrl: step.actionUrl,
        })),
        actionUrl: doc.actionUrl,
        notifiedAt: toNullableDate(doc.notifiedAt),
      }));
    },
  };
}

function mapTermRecordToView(
  record: StoredTermRecommendationRecord,
  currentStaleness: StalenessSnapshot,
): TermRecommendationItem {
  const staleness = evaluateCacheStaleness(
    {
      generatedAt: record.generatedAt,
      latestRecordAt: record.latestRecordAt,
      sourceFingerprint: record.sourceFingerprint,
    },
    currentStaleness,
  );

  return {
    id: record.id,
    academicTermId: record.academicTermId,
    termName: record.termName,
    academicYear: record.academicYear,
    termSeason: record.termSeason,
    title: record.title,
    body: record.body,
    steps: record.steps,
    actionUrl: record.actionUrl,
    model: record.model,
    generatedAt: record.generatedAt.toISOString(),
    latestRecordAt: record.latestRecordAt ? record.latestRecordAt.toISOString() : null,
    notifiedAt: record.notifiedAt ? record.notifiedAt.toISOString() : null,
    isStale: staleness.isStale,
    advisoryNotice: ADVISORY_NOTICE,
  };
}

function mapGroupCacheToView(
  cached: CachedInsightRecord | null,
  currentStaleness: StalenessSnapshot,
): CachedGroupAnalysisView | null {
  if (!cached) return null;
  const parsed = groupAiAnalysisPayloadSchema.safeParse(cached.payload);
  if (!parsed.success) return null;

  const staleness = evaluateCacheStaleness(
    {
      generatedAt: cached.generatedAt,
      latestRecordAt: cached.latestRecordAt,
      sourceFingerprint: cached.sourceFingerprint,
    },
    currentStaleness,
  );

  return {
    ...parsed.data,
    scopeKey: cached.scopeKey,
    model: cached.model,
    generatedAt: cached.generatedAt.toISOString(),
    latestRecordAt: cached.latestRecordAt ? cached.latestRecordAt.toISOString() : null,
    isStale: staleness.isStale,
    staleReason: staleness.staleReason,
    advisoryNotice: ADVISORY_NOTICE,
  };
}

function mapStudentCacheToView(
  cached: CachedInsightRecord | null,
  currentStaleness: StalenessSnapshot,
): CachedStudentRecommendationView | null {
  if (!cached) return null;
  const parsed = studentAiRecommendationPayloadSchema.safeParse(cached.payload);
  if (!parsed.success) return null;

  const staleness = evaluateCacheStaleness(
    {
      generatedAt: cached.generatedAt,
      latestRecordAt: cached.latestRecordAt,
      sourceFingerprint: cached.sourceFingerprint,
    },
    currentStaleness,
  );

  return {
    ...parsed.data,
    scopeKey: cached.scopeKey,
    model: cached.model,
    generatedAt: cached.generatedAt.toISOString(),
    latestRecordAt: cached.latestRecordAt ? cached.latestRecordAt.toISOString() : null,
    isStale: staleness.isStale,
    staleReason: staleness.staleReason,
    advisoryNotice: ADVISORY_NOTICE,
  };
}

export function createInsightsAiService(deps: InsightsAiServiceDeps): InsightsAiService {
  const createProvider = deps.createProvider ?? createDefaultAiProvider;
  const resolveScope = deps.resolveScope ?? resolveInsightsScope;
  const assertStudentAccess = deps.assertStudentAccess ?? assertStaffCanAccessStudent;
  const computeStaleness = deps.computeStaleness ?? computeRecordsStalenessSnapshot;
  const cacheStore = deps.cacheStore ?? createDefaultCacheStore();
  const now = deps.now ?? (() => new Date());

  return {
    async getCachedGroupAnalysis(
      caller: CurrentAccount,
      filters?: InsightsFilterQuery,
    ): Promise<CachedGroupAnalysisResponse> {
      const scope = await resolveScope(caller, filters);
      const [cached, currentStaleness] = await Promise.all([
        cacheStore.findAnalysisCache("group", scope.scopeKey),
        computeStaleness(scope.allowedStudentUserIds, scope.filters.academicTermId),
      ]);

      return {
        scope: {
          role: scope.callerRole,
          scopeType: scope.scopeType,
          label: scope.label,
          studentCount: scope.allowedStudentUserIds.length,
          filters: scope.filters,
        },
        canRegenerate: canRegenerateInsights(scope.callerRole),
        analysis: mapGroupCacheToView(cached, currentStaleness),
      };
    },

    async regenerateGroupAnalysis(
      caller: CurrentAccount,
      filters?: InsightsFilterQuery,
      signal?: AbortSignal,
    ): Promise<CachedGroupAnalysisResponse> {
      const scope = await resolveScope(caller, filters);
      if (!canRegenerateInsights(scope.callerRole)) {
        throw new InsightsAccessError(
          403,
          "You are not authorized to regenerate group academic insights.",
        );
      }

      const [trends, stalenessSnapshot] = await Promise.all([
        deps.trends.getTrends(caller, filters),
        computeStaleness(scope.allowedStudentUserIds, scope.filters.academicTermId),
      ]);

      const promptPayload = buildGroupAnalysisPromptPayload(trends);
      const promptText = [
        "Analyze the following strictly aggregated academic trend metrics for this staff scope.",
        "Return concise conclusions and prioritized recommended actions citing the exact metrics.",
        "",
        JSON.stringify(promptPayload, null, 2),
      ].join("\n");

      assertNoStudentPii(promptText);

      const staffModel = resolveStaffInsightsModel();
      const provider = createProvider(staffModel ? { model: staffModel } : undefined);
      if (!provider.isConfigured()) {
        throw new AiNotConfiguredError();
      }

      const rawPayload = await provider.generateStructured<GroupAiAnalysisPayload>({
        systemPrompt: GROUP_ANALYSIS_SYSTEM_PROMPT,
        prompt: promptText,
        schema: GROUP_ANALYSIS_JSON_SCHEMA,
        parse: (raw) => groupAiAnalysisPayloadSchema.parse(raw),
        temperature: 0.2,
        ...(signal ? { signal } : {}),
      });

      const sanitizedPayload = sanitizeGroupAnalysisPayload(rawPayload, trends);
      const generatedAt = now();

      const saved = await cacheStore.upsertAnalysisCache({
        kind: "group",
        scopeKey: scope.scopeKey,
        ownerRole: scope.callerRole,
        ownerUserId: scope.callerRole === "advisor" ? scope.callerId : null,
        studentUserId: null,
        filters: scope.filters,
        model: provider.model,
        generatedAt,
        latestRecordAt: stalenessSnapshot.latestRecordAt,
        sourceFingerprint: stalenessSnapshot.sourceFingerprint,
        payload: sanitizedPayload,
      });

      return {
        scope: {
          role: scope.callerRole,
          scopeType: scope.scopeType,
          label: scope.label,
          studentCount: scope.allowedStudentUserIds.length,
          filters: scope.filters,
        },
        canRegenerate: true,
        analysis: {
          ...sanitizedPayload,
          scopeKey: saved.scopeKey,
          model: saved.model,
          generatedAt: saved.generatedAt.toISOString(),
          latestRecordAt: saved.latestRecordAt ? saved.latestRecordAt.toISOString() : null,
          isStale: false,
          staleReason: null,
          advisoryNotice: ADVISORY_NOTICE,
        },
      };
    },

    async getStudentRecommendations(
      caller: CurrentAccount,
      studentIdentifier: string,
    ): Promise<StudentInsightsResponse> {
      const access = await assertStudentAccess(caller, studentIdentifier);
      const [dossier, currentStaleness, cached, termHistoryRows] = await Promise.all([
        deps.trends.buildStudentDossier(access.student.id),
        computeStaleness([access.student.id]),
        cacheStore.findAnalysisCache("student", access.scopeKey),
        cacheStore.listTermRecommendationsForStudent(access.student.id),
      ]);

      return {
        student: access.student,
        canRegenerate: canRegenerateInsights(access.callerRole),
        rulesContext: dossier.rulesContext,
        recommendation: mapStudentCacheToView(cached, currentStaleness),
        semesterHistory: termHistoryRows.map((row) => mapTermRecordToView(row, currentStaleness)),
      };
    },

    async regenerateStudentRecommendations(
      caller: CurrentAccount,
      studentIdentifier: string,
      signal?: AbortSignal,
    ): Promise<StudentInsightsResponse> {
      const access = await assertStudentAccess(caller, studentIdentifier);
      if (!canRegenerateInsights(access.callerRole)) {
        throw new InsightsAccessError(
          403,
          "You are not authorized to regenerate student academic recommendations.",
        );
      }

      const [dossier, currentStaleness, termHistoryRows] = await Promise.all([
        deps.trends.buildStudentDossier(access.student.id),
        computeStaleness([access.student.id]),
        cacheStore.listTermRecommendationsForStudent(access.student.id),
      ]);

      const promptPayload = buildStudentAnalysisPromptPayload(dossier.anonymizedRecord);
      const promptText = [
        "Provide a concise academic assessment and rule-grounded next steps for this anonymized student record.",
        "Only recommend courses from rulesContext.eligibleCourses and never exceed rulesContext.creditHourAllowance.allowedHours.",
        "",
        JSON.stringify(promptPayload, null, 2),
      ].join("\n");

      assertNoStudentPii(promptText, {
        fullName: access.student.fullName,
        studentId: access.student.studentId,
      });

      const staffModel = resolveStaffInsightsModel();
      const provider = createProvider(staffModel ? { model: staffModel } : undefined);
      if (!provider.isConfigured()) {
        throw new AiNotConfiguredError();
      }

      const rawPayload = await provider.generateStructured<StudentAiRecommendationPayload>({
        systemPrompt: STUDENT_RECOMMENDATION_SYSTEM_PROMPT,
        prompt: promptText,
        schema: STUDENT_RECOMMENDATION_JSON_SCHEMA,
        parse: (raw) => studentAiRecommendationPayloadSchema.parse(raw),
        temperature: 0.2,
        ...(signal ? { signal } : {}),
      });

      const sanitizedPayload = sanitizeStudentRecommendationsByRules(
        rawPayload,
        dossier.rulesContext,
        dossier.anonymizedRecord.remainingRequiredCourses,
      );
      const generatedAt = now();

      const saved = await cacheStore.upsertAnalysisCache({
        kind: "student",
        scopeKey: access.scopeKey,
        ownerRole: access.callerRole,
        ownerUserId: access.callerRole === "advisor" ? access.callerId : null,
        studentUserId: access.student.id,
        filters: {
          major: null,
          semester: null,
          studentType: null,
          academicTermId: null,
        },
        model: provider.model,
        generatedAt,
        latestRecordAt: currentStaleness.latestRecordAt,
        sourceFingerprint: currentStaleness.sourceFingerprint,
        payload: sanitizedPayload,
      });

      return {
        student: access.student,
        canRegenerate: true,
        rulesContext: dossier.rulesContext,
        recommendation: {
          ...sanitizedPayload,
          scopeKey: saved.scopeKey,
          model: saved.model,
          generatedAt: saved.generatedAt.toISOString(),
          latestRecordAt: saved.latestRecordAt ? saved.latestRecordAt.toISOString() : null,
          isStale: false,
          staleReason: null,
          advisoryNotice: ADVISORY_NOTICE,
        },
        semesterHistory: termHistoryRows.map((row) => mapTermRecordToView(row, currentStaleness)),
      };
    },

    async getMyTermRecommendations(caller: CurrentAccount): Promise<MyTermRecommendationsResponse> {
      if (!isInsightsStudentRole(caller.role)) {
        throw new InsightsAccessError(
          403,
          "Per-semester student recommendations are only available to students.",
        );
      }

      const [rows, currentStaleness] = await Promise.all([
        cacheStore.listTermRecommendationsForStudent(caller.id),
        computeStaleness([caller.id]),
      ]);

      const history = rows.map((row) => mapTermRecordToView(row, currentStaleness));
      return {
        latest: history[0] ?? null,
        history,
      };
    },

    async generateTermRecommendationForStudent(input) {
      const fastModel = resolveFastInsightsModel();
      const provider = createProvider({ model: fastModel });
      if (!provider.isConfigured()) {
        throw new AiNotConfiguredError();
      }

      const promptPayload = buildTermRecommendationPromptPayload({
        termName: input.termName,
        academicYear: input.academicYear,
        termSeason: input.termSeason,
        anonymizedRecord: input.anonymizedRecord,
      });

      const promptText = [
        `Generate an encouraging, factual start-of-term recommendation for ${input.termName} (${input.academicYear}, ${input.termSeason}).`,
        "Give 1 to 3 concrete, rule-grounded next steps using ONLY eligibleCourses within allowedHours.",
        "Do not include risk scores, failure predictions, peer comparisons, or staff-only text.",
        "",
        JSON.stringify(promptPayload, null, 2),
      ].join("\n");

      assertNoStudentPii(promptText);

      const rawOutput = await provider.generateStructured<RawTermRecommendationOutput>({
        systemPrompt: TERM_RECOMMENDATION_SYSTEM_PROMPT,
        prompt: promptText,
        schema: TERM_RECOMMENDATION_JSON_SCHEMA,
        parse: (raw) => rawTermRecommendationPayloadSchema.parse(raw),
        temperature: 0.2,
        ...(input.signal ? { signal: input.signal } : {}),
      });

      const sanitized = sanitizeTermRecommendationContent(rawOutput, {
        termName: input.termName,
        academicYear: input.academicYear,
        termSeason: input.termSeason,
        anonymizedRecord: input.anonymizedRecord,
      });

      return {
        model: provider.model || fastModel,
        title: sanitized.title,
        body: sanitized.body,
        steps: sanitized.steps,
        actionUrl: sanitized.actionUrl,
        recordsUsed: {
          studentType: input.anonymizedRecord.studentType,
          major: input.anonymizedRecord.major,
          currentSemester: input.anonymizedRecord.currentSemester,
          academicStanding: input.anonymizedRecord.academicStanding,
          cumulativeGpa: input.anonymizedRecord.cumulativeGpa,
          completedCreditHours: input.anonymizedRecord.completedCreditHours,
          expectedCreditHours: input.anonymizedRecord.expectedCreditHours,
          termCount: input.anonymizedRecord.termResults.length,
          eligibleCourseCodes: input.anonymizedRecord.rulesContext.eligibleCourses.map(
            (course) => course.code,
          ),
          allowedHours:
            input.anonymizedRecord.rulesContext.creditHourAllowance?.allowedHours ?? null,
          bachelorEligible:
            input.anonymizedRecord.rulesContext.bachelorEligibility?.eligible ?? null,
          latestRecordAt: input.latestRecordAt ? input.latestRecordAt.toISOString() : null,
          sourceFingerprint: input.sourceFingerprint,
        },
      };
    },
  };
}
