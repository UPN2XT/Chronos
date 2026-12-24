import type { CurrentAccount } from "../accounts/service.js";
import type {
  CachedGroupAnalysisResponse,
  ExpandableSummaryDetail,
  InsightsFilterQuery,
  InsightsSummaryId,
  InsightsTrendsResponse,
  MyTermRecommendationsResponse,
  StudentInsightsResponse,
  StudentRulesContext,
} from "./contract.js";
import type { ResolvedInsightsScope, ResolvedStudentInsightsAccess } from "./scope.js";

/**
 * Anonymized student academic dossier passed to the AI layer.
 * NEVER includes student names, student IDs, emails, or advisor identities.
 */
export type AnonymizedStudentAcademicRecord = {
  studentType: "normal-student" | "advising-student";
  major: string | null;
  currentSemester: number | null;
  academicStanding: "good-academic-standing" | "probation" | null;
  cumulativeGpa: number | null;
  advisingReasons: string[];
  completedCreditHours: number;
  expectedCreditHours: number | null;
  termResults: Array<{
    termName: string;
    academicYear: string;
    season: "winter" | "spring" | "summer";
    termGpa: number | null;
    courses: Array<{
      courseCode: string;
      courseName: string;
      creditHours: number | null;
      initialResult: string | null;
      finalResult: string | null;
      makeupCount: number;
    }>;
  }>;
  remainingRequiredCourses: Array<{
    code: string;
    name: string;
    creditHours: number | null;
    offeringSeasons: Array<"winter" | "spring" | "summer">;
    prerequisites: string[];
    prerequisitesMet: boolean;
    isMandatory: boolean;
  }>;
  rulesContext: StudentRulesContext;
};

export interface InsightsTrendsService {
  getTrends(caller: CurrentAccount, filters?: InsightsFilterQuery): Promise<InsightsTrendsResponse>;
  getSummaryDetail(
    caller: CurrentAccount,
    summaryId: InsightsSummaryId,
    filters?: InsightsFilterQuery,
  ): Promise<ExpandableSummaryDetail>;
  buildStudentDossier(
    studentUserId: string,
    options?: { targetAcademicTermId?: string | null },
  ): Promise<{
    anonymizedRecord: AnonymizedStudentAcademicRecord;
    rulesContext: StudentRulesContext;
    completedTermsCount: number;
  }>;
}

export interface InsightsAiService {
  getCachedGroupAnalysis(
    caller: CurrentAccount,
    filters?: InsightsFilterQuery,
  ): Promise<CachedGroupAnalysisResponse>;
  regenerateGroupAnalysis(
    caller: CurrentAccount,
    filters?: InsightsFilterQuery,
    signal?: AbortSignal,
  ): Promise<CachedGroupAnalysisResponse>;
  getStudentRecommendations(
    caller: CurrentAccount,
    studentIdentifier: string,
  ): Promise<StudentInsightsResponse>;
  regenerateStudentRecommendations(
    caller: CurrentAccount,
    studentIdentifier: string,
    signal?: AbortSignal,
  ): Promise<StudentInsightsResponse>;
  getMyTermRecommendations(caller: CurrentAccount): Promise<MyTermRecommendationsResponse>;
  generateTermRecommendationForStudent(input: {
    studentUserId: string;
    academicTermId: string;
    termName: string;
    academicYear: string;
    termSeason: "winter" | "spring" | "summer";
    anonymizedRecord: AnonymizedStudentAcademicRecord;
    latestRecordAt: Date | null;
    sourceFingerprint: string;
    signal?: AbortSignal;
  }): Promise<{
    model: string;
    title: string;
    body: string;
    steps: Array<{
      summary: string;
      detail: string;
      factBasis: string;
      actionUrl: string;
    }>;
    actionUrl: string;
    recordsUsed: Record<string, unknown>;
  }>;
}

export type InsightsRouterServices = {
  trends?: Pick<InsightsTrendsService, "getTrends" | "getSummaryDetail">;
  ai?: Pick<
    InsightsAiService,
    | "getCachedGroupAnalysis"
    | "regenerateGroupAnalysis"
    | "getStudentRecommendations"
    | "regenerateStudentRecommendations"
    | "getMyTermRecommendations"
  >;
};

export type { ResolvedInsightsScope, ResolvedStudentInsightsAccess };
