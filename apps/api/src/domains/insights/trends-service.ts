import { Types } from "mongoose";
import {
  calculateAcademicStanding,
  calculateBachelorProjectEligibility,
  calculateCreditHourAllowance,
} from "../accounts/academic-policy.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { AcademicStandingHistory } from "../accounts/probation-model.js";
import type { CurrentAccount } from "../accounts/service.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "../advising/model.js";
import { curriculumFixtures } from "../courses/curriculum-fixtures.js";
import { Course } from "../courses/model.js";
import { ExtraHoursRequest } from "../finance/model.js";
import { CourseOffering } from "../offerings/model.js";
import { SlotChangeRequest } from "../requests/model.js";
import { ScheduleWorkflow } from "../schedules/model.js";
import { AcademicTerm } from "../terms/model.js";
import { CourseAttemptResult } from "../transcripts/model.js";
import {
  insightsSummaryIds,
  type AdvisingOverview,
  type BachelorEligibilityOverview,
  type CourseTrendRate,
  type ExpandableSummaryDetail,
  type FlaggedSummary,
  type FlaggedSummaryStudent,
  type GpaTrendPoint,
  type InsightsFilterQuery,
  type InsightsStudentType,
  type InsightsSummaryId,
  type InsightsTermRef,
  type InsightsTrendsResponse,
  type NormalizedInsightsFilters,
  type ProgressOverview,
  type StandingTransitionPoint,
  type StudentRulesContext,
  type StudentRulesEligibleCourse,
} from "./contract.js";
import {
  calculateWeightedTermGpa,
  effectiveAttemptGrade,
  isFailingGrade,
  isPassingGrade,
  normalizeGrade,
  roundTo,
} from "./grading.js";
import { computeRecordsStalenessSnapshot, type StalenessSnapshot } from "./model.js";
import { InsightsAccessError, resolveInsightsScope, type ResolvedInsightsScope } from "./scope.js";
import type { AnonymizedStudentAcademicRecord, InsightsTrendsService } from "./types.js";

export type Season = "winter" | "spring" | "summer";
export type AcademicStanding = "good-academic-standing" | "probation";

export type ScopedStudentRecord = {
  userId: string;
  profileId: string | null;
  fullName: string;
  studentId: string | null;
  studentType: InsightsStudentType;
  major: string | null;
  currentSemester: number | null;
  academicStanding: AcademicStanding | null;
  gpa: number | null;
  assignedAdvisorId: string | null;
  currentAcademicTermId: string | null;
  advisingReasons: string[];
  completedCourses: Array<{ courseCode: string; grade: string }>;
};

export type TermRecord = {
  id: string;
  name: string;
  academicYear: string;
  season: Season;
  startsAt: Date;
  endsAt: Date;
};

export type AttemptRecord = {
  studentUserId: string;
  academicTermId: string;
  courseCode: string;
  result: string | null;
  makeups: Array<{
    attempt: "first" | "second";
    examinationDate?: Date;
    result: string;
  }>;
};

export type StandingHistoryRecord = {
  studentUserId: string;
  academicTermId: string;
  academicStanding: AcademicStanding;
};

export type CourseCatalogRecord = {
  code: string;
  name: string;
  creditHours: number | null;
  courseType: "core" | "elective" | "huma";
  majors: string[];
  recommendedSemesters: number[];
  offeringSeasons: Season[];
  prerequisites: string[];
};

export type WorkflowRecord = {
  studentUserId: string;
  academicTermId: string;
  actions: Array<{ action: string; occurredAt: Date }>;
};

export type AcademicCourseRecordDoc = {
  studentUserId: string;
  courseCode: string;
  courseName: string | null;
  status: "passed" | "failed" | "unattended";
  grade: string | null;
};

export type MandatoryRemovalRecord = {
  studentUserId: string;
  courseCode: string;
  status: "pending" | "approved" | "rejected";
};

export type OpenSlotChangeRecord = {
  requesterProfileId: string;
  academicTermId: string;
};

export type OpenExtraHoursRecord = {
  studentUserId: string;
  academicTermId: string;
  status: "pending" | "awaiting-payment-choice";
};

export type PublishedOfferingRecord = {
  academicTermId: string;
  courseCode: string;
  published: boolean;
  eligibleGroups: Array<{ major?: string | null; semester?: number | null }>;
};

export type InsightsTrendsServiceDeps = {
  resolveScope: (
    caller: Pick<CurrentAccount, "id" | "role">,
    filters?: InsightsFilterQuery,
  ) => Promise<ResolvedInsightsScope>;
  computeStaleness: (
    studentUserIds: readonly string[],
    academicTermId?: string | null,
  ) => Promise<StalenessSnapshot>;
  now: () => Date;
  findStudentsByUserIds: (userIds: readonly string[]) => Promise<ScopedStudentRecord[]>;
  findAllTerms: () => Promise<TermRecord[]>;
  findReferencedTermIds: (studentUserIds: readonly string[]) => Promise<string[]>;
  findAttempts: (studentUserIds: readonly string[]) => Promise<AttemptRecord[]>;
  findStandingHistory: (studentUserIds: readonly string[]) => Promise<StandingHistoryRecord[]>;
  findCourses: () => Promise<CourseCatalogRecord[]>;
  findWorkflows: (studentUserIds: readonly string[]) => Promise<WorkflowRecord[]>;
  findAcademicCourseRecords: (
    studentUserIds: readonly string[],
  ) => Promise<AcademicCourseRecordDoc[]>;
  findMandatoryRemovals: (studentUserIds: readonly string[]) => Promise<MandatoryRemovalRecord[]>;
  findOpenSlotChangeRequests: (profileIds: readonly string[]) => Promise<OpenSlotChangeRecord[]>;
  findOpenExtraHoursRequests: (
    studentUserIds: readonly string[],
  ) => Promise<OpenExtraHoursRecord[]>;
  findPublishedOfferings: (academicTermId: string) => Promise<PublishedOfferingRecord[]>;
};

const WORKFLOW_BLOCKERS: Readonly<Record<string, string>> = {
  "not-assigned": "Schedule assignment",
  "not-started": "Draft schedule",
  draft: "Complete and release draft",
  "ready-for-student-review": "Student review",
  "change-request-pending": "Change request decision",
  "pending-approval": "Approval",
  "awaiting-payment-choice": "Payment choice",
  "ready-to-process": "Schedule processing",
  reopened: "Complete and release draft",
  "swap-request-open": "Matching student",
};

const CANONICAL_CURRICULUM_CODE_BY_NORM = new Map<string, string>(
  curriculumFixtures.map((course) => [normalizeCourseCode(course.code), course.code]),
);

const CURRICULUM_FIXTURE_BY_NORM = new Map(
  curriculumFixtures.map((course) => [normalizeCourseCode(course.code), course]),
);

export function normalizeCourseCode(courseCode: string): string {
  return courseCode.trim().toUpperCase().replace(/\s+/g, " ");
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

function compareTermsChronologically(a: TermRecord, b: TermRecord): number {
  const diff = a.startsAt.getTime() - b.startsAt.getTime();
  if (diff !== 0) return diff;
  return a.name.localeCompare(b.name);
}

function toTermRef(term: TermRecord): InsightsTermRef {
  return {
    id: term.id,
    name: term.name,
    academicYear: term.academicYear,
    season: term.season,
    startsAt: term.startsAt.toISOString(),
    endsAt: term.endsAt.toISOString(),
  };
}

function formatCodeList(codes: readonly string[], limit = 4): string {
  if (codes.length <= limit) return codes.join(", ");
  return `${codes.slice(0, limit).join(", ")} (+${codes.length - limit} more)`;
}

function buildDefaultDeps(): InsightsTrendsServiceDeps {
  return {
    resolveScope: (caller, filters) => resolveInsightsScope(caller, filters),
    computeStaleness: (studentUserIds, academicTermId) =>
      computeRecordsStalenessSnapshot(studentUserIds, academicTermId),
    now: () => new Date(),

    async findStudentsByUserIds(userIds) {
      const uniqueIds = [...new Set(userIds)];
      if (uniqueIds.length === 0) return [];
      const validObjectIds = uniqueIds.filter((id) => Types.ObjectId.isValid(id));
      const [identities, profiles] = await Promise.all([
        validObjectIds.length > 0
          ? AccountIdentity.find({
              _id: { $in: validObjectIds },
              role: { $in: ["normal-student", "advising-student"] },
            })
              .select("_id name role")
              .lean()
          : [],
        StudentProfile.find({ userId: { $in: uniqueIds } })
          .select(
            "_id userId studentId major currentSemester academicStanding gpa assignedAdvisorId currentAcademicTermId advisingReasons completedCourses",
          )
          .lean(),
      ]);

      const profileByUserId = new Map(profiles.map((p) => [p.userId, p]));
      return identities.map((identity) => {
        const userId = identity._id.toString();
        const profile = profileByUserId.get(userId);
        return {
          userId,
          profileId: profile?._id?.toString() ?? null,
          fullName: identity.name?.trim() || "Student name not available",
          studentId: profile?.studentId ?? null,
          studentType: identity.role as InsightsStudentType,
          major: profile?.major?.trim() || null,
          currentSemester: profile?.currentSemester ?? null,
          academicStanding: (profile?.academicStanding as AcademicStanding | undefined) ?? null,
          gpa: typeof profile?.gpa === "number" ? profile.gpa : null,
          assignedAdvisorId: profile?.assignedAdvisorId ?? null,
          currentAcademicTermId: profile?.currentAcademicTermId ?? null,
          advisingReasons: [...(profile?.advisingReasons ?? [])],
          completedCourses: (profile?.completedCourses ?? []).map((c) => ({
            courseCode: c.courseCode,
            grade: c.grade,
          })),
        };
      });
    },

    async findAllTerms() {
      const docs = await AcademicTerm.find()
        .select("_id name academicYear season startsAt endsAt")
        .lean();
      return docs.map((doc) => ({
        id: doc._id.toString(),
        name: doc.name,
        academicYear: doc.academicYear,
        season: doc.season as Season,
        startsAt: doc.startsAt,
        endsAt: doc.endsAt,
      }));
    },

    async findReferencedTermIds(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const [attemptTerms, standingTerms, workflowTerms, profileTerms] = await Promise.all([
        CourseAttemptResult.distinct("academicTermId", {
          studentUserId: { $in: studentUserIds },
        }),
        AcademicStandingHistory.distinct("academicTermId", {
          studentUserId: { $in: studentUserIds },
        }),
        ScheduleWorkflow.distinct("academicTermId", {
          studentUserId: { $in: studentUserIds },
        }),
        StudentProfile.distinct("currentAcademicTermId", {
          userId: { $in: studentUserIds },
          currentAcademicTermId: { $ne: null },
        }),
      ]);
      return [
        ...new Set(
          [...attemptTerms, ...standingTerms, ...workflowTerms, ...profileTerms].filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
        ),
      ];
    },

    async findAttempts(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await CourseAttemptResult.find({
        studentUserId: { $in: studentUserIds },
      })
        .select("studentUserId academicTermId courseCode result makeups")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        academicTermId: doc.academicTermId,
        courseCode: doc.courseCode,
        result: doc.result ?? null,
        makeups: (doc.makeups ?? []).map((m) => ({
          attempt: m.attempt as "first" | "second",
          examinationDate: m.examinationDate,
          result: m.result,
        })),
      }));
    },

    async findStandingHistory(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await AcademicStandingHistory.find({
        studentUserId: { $in: studentUserIds },
      })
        .select("studentUserId academicTermId academicStanding")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        academicTermId: doc.academicTermId,
        academicStanding: doc.academicStanding as AcademicStanding,
      }));
    },

    async findCourses() {
      const docs = await Course.find()
        .select(
          "code name creditHours courseType majors recommendedSemesters offeringSeasons prerequisites",
        )
        .lean();
      return docs.map((doc) => ({
        code: doc.code,
        name: doc.name,
        creditHours: typeof doc.creditHours === "number" ? doc.creditHours : null,
        courseType: doc.courseType as "core" | "elective" | "huma",
        majors: [...(doc.majors ?? [])],
        recommendedSemesters: [...(doc.recommendedSemesters ?? [])],
        offeringSeasons: [...((doc.offeringSeasons ?? []) as Season[])],
        prerequisites: [...(doc.prerequisites ?? [])],
      }));
    },

    async findWorkflows(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await ScheduleWorkflow.find({
        studentUserId: { $in: studentUserIds },
      })
        .select("studentUserId academicTermId actions")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        academicTermId: doc.academicTermId,
        actions: (doc.actions ?? []).map((a) => ({
          action: a.action,
          occurredAt: a.occurredAt,
        })),
      }));
    },

    async findAcademicCourseRecords(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await AcademicCourseRecord.find({
        studentUserId: { $in: studentUserIds },
      })
        .select("studentUserId courseCode courseName status grade")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        courseCode: doc.courseCode,
        courseName: doc.courseName ?? null,
        status: doc.status as "passed" | "failed" | "unattended",
        grade: doc.grade ?? null,
      }));
    },

    async findMandatoryRemovals(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await MandatoryCourseRemovalRequest.find({
        studentUserId: { $in: studentUserIds },
      })
        .select("studentUserId courseCode status")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        courseCode: doc.courseCode,
        status: doc.status as "pending" | "approved" | "rejected",
      }));
    },

    async findOpenSlotChangeRequests(profileIds) {
      const validIds = [...new Set(profileIds)].filter((id) => Types.ObjectId.isValid(id));
      if (validIds.length === 0) return [];
      const docs = await SlotChangeRequest.find({
        requester: { $in: validIds },
        status: "Pending",
      })
        .select("requester academicTermId")
        .lean();
      return docs.map((doc) => ({
        requesterProfileId: doc.requester.toString(),
        academicTermId: doc.academicTermId,
      }));
    },

    async findOpenExtraHoursRequests(studentUserIds) {
      if (studentUserIds.length === 0) return [];
      const docs = await ExtraHoursRequest.find({
        studentUserId: { $in: studentUserIds },
        status: { $in: ["pending", "awaiting-payment-choice"] },
      })
        .select("studentUserId academicTermId status")
        .lean();
      return docs.map((doc) => ({
        studentUserId: doc.studentUserId,
        academicTermId: doc.academicTermId,
        status: doc.status as "pending" | "awaiting-payment-choice",
      }));
    },

    async findPublishedOfferings(academicTermId) {
      const docs = await CourseOffering.find({
        academicTermId,
        published: true,
      })
        .select("academicTermId courseCode published eligibleGroups")
        .lean();
      return docs.map((doc) => ({
        academicTermId: doc.academicTermId,
        courseCode: doc.courseCode,
        published: Boolean(doc.published),
        eligibleGroups: (doc.eligibleGroups ?? []).map((g) => ({
          major: g.major ?? null,
          semester: typeof g.semester === "number" ? g.semester : null,
        })),
      }));
    },
  };
}

function getCourseCreditHours(
  normCode: string,
  courseByNorm: ReadonlyMap<string, CourseCatalogRecord>,
): number | null {
  const fromCatalog = courseByNorm.get(normCode);
  if (fromCatalog && typeof fromCatalog.creditHours === "number") {
    return fromCatalog.creditHours;
  }
  const fromFixture = CURRICULUM_FIXTURE_BY_NORM.get(normCode);
  if (fromFixture && typeof fromFixture.creditHours === "number") {
    return fromFixture.creditHours;
  }
  return null;
}

function getCourseDisplayName(
  normCode: string,
  courseByNorm: ReadonlyMap<string, CourseCatalogRecord>,
): string {
  return (
    courseByNorm.get(normCode)?.name ?? CURRICULUM_FIXTURE_BY_NORM.get(normCode)?.name ?? normCode
  );
}

/**
 * Computes expected credit hours prior to `currentSemester` using core courses
 * in semesters 1..(currentSemester - 1) for the student's major, falling back
 * to `(currentSemester - 1) * 30` when major curriculum data is absent.
 */
function calculateExpectedCreditHours(
  major: string | null,
  currentSemester: number | null,
  courses: readonly CourseCatalogRecord[],
): number | null {
  if (currentSemester === null || !Number.isInteger(currentSemester) || currentSemester < 1) {
    return null;
  }
  if (currentSemester === 1) return 0;

  const majorUpper = major?.trim().toUpperCase() || null;
  if (majorUpper) {
    const catalogMatches = courses.filter(
      (course) =>
        course.courseType === "core" &&
        course.majors.some((m) => m.trim().toUpperCase() === majorUpper) &&
        course.recommendedSemesters.some((sem) => sem >= 1 && sem < currentSemester),
    );
    const catalogSum = catalogMatches.reduce(
      (sum, course) =>
        sum + (course.creditHours && course.creditHours > 0 ? course.creditHours : 0),
      0,
    );
    if (catalogSum > 0) return roundTo(catalogSum, 1);

    const fixtureMatches = curriculumFixtures.filter(
      (course) =>
        course.courseType === "core" &&
        course.majors.some((m) => m.trim().toUpperCase() === majorUpper) &&
        course.recommendedSemesters.some((sem) => sem >= 1 && sem < currentSemester),
    );
    const fixtureSum = fixtureMatches.reduce(
      (sum, course) =>
        sum + (course.creditHours && course.creditHours > 0 ? course.creditHours : 0),
      0,
    );
    if (fixtureSum > 0) return roundTo(fixtureSum, 1);
  }

  return Math.max(0, (currentSemester - 1) * 30);
}

/**
 * Merges StudentProfile.completedCourses, CourseAttemptResult (with makeups),
 * and AcademicCourseRecord into a canonical list for calculateBachelorProjectEligibility.
 * Passing results always take precedence over earlier failing attempts.
 */
function buildMergedCoursesForBachelorEligibility(
  student: ScopedStudentRecord,
  studentAttempts: readonly AttemptRecord[],
  studentAcademicRecords: readonly AcademicCourseRecordDoc[],
): Array<{ courseCode: string; grade: string }> {
  const bestGradeByNorm = new Map<string, { code: string; grade: string; passed: boolean }>();

  const recordGrade = (
    rawCode: string,
    rawGrade: string | null,
    forceStatus?: "passed" | "failed",
  ) => {
    const norm = normalizeCourseCode(rawCode);
    if (!norm) return;
    const canonicalCode = CANONICAL_CURRICULUM_CODE_BY_NORM.get(norm) ?? rawCode.trim();
    const existing = bestGradeByNorm.get(norm);

    const passed = forceStatus === "passed" || isPassingGrade(rawGrade);
    const failed = forceStatus === "failed" || (!passed && isFailingGrade(rawGrade));

    if (!passed && !failed) return;

    if (passed) {
      bestGradeByNorm.set(norm, {
        code: canonicalCode,
        grade: normalizeGrade(rawGrade) ?? "PASS",
        passed: true,
      });
    } else if (!existing || !existing.passed) {
      bestGradeByNorm.set(norm, {
        code: canonicalCode,
        grade: "F",
        passed: false,
      });
    }
  };

  for (const item of student.completedCourses) {
    recordGrade(item.courseCode, item.grade);
  }
  for (const attempt of studentAttempts) {
    const effective = effectiveAttemptGrade(attempt);
    recordGrade(attempt.courseCode, effective);
  }
  for (const rec of studentAcademicRecords) {
    if (rec.status === "passed") {
      recordGrade(rec.courseCode, rec.grade, "passed");
    } else if (rec.status === "failed") {
      recordGrade(rec.courseCode, rec.grade, "failed");
    }
  }

  return Array.from(bestGradeByNorm.values()).map((entry) => ({
    courseCode: entry.code,
    grade: entry.grade,
  }));
}

function collectPassedCourseCodes(
  student: ScopedStudentRecord,
  studentAttempts: readonly AttemptRecord[],
  studentAcademicRecords: readonly AcademicCourseRecordDoc[],
): Set<string> {
  const passed = new Set<string>();
  for (const item of student.completedCourses) {
    if (isPassingGrade(item.grade)) {
      passed.add(normalizeCourseCode(item.courseCode));
    }
  }
  for (const attempt of studentAttempts) {
    if (isPassingGrade(effectiveAttemptGrade(attempt))) {
      passed.add(normalizeCourseCode(attempt.courseCode));
    }
  }
  for (const rec of studentAcademicRecords) {
    if (rec.status === "passed") {
      passed.add(normalizeCourseCode(rec.courseCode));
    }
  }
  return passed;
}

function resolveStudentWorkflowState(input: {
  student: ScopedStudentRecord;
  workflows: readonly WorkflowRecord[];
  openSlotChanges: readonly OpenSlotChangeRecord[];
  openExtraHours: readonly OpenExtraHoursRecord[];
  pendingRemovals: readonly MandatoryRemovalRecord[];
  academicTermId?: string | null;
  now: Date;
}): {
  status: string;
  blockingStep: string | null;
  hoursInStatus: number | null;
} {
  const {
    student,
    workflows,
    openSlotChanges,
    openExtraHours,
    pendingRemovals,
    academicTermId,
    now,
  } = input;

  let chosenWorkflow: WorkflowRecord | undefined;
  if (academicTermId) {
    chosenWorkflow = workflows.find((w) => w.academicTermId === academicTermId);
  } else if (student.currentAcademicTermId) {
    chosenWorkflow = workflows.find((w) => w.academicTermId === student.currentAcademicTermId);
  }

  if (!chosenWorkflow && !academicTermId && workflows.length > 0) {
    // Choose the workflow with the most recent action timestamp.
    chosenWorkflow = [...workflows].sort((a, b) => {
      const aTime = a.actions.at(-1)?.occurredAt.getTime() ?? 0;
      const bTime = b.actions.at(-1)?.occurredAt.getTime() ?? 0;
      return bTime - aTime;
    })[0];
  }

  const latestAction = chosenWorkflow?.actions.at(-1);
  const defaultStatus = student.studentType === "normal-student" ? "not-assigned" : "not-started";
  const status = latestAction?.action ?? defaultStatus;
  const hoursInStatus = latestAction?.occurredAt
    ? Math.max(0, roundTo((now.getTime() - latestAction.occurredAt.getTime()) / 3_600_000, 1))
    : null;

  const termForRequests =
    academicTermId ?? student.currentAcademicTermId ?? chosenWorkflow?.academicTermId ?? null;
  const matchesTerm = (itemTermId: string) => !termForRequests || itemTermId === termForRequests;

  let requestBlocker: string | null = null;
  if (student.studentType === "advising-student") {
    const hasSlotChange = openSlotChanges.some((req) => matchesTerm(req.academicTermId));
    const pendingExtra = openExtraHours.find(
      (req) => req.status === "pending" && matchesTerm(req.academicTermId),
    );
    const awaitingPaymentExtra = openExtraHours.find(
      (req) => req.status === "awaiting-payment-choice" && matchesTerm(req.academicTermId),
    );
    const hasPendingRemoval = pendingRemovals.length > 0;

    if (hasSlotChange) {
      requestBlocker = "Change request decision";
    } else if (pendingExtra) {
      requestBlocker = "Extra-hours approval";
    } else if (awaitingPaymentExtra) {
      requestBlocker = "Payment choice";
    } else if (hasPendingRemoval) {
      requestBlocker = "Mandatory course removal review";
    }
  }

  const blockingStep = requestBlocker ?? WORKFLOW_BLOCKERS[status] ?? null;

  return { status, blockingStep, hoursInStatus };
}

type EvaluatedSummary = {
  id: InsightsSummaryId;
  category: FlaggedSummary["category"];
  title: string;
  description: string;
  severity: FlaggedSummary["severity"];
  students: FlaggedSummaryStudent[];
};

function toSummaryStudent(student: ScopedStudentRecord, reason: string): FlaggedSummaryStudent {
  return {
    id: student.userId,
    fullName: student.fullName,
    studentId: student.studentId,
    studentType: student.studentType,
    major: student.major,
    currentSemester: student.currentSemester,
    academicStanding: student.academicStanding,
    reason,
  };
}

function selectTargetTerm(
  terms: readonly TermRecord[],
  preferredTermId: string | null | undefined,
  studentCurrentTermId: string | null | undefined,
  now: Date,
): TermRecord | null {
  if (preferredTermId) {
    const explicit = terms.find((t) => t.id === preferredTermId);
    if (explicit) return explicit;
  }
  if (studentCurrentTermId) {
    const current = terms.find((t) => t.id === studentCurrentTermId);
    if (current) return current;
  }

  const winterSpring = terms
    .filter((t) => t.season === "winter" || t.season === "spring")
    .sort(compareTermsChronologically);

  const nowMs = now.getTime();
  const active = winterSpring
    .filter((t) => t.startsAt.getTime() <= nowMs && t.endsAt.getTime() >= nowMs)
    .at(-1);
  if (active) return active;

  const upcoming = winterSpring.find((t) => t.startsAt.getTime() > nowMs);
  if (upcoming) return upcoming;

  if (winterSpring.length > 0) return winterSpring.at(-1)!;
  const allSorted = [...terms].sort(compareTermsChronologically);
  return allSorted.at(-1) ?? null;
}

export function createInsightsTrendsService(
  overrides: Partial<InsightsTrendsServiceDeps> = {},
): InsightsTrendsService {
  const deps: InsightsTrendsServiceDeps = {
    ...buildDefaultDeps(),
    ...overrides,
  };

  async function evaluateCohort(
    scopedStudents: readonly ScopedStudentRecord[],
    filters: NormalizedInsightsFilters,
    allTerms: readonly TermRecord[],
  ) {
    const studentUserIds = scopedStudents.map((s) => s.userId);
    const profileIds = scopedStudents
      .map((s) => s.profileId)
      .filter((id): id is string => Boolean(id));
    const now = deps.now();

    const [
      allAttempts,
      allStandings,
      courses,
      allWorkflows,
      allAcademicRecords,
      allRemovals,
      openSlotChanges,
      openExtraHours,
    ] = await Promise.all([
      deps.findAttempts(studentUserIds),
      deps.findStandingHistory(studentUserIds),
      deps.findCourses(),
      deps.findWorkflows(studentUserIds),
      deps.findAcademicCourseRecords(studentUserIds),
      deps.findMandatoryRemovals(studentUserIds),
      deps.findOpenSlotChangeRequests(profileIds),
      deps.findOpenExtraHoursRequests(studentUserIds),
    ]);

    const termById = new Map(allTerms.map((t) => [t.id, t]));
    const courseByNorm = new Map(courses.map((c) => [normalizeCourseCode(c.code), c]));

    // Group records by student for O(1) lookup
    const attemptsByStudent = new Map<string, AttemptRecord[]>();
    for (const attempt of allAttempts) {
      const list = attemptsByStudent.get(attempt.studentUserId) ?? [];
      list.push(attempt);
      attemptsByStudent.set(attempt.studentUserId, list);
    }

    const standingsByStudentTerm = new Map<string, AcademicStanding>();
    for (const standing of allStandings) {
      standingsByStudentTerm.set(
        `${standing.studentUserId}:${standing.academicTermId}`,
        standing.academicStanding,
      );
    }

    const workflowsByStudent = new Map<string, WorkflowRecord[]>();
    for (const workflow of allWorkflows) {
      const list = workflowsByStudent.get(workflow.studentUserId) ?? [];
      list.push(workflow);
      workflowsByStudent.set(workflow.studentUserId, list);
    }

    const academicRecordsByStudent = new Map<string, AcademicCourseRecordDoc[]>();
    for (const rec of allAcademicRecords) {
      const list = academicRecordsByStudent.get(rec.studentUserId) ?? [];
      list.push(rec);
      academicRecordsByStudent.set(rec.studentUserId, list);
    }

    const pendingRemovalsByStudent = new Map<string, MandatoryRemovalRecord[]>();
    for (const rem of allRemovals) {
      if (rem.status !== "pending") continue;
      const list = pendingRemovalsByStudent.get(rem.studentUserId) ?? [];
      list.push(rem);
      pendingRemovalsByStudent.set(rem.studentUserId, list);
    }

    const openSlotChangesByProfile = new Map<string, OpenSlotChangeRecord[]>();
    for (const req of openSlotChanges) {
      const list = openSlotChangesByProfile.get(req.requesterProfileId) ?? [];
      list.push(req);
      openSlotChangesByProfile.set(req.requesterProfileId, list);
    }

    const openExtraHoursByStudent = new Map<string, OpenExtraHoursRecord[]>();
    for (const req of openExtraHours) {
      const list = openExtraHoursByStudent.get(req.studentUserId) ?? [];
      list.push(req);
      openExtraHoursByStudent.set(req.studentUserId, list);
    }

    // All chronological terms with any attempt or standing data in scope (needed for transition history)
    const activeTermIds = new Set<string>();
    for (const a of allAttempts) activeTermIds.add(a.academicTermId);
    for (const s of allStandings) activeTermIds.add(s.academicTermId);
    if (filters.academicTermId && termById.has(filters.academicTermId)) {
      activeTermIds.add(filters.academicTermId);
    }

    const allChronologicalTerms = [...activeTermIds]
      .map((id) => termById.get(id))
      .filter((t): t is TermRecord => Boolean(t))
      .sort(compareTermsChronologically);

    const coveredTerms = filters.academicTermId
      ? allChronologicalTerms.filter((t) => t.id === filters.academicTermId)
      : allChronologicalTerms;

    // Precompute per-student, per-term weighted GPA
    const termGpaByStudentTerm = new Map<string, number>();
    const attemptsByTerm = new Map<string, AttemptRecord[]>();
    for (const attempt of allAttempts) {
      const list = attemptsByTerm.get(attempt.academicTermId) ?? [];
      list.push(attempt);
      attemptsByTerm.set(attempt.academicTermId, list);
    }

    for (const term of allChronologicalTerms) {
      const termAttempts = attemptsByTerm.get(term.id) ?? [];
      const byStudent = new Map<string, AttemptRecord[]>();
      for (const a of termAttempts) {
        const list = byStudent.get(a.studentUserId) ?? [];
        list.push(a);
        byStudent.set(a.studentUserId, list);
      }
      for (const [uid, studentTermAttempts] of byStudent) {
        const gpa = calculateWeightedTermGpa(
          studentTermAttempts.map((a) => ({
            grade: effectiveAttemptGrade(a),
            creditHours: getCourseCreditHours(normalizeCourseCode(a.courseCode), courseByNorm),
          })),
        );
        if (gpa !== null) {
          termGpaByStudentTerm.set(`${uid}:${term.id}`, gpa);
        }
      }
    }

    // Effective standing per (student, term): AcademicStandingHistory preferred, else derived from term GPA
    const getEffectiveStanding = (uid: string, termId: string): AcademicStanding | null => {
      const stored = standingsByStudentTerm.get(`${uid}:${termId}`);
      if (stored) return stored;
      const gpa = termGpaByStudentTerm.get(`${uid}:${termId}`);
      if (gpa !== undefined) return calculateAcademicStanding(gpa);
      return null;
    };

    // 1. Standing transitions across all chronological terms, then narrow to coveredTerms
    const previousStandingByStudent = new Map<string, AcademicStanding>();
    const allStandingTransitions: StandingTransitionPoint[] = [];
    const movedOntoProbationLatestByStudent = new Map<string, TermRecord>();

    for (const term of allChronologicalTerms) {
      let probationCount = 0;
      let goodStandingCount = 0;
      let movedOntoProbation = 0;
      let movedOffProbation = 0;
      let stayedOnProbation = 0;

      for (const student of scopedStudents) {
        const current = getEffectiveStanding(student.userId, term.id);
        if (!current) continue;

        if (current === "probation") probationCount += 1;
        else goodStandingCount += 1;

        const prev = previousStandingByStudent.get(student.userId);
        if (current === "probation") {
          if (prev === "probation") {
            stayedOnProbation += 1;
          } else if (prev === "good-academic-standing") {
            movedOntoProbation += 1;
            if (!filters.academicTermId || filters.academicTermId === term.id) {
              movedOntoProbationLatestByStudent.set(student.userId, term);
            }
          }
        } else if (prev === "probation") {
          movedOffProbation += 1;
        }

        previousStandingByStudent.set(student.userId, current);
      }

      allStandingTransitions.push({
        academicTermId: term.id,
        termName: term.name,
        academicYear: term.academicYear,
        season: term.season,
        probationCount,
        goodStandingCount,
        movedOntoProbation,
        movedOffProbation,
        stayedOnProbation,
      });
    }

    const coveredTermIdSet = new Set(coveredTerms.map((t) => t.id));
    const standingTransitions = allStandingTransitions.filter((pt) =>
      coveredTermIdSet.has(pt.academicTermId),
    );

    // 2. Term GPA trend
    const gpaTrend: GpaTrendPoint[] = coveredTerms.map((term) => {
      let gpaSum = 0;
      let studentCount = 0;
      let probationCount = 0;
      let goodStandingCount = 0;

      for (const student of scopedStudents) {
        const gpa = termGpaByStudentTerm.get(`${student.userId}:${term.id}`);
        if (gpa !== undefined) {
          gpaSum += gpa;
          studentCount += 1;
        }
        const standing = getEffectiveStanding(student.userId, term.id);
        if (standing === "probation") probationCount += 1;
        else if (standing === "good-academic-standing") goodStandingCount += 1;
      }

      return {
        academicTermId: term.id,
        termName: term.name,
        academicYear: term.academicYear,
        season: term.season,
        startsAt: term.startsAt.toISOString(),
        averageGpa: studentCount > 0 ? roundTo(gpaSum / studentCount, 2) : null,
        studentCount,
        probationCount,
        goodStandingCount,
      };
    });

    // 3. Course pass/fail/makeup rates
    const courseRates: CourseTrendRate[] = [];
    for (const term of coveredTerms) {
      const termAttempts = attemptsByTerm.get(term.id) ?? [];
      const byCourse = new Map<string, AttemptRecord[]>();
      for (const attempt of termAttempts) {
        const normCode = normalizeCourseCode(attempt.courseCode);
        const list = byCourse.get(normCode) ?? [];
        list.push(attempt);
        byCourse.set(normCode, list);
      }

      const sortedCourseCodes = [...byCourse.keys()].sort((a, b) => a.localeCompare(b));
      for (const normCode of sortedCourseCodes) {
        const group = byCourse.get(normCode)!;
        const gradedAttempts = group.filter(
          (a) => effectiveAttemptGrade(a) !== null || (a.makeups?.length ?? 0) > 0,
        );
        const totalAttempts = gradedAttempts.length;
        let passedCount = 0;
        let failedCount = 0;
        let makeupCount = 0;
        let makeupPassCount = 0;

        for (const attempt of gradedAttempts) {
          const finalGrade = effectiveAttemptGrade(attempt);
          const passed = isPassingGrade(finalGrade);
          const failed = isFailingGrade(finalGrade);
          const hadMakeup = (attempt.makeups?.length ?? 0) > 0;

          if (passed) passedCount += 1;
          if (failed) failedCount += 1;
          if (hadMakeup) {
            makeupCount += 1;
            if (passed) makeupPassCount += 1;
          }
        }

        const canonicalCode = courseByNorm.get(normCode)?.code ?? normCode;
        courseRates.push({
          academicTermId: term.id,
          termName: term.name,
          courseCode: canonicalCode,
          courseName: getCourseDisplayName(normCode, courseByNorm),
          totalAttempts,
          passedCount,
          failedCount,
          makeupCount,
          makeupPassCount,
          passRate: totalAttempts > 0 ? roundTo((passedCount / totalAttempts) * 100, 1) : null,
          failRate: totalAttempts > 0 ? roundTo((failedCount / totalAttempts) * 100, 1) : null,
          makeupRate: totalAttempts > 0 ? roundTo((makeupCount / totalAttempts) * 100, 1) : null,
        });
      }
    }

    // 4. Progress vs expected hours, 5. Bachelor eligibility, 6. Advising overview, and 7. Flagged summaries
    let evaluatedProgressCount = 0;
    let missingProgressDataCount = 0;
    let onTrackCount = 0;
    let slightlyBehindCount = 0;
    let significantlyBehindCount = 0;
    let completedHoursSum = 0;
    let expectedHoursSum = 0;

    let bachelorEvaluatedCount = 0;
    let bachelorEligibleCount = 0;
    let bachelorIneligibleCount = 0;
    let bachelorNotApplicableCount = 0;
    let missingSem1To6Count = 0;
    let missingEnglishRpwCount = 0;
    let failedLimitExceededCount = 0;

    let advisingStudentCount = 0;
    const reasonCounts = new Map<string, number>();
    const workflowStatusAgg = new Map<
      string,
      { count: number; hoursSum: number; hoursSamples: number }
    >();
    const blockingStepCounts = new Map<string, number>();

    // Flagged summary buckets
    const probationCurrentStudents: FlaggedSummaryStudent[] = [];
    const movedOntoProbationStudents: FlaggedSummaryStudent[] = [];
    const repeatedFailureStudents: FlaggedSummaryStudent[] = [];
    const multipleFailedCoursesStudents: FlaggedSummaryStudent[] = [];
    const behindExpectedHoursStudents: FlaggedSummaryStudent[] = [];
    const missingSem1To6Students: FlaggedSummaryStudent[] = [];
    const missingEnglishRpwStudents: FlaggedSummaryStudent[] = [];
    const advisingBlockedStudents: FlaggedSummaryStudent[] = [];
    const unassignedAdvisingStudents: FlaggedSummaryStudent[] = [];

    for (const student of scopedStudents) {
      const studentAttempts = attemptsByStudent.get(student.userId) ?? [];
      const studentAcademicRecords = academicRecordsByStudent.get(student.userId) ?? [];

      // --- Probation current ---
      if (filters.academicTermId) {
        const termStanding = getEffectiveStanding(student.userId, filters.academicTermId);
        if (termStanding === "probation") {
          const termName = termById.get(filters.academicTermId)?.name ?? "selected term";
          const termGpa = termGpaByStudentTerm.get(`${student.userId}:${filters.academicTermId}`);
          const gpaDetail = termGpa !== undefined ? ` (term GPA ${termGpa.toFixed(2)})` : "";
          probationCurrentStudents.push(
            toSummaryStudent(student, `On academic probation in ${termName}${gpaDetail}`),
          );
        }
      } else if (student.academicStanding === "probation") {
        const gpaDetail = student.gpa !== null ? ` (GPA ${student.gpa.toFixed(2)})` : "";
        probationCurrentStudents.push(
          toSummaryStudent(student, `Current academic standing is probation${gpaDetail}`),
        );
      }

      // --- Moved onto probation ---
      const movedTerm = movedOntoProbationLatestByStudent.get(student.userId);
      if (movedTerm) {
        movedOntoProbationStudents.push(
          toSummaryStudent(
            student,
            `Moved from good academic standing to probation in ${movedTerm.name}`,
          ),
        );
      }

      // --- Repeated course failures (same course failed 2+ times) ---
      const failuresByCourse = new Map<
        string,
        Array<{ termId: string; termName: string; startsAt: number }>
      >();
      for (const attempt of studentAttempts) {
        if (!isFailingGrade(effectiveAttemptGrade(attempt))) continue;
        const normCode = normalizeCourseCode(attempt.courseCode);
        const term = termById.get(attempt.academicTermId);
        const list = failuresByCourse.get(normCode) ?? [];
        list.push({
          termId: attempt.academicTermId,
          termName: term?.name ?? attempt.academicTermId,
          startsAt: term?.startsAt.getTime() ?? 0,
        });
        failuresByCourse.set(normCode, list);
      }

      const repeatedCourses: Array<{ code: string; count: number; termNames: string[] }> = [];
      for (const [normCode, fails] of failuresByCourse) {
        if (fails.length < 2) continue;
        if (filters.academicTermId && !fails.some((f) => f.termId === filters.academicTermId)) {
          continue;
        }
        const sortedFails = [...fails].sort((a, b) => a.startsAt - b.startsAt);
        repeatedCourses.push({
          code: courseByNorm.get(normCode)?.code ?? normCode,
          count: sortedFails.length,
          termNames: sortedFails.map((f) => f.termName),
        });
      }
      if (repeatedCourses.length > 0) {
        repeatedCourses.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
        const top = repeatedCourses[0]!;
        const countWord = top.count === 2 ? "twice" : `${top.count} times`;
        const extraNote =
          repeatedCourses.length > 1
            ? ` and ${repeatedCourses.length - 1} other ${plural(repeatedCourses.length - 1, "course")}`
            : "";
        repeatedFailureStudents.push(
          toSummaryStudent(
            student,
            `Failed ${top.code} ${countWord} (${top.termNames.join(", ")})${extraNote}`,
          ),
        );
      }

      // --- Multiple failed courses (2+ distinct failed courses) ---
      const relevantAttempts = filters.academicTermId
        ? studentAttempts.filter((a) => a.academicTermId === filters.academicTermId)
        : studentAttempts;
      const distinctFailedCodes = new Set<string>();
      for (const attempt of relevantAttempts) {
        if (isFailingGrade(effectiveAttemptGrade(attempt))) {
          const normCode = normalizeCourseCode(attempt.courseCode);
          distinctFailedCodes.add(courseByNorm.get(normCode)?.code ?? normCode);
        }
      }
      if (distinctFailedCodes.size >= 2) {
        const sortedCodes = [...distinctFailedCodes].sort((a, b) => a.localeCompare(b));
        const termSuffix = filters.academicTermId
          ? ` in ${termById.get(filters.academicTermId)?.name ?? "selected term"}`
          : "";
        multipleFailedCoursesStudents.push(
          toSummaryStudent(
            student,
            `Failed ${sortedCodes.length} courses${termSuffix}: ${formatCodeList(sortedCodes)}`,
          ),
        );
      }

      // --- Progress vs expected hours ---
      const passedCodes = collectPassedCourseCodes(
        student,
        studentAttempts,
        studentAcademicRecords,
      );
      let completedHours = 0;
      for (const normCode of passedCodes) {
        const credits = getCourseCreditHours(normCode, courseByNorm);
        if (credits !== null && credits > 0) {
          completedHours += credits;
        }
      }
      completedHours = roundTo(completedHours, 1);

      const hasRecordedData =
        passedCodes.size > 0 ||
        studentAttempts.length > 0 ||
        student.completedCourses.length > 0 ||
        studentAcademicRecords.length > 0;

      const expectedHours = calculateExpectedCreditHours(
        student.major,
        student.currentSemester,
        courses,
      );

      if (expectedHours === null || (expectedHours > 0 && !hasRecordedData)) {
        missingProgressDataCount += 1;
      } else {
        evaluatedProgressCount += 1;
        completedHoursSum += completedHours;
        expectedHoursSum += expectedHours;
        const deficit = roundTo(Math.max(0, expectedHours - completedHours), 1);
        if (deficit <= 4) {
          onTrackCount += 1;
        } else {
          if (deficit <= 14) slightlyBehindCount += 1;
          else significantlyBehindCount += 1;
          behindExpectedHoursStudents.push(
            toSummaryStudent(
              student,
              `${completedHours} of ${expectedHours} expected hours completed (${deficit} hours behind)`,
            ),
          );
        }
      }

      // --- Bachelor project eligibility ---
      const majorUpper = student.major?.trim().toUpperCase() || null;
      const mergedForBachelor = buildMergedCoursesForBachelorEligibility(
        student,
        studentAttempts,
        studentAcademicRecords,
      );
      const bachelorResult = calculateBachelorProjectEligibility(majorUpper, mergedForBachelor);
      if (bachelorResult === null) {
        bachelorNotApplicableCount += 1;
      } else {
        bachelorEvaluatedCount += 1;
        if (bachelorResult.eligible) {
          bachelorEligibleCount += 1;
        } else {
          bachelorIneligibleCount += 1;
        }
        if (bachelorResult.missingCourses.length > 0) {
          missingSem1To6Count += 1;
          missingSem1To6Students.push(
            toSummaryStudent(
              student,
              `Missing ${bachelorResult.missingCourses.length} semester 1–6 ${plural(bachelorResult.missingCourses.length, "course")}: ${formatCodeList(bachelorResult.missingCourses)}`,
            ),
          );
        }
        if (!bachelorResult.englishComplete) {
          missingEnglishRpwCount += 1;
          const mergedMap = new Map(mergedForBachelor.map((c) => [c.courseCode, c.grade]));
          const missingEng = ["AS 102", "RPW 401"].filter(
            (code) => !mergedMap.has(code) || mergedMap.get(code) === "F",
          );
          const engLabel =
            missingEng.length > 0 ? missingEng.join(" and ") : "English/RPW requirement";
          missingEnglishRpwStudents.push(
            toSummaryStudent(student, `Missing ${engLabel} for bachelor eligibility`),
          );
        }
        if (bachelorResult.failedCourses.length > 2) {
          failedLimitExceededCount += 1;
        }
      }

      // --- Advising overview ---
      if (student.studentType === "advising-student") {
        advisingStudentCount += 1;
        for (const reason of student.advisingReasons) {
          reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
        }

        const wfState = resolveStudentWorkflowState({
          student,
          workflows: workflowsByStudent.get(student.userId) ?? [],
          openSlotChanges: student.profileId
            ? (openSlotChangesByProfile.get(student.profileId) ?? [])
            : [],
          openExtraHours: openExtraHoursByStudent.get(student.userId) ?? [],
          pendingRemovals: pendingRemovalsByStudent.get(student.userId) ?? [],
          academicTermId: filters.academicTermId,
          now,
        });

        const agg = workflowStatusAgg.get(wfState.status) ?? {
          count: 0,
          hoursSum: 0,
          hoursSamples: 0,
        };
        agg.count += 1;
        if (wfState.hoursInStatus !== null) {
          agg.hoursSum += wfState.hoursInStatus;
          agg.hoursSamples += 1;
        }
        workflowStatusAgg.set(wfState.status, agg);

        if (wfState.blockingStep) {
          blockingStepCounts.set(
            wfState.blockingStep,
            (blockingStepCounts.get(wfState.blockingStep) ?? 0) + 1,
          );
          advisingBlockedStudents.push(
            toSummaryStudent(
              student,
              `Blocked on ${wfState.blockingStep} (status: ${wfState.status})`,
            ),
          );
        }

        if (!student.assignedAdvisorId) {
          unassignedAdvisingStudents.push(
            toSummaryStudent(student, "Advising student has no assigned advisor"),
          );
        }
      }
    }

    const progress: ProgressOverview = {
      evaluatedStudentCount: evaluatedProgressCount,
      missingDataCount: missingProgressDataCount,
      onTrackCount,
      behindCount: slightlyBehindCount + significantlyBehindCount,
      averageCompletedHours:
        evaluatedProgressCount > 0 ? roundTo(completedHoursSum / evaluatedProgressCount, 1) : null,
      averageExpectedHours:
        evaluatedProgressCount > 0 ? roundTo(expectedHoursSum / evaluatedProgressCount, 1) : null,
      buckets: [
        {
          status: "on-track",
          label: "On track (within 4 hours)",
          studentCount: onTrackCount,
        },
        {
          status: "slightly-behind",
          label: "Slightly behind (5–14 hours)",
          studentCount: slightlyBehindCount,
        },
        {
          status: "significantly-behind",
          label: "Significantly behind (15+ hours)",
          studentCount: significantlyBehindCount,
        },
        {
          status: "no-data",
          label: "No progress data",
          studentCount: missingProgressDataCount,
        },
      ],
    };

    const bachelorEligibility: BachelorEligibilityOverview = {
      evaluatedStudentCount: bachelorEvaluatedCount,
      eligibleCount: bachelorEligibleCount,
      ineligibleCount: bachelorIneligibleCount,
      notApplicableCount: bachelorNotApplicableCount,
      missingSem1To6Count,
      missingEnglishRpwCount,
      failedLimitExceededCount,
    };

    const advising: AdvisingOverview = {
      advisingStudentCount,
      reasonBreakdown: [...reasonCounts.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
      workflowStatuses: [...workflowStatusAgg.entries()]
        .map(([status, agg]) => ({
          status,
          count: agg.count,
          averageHoursInStatus:
            agg.hoursSamples > 0 ? roundTo(agg.hoursSum / agg.hoursSamples, 1) : null,
        }))
        .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
      blockingSteps: [...blockingStepCounts.entries()]
        .map(([blockingStep, count]) => ({ blockingStep, count }))
        .sort((a, b) => b.count - a.count || a.blockingStep.localeCompare(b.blockingStep)),
    };

    const sortStudents = (list: FlaggedSummaryStudent[]) =>
      [...list].sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));

    const summaryDefinitions: Record<InsightsSummaryId, EvaluatedSummary> = {
      "probation-current": {
        id: "probation-current",
        category: "gpa-probation",
        title: `${probationCurrentStudents.length} ${plural(probationCurrentStudents.length, "student")} currently on academic probation`,
        description:
          "Students whose academic standing is probation (GPA 3.70 or above, where lower GPA is better).",
        severity: "critical",
        students: sortStudents(probationCurrentStudents),
      },
      "moved-onto-probation": {
        id: "moved-onto-probation",
        category: "gpa-probation",
        title: `${movedOntoProbationStudents.length} ${plural(movedOntoProbationStudents.length, "student")} moved onto probation`,
        description:
          "Students who transitioned from good academic standing onto probation across recorded terms.",
        severity: "warning",
        students: sortStudents(movedOntoProbationStudents),
      },
      "repeated-course-failures": {
        id: "repeated-course-failures",
        category: "course-failures",
        title: `${repeatedFailureStudents.length} ${plural(repeatedFailureStudents.length, "student")} repeatedly failing a course`,
        description: "Students with two or more failing attempts in the same course.",
        severity: "critical",
        students: sortStudents(repeatedFailureStudents),
      },
      "multiple-failed-courses": {
        id: "multiple-failed-courses",
        category: "course-failures",
        title: `${multipleFailedCoursesStudents.length} ${plural(multipleFailedCoursesStudents.length, "student")} with 2+ failed courses`,
        description: "Students with failing final grades across two or more distinct courses.",
        severity: "warning",
        students: sortStudents(multipleFailedCoursesStudents),
      },
      "behind-expected-hours": {
        id: "behind-expected-hours",
        category: "progress",
        title: `${behindExpectedHoursStudents.length} ${plural(behindExpectedHoursStudents.length, "student")} behind expected credit hours`,
        description:
          "Students more than 4 credit hours behind the expected completed hours for their current semester.",
        severity: "warning",
        students: sortStudents(behindExpectedHoursStudents),
      },
      "missing-bachelor-sem1-6": {
        id: "missing-bachelor-sem1-6",
        category: "bachelor-eligibility",
        title: `${missingSem1To6Students.length} ${plural(missingSem1To6Students.length, "student")} missing semester 1–6 courses for bachelor eligibility`,
        description:
          "CS and DMET students who have not completed all required semester 1–6 curriculum courses.",
        severity: "warning",
        students: sortStudents(missingSem1To6Students),
      },
      "missing-bachelor-english-rpw": {
        id: "missing-bachelor-english-rpw",
        category: "bachelor-eligibility",
        title: `${missingEnglishRpwStudents.length} ${plural(missingEnglishRpwStudents.length, "student")} missing English/RPW for bachelor eligibility`,
        description:
          "CS and DMET students missing AS 102 or RPW 401 required for bachelor project eligibility.",
        severity: "warning",
        students: sortStudents(missingEnglishRpwStudents),
      },
      "advising-blocked": {
        id: "advising-blocked",
        category: "advising",
        title: `${advisingBlockedStudents.length} advising ${plural(advisingBlockedStudents.length, "student")} with an active blocking step`,
        description:
          "Advising students currently waiting on a schedule workflow action or open request decision.",
        severity: "warning",
        students: sortStudents(advisingBlockedStudents),
      },
      "unassigned-advising": {
        id: "unassigned-advising",
        category: "advising",
        title: `${unassignedAdvisingStudents.length} advising ${plural(unassignedAdvisingStudents.length, "student")} without an assigned advisor`,
        description: "Advising students who do not currently have an academic advisor assigned.",
        severity: "info",
        students: sortStudents(unassignedAdvisingStudents),
      },
    };

    const summaries: FlaggedSummary[] = insightsSummaryIds
      .map((id) => summaryDefinitions[id])
      .filter((entry) => entry.students.length > 0)
      .map((entry) => ({
        id: entry.id,
        category: entry.category,
        title: entry.title,
        description: entry.description,
        count: entry.students.length,
        severity: entry.severity,
      }));

    return {
      termsCovered: coveredTerms.map(toTermRef),
      gpaTrend,
      standingTransitions,
      courseRates,
      progress,
      bachelorEligibility,
      advising,
      summaries,
      summaryDefinitions,
    };
  }

  return {
    async getTrends(
      caller: CurrentAccount,
      filters?: InsightsFilterQuery,
    ): Promise<InsightsTrendsResponse> {
      const scope = await deps.resolveScope(caller, filters);

      const [roleScopeStudents, allTerms, roleScopeTermIds, staleness] = await Promise.all([
        deps.findStudentsByUserIds(scope.roleScopeStudentUserIds),
        deps.findAllTerms(),
        deps.findReferencedTermIds(scope.roleScopeStudentUserIds),
        deps.computeStaleness(scope.allowedStudentUserIds, scope.filters.academicTermId),
      ]);

      const allowedSet = new Set(scope.allowedStudentUserIds);
      const scopedStudents = roleScopeStudents.filter((s) => allowedSet.has(s.userId));

      const cohort = await evaluateCohort(scopedStudents, scope.filters, allTerms);

      // Compute filterOptions strictly from the caller's role scope (never exposing unassigned students' metadata)
      const majorsSet = new Set<string>();
      const semestersSet = new Set<number>();
      const studentTypesSet = new Set<InsightsStudentType>();
      for (const s of roleScopeStudents) {
        if (s.major) majorsSet.add(s.major.trim().toUpperCase());
        if (s.currentSemester !== null) semestersSet.add(s.currentSemester);
        studentTypesSet.add(s.studentType);
      }

      const roleScopeTermIdSet = new Set(roleScopeTermIds);
      const filterTerms = allTerms
        .filter((t) => roleScopeTermIdSet.has(t.id))
        .sort(compareTermsChronologically)
        .map((t) => ({
          id: t.id,
          name: t.name,
          academicYear: t.academicYear,
          season: t.season,
        }));

      const orderedStudentTypes: InsightsStudentType[] = (
        ["normal-student", "advising-student"] as const
      ).filter((type) => studentTypesSet.has(type));

      return {
        scope: {
          role: scope.callerRole,
          scopeType: scope.scopeType,
          label: scope.label,
          studentCount: scopedStudents.length,
          totalScopeStudentCount: scope.totalScopeStudentCount,
          filters: scope.filters,
          termCount: cohort.termsCovered.length,
          termsCovered: cohort.termsCovered,
        },
        filterOptions: {
          majors: [...majorsSet].sort((a, b) => a.localeCompare(b)),
          semesters: [...semestersSet].sort((a, b) => a - b),
          terms: filterTerms,
          studentTypes: orderedStudentTypes,
        },
        gpaTrend: cohort.gpaTrend,
        standingTransitions: cohort.standingTransitions,
        courseRates: cohort.courseRates,
        progress: cohort.progress,
        bachelorEligibility: cohort.bachelorEligibility,
        advising: cohort.advising,
        summaries: cohort.summaries,
        latestRecordAt: staleness.latestRecordAt ? staleness.latestRecordAt.toISOString() : null,
      };
    },

    async getSummaryDetail(
      caller: CurrentAccount,
      summaryId: InsightsSummaryId,
      filters?: InsightsFilterQuery,
    ): Promise<ExpandableSummaryDetail> {
      const scope = await deps.resolveScope(caller, filters);
      const [scopedStudents, allTerms] = await Promise.all([
        deps.findStudentsByUserIds(scope.allowedStudentUserIds),
        deps.findAllTerms(),
      ]);

      const cohort = await evaluateCohort(scopedStudents, scope.filters, allTerms);
      const entry = cohort.summaryDefinitions[summaryId];

      return {
        id: entry.id,
        title: entry.title,
        description: entry.description,
        scope: {
          role: scope.callerRole,
          scopeType: scope.scopeType,
          label: scope.label,
        },
        count: entry.students.length,
        students: entry.students,
      };
    },

    async buildStudentDossier(
      studentUserId: string,
      options?: { targetAcademicTermId?: string | null },
    ): Promise<{
      anonymizedRecord: AnonymizedStudentAcademicRecord;
      rulesContext: StudentRulesContext;
      completedTermsCount: number;
    }> {
      const [students, allTerms, courses] = await Promise.all([
        deps.findStudentsByUserIds([studentUserId]),
        deps.findAllTerms(),
        deps.findCourses(),
      ]);

      const student = students[0];
      if (!student) {
        throw new InsightsAccessError(404, "Student not found.");
      }

      const [
        studentAttempts,
        studentAcademicRecords,
        studentRemovals,
        studentWorkflows,
        openSlotChanges,
        openExtraHours,
      ] = await Promise.all([
        deps.findAttempts([studentUserId]),
        deps.findAcademicCourseRecords([studentUserId]),
        deps.findMandatoryRemovals([studentUserId]),
        deps.findWorkflows([studentUserId]),
        student.profileId ? deps.findOpenSlotChangeRequests([student.profileId]) : [],
        deps.findOpenExtraHoursRequests([studentUserId]),
      ]);

      const now = deps.now();
      const termById = new Map(allTerms.map((t) => [t.id, t]));
      const courseByNorm = new Map(courses.map((c) => [normalizeCourseCode(c.code), c]));

      const targetTerm = selectTargetTerm(
        allTerms,
        options?.targetAcademicTermId,
        student.currentAcademicTermId,
        now,
      );

      const publishedOfferings = targetTerm ? await deps.findPublishedOfferings(targetTerm.id) : [];

      // Distinct completed terms with at least one recorded CourseAttemptResult
      // (excludes the active target term and terms that have not ended yet).
      const completedTermIds = new Set(
        studentAttempts
          .filter((a) => {
            if (effectiveAttemptGrade(a) === null) return false;
            if (targetTerm && a.academicTermId === targetTerm.id) return false;
            const term = termById.get(a.academicTermId);
            if (term && term.endsAt.getTime() > now.getTime()) return false;
            return true;
          })
          .map((a) => a.academicTermId),
      );
      const completedTermsCount = completedTermIds.size;

      // Passed courses across all sources
      const passedCourseCodes = collectPassedCourseCodes(
        student,
        studentAttempts,
        studentAcademicRecords,
      );

      // Completed & expected credit hours
      let completedCreditHours = 0;
      for (const normCode of passedCourseCodes) {
        const credits = getCourseCreditHours(normCode, courseByNorm);
        if (credits !== null && credits > 0) completedCreditHours += credits;
      }
      completedCreditHours = roundTo(completedCreditHours, 1);

      const expectedCreditHours = calculateExpectedCreditHours(
        student.major,
        student.currentSemester,
        courses,
      );

      // Approved mandatory course removals
      const approvedRemovalCodes = new Set(
        studentRemovals
          .filter((r) => r.status === "approved")
          .map((r) => normalizeCourseCode(r.courseCode)),
      );
      const pendingRemovals = studentRemovals.filter((r) => r.status === "pending");

      // Mandatory courses: failed or unattended, not yet passed, and no approved removal
      const mandatoryCodes = new Set<string>();
      for (const rec of studentAcademicRecords) {
        if (rec.status === "failed" || rec.status === "unattended") {
          const norm = normalizeCourseCode(rec.courseCode);
          if (!passedCourseCodes.has(norm) && !approvedRemovalCodes.has(norm)) {
            mandatoryCodes.add(norm);
          }
        }
      }
      for (const attempt of studentAttempts) {
        if (isFailingGrade(effectiveAttemptGrade(attempt))) {
          const norm = normalizeCourseCode(attempt.courseCode);
          if (!passedCourseCodes.has(norm) && !approvedRemovalCodes.has(norm)) {
            mandatoryCodes.add(norm);
          }
        }
      }

      // Term results ordered chronologically (anonymized: no student identifiers)
      const attemptsByTerm = new Map<string, AttemptRecord[]>();
      for (const attempt of studentAttempts) {
        const list = attemptsByTerm.get(attempt.academicTermId) ?? [];
        list.push(attempt);
        attemptsByTerm.set(attempt.academicTermId, list);
      }

      const orderedResultTerms = [...attemptsByTerm.keys()]
        .map((id) => termById.get(id))
        .filter((t): t is TermRecord => Boolean(t))
        .sort(compareTermsChronologically);

      const termResults = orderedResultTerms.map((term) => {
        const termAttempts = [...(attemptsByTerm.get(term.id) ?? [])].sort((a, b) =>
          a.courseCode.localeCompare(b.courseCode),
        );
        const courseEntries = termAttempts.map((attempt) => {
          const normCode = normalizeCourseCode(attempt.courseCode);
          const finalResult = effectiveAttemptGrade(attempt);
          return {
            courseCode: courseByNorm.get(normCode)?.code ?? attempt.courseCode,
            courseName: getCourseDisplayName(normCode, courseByNorm),
            creditHours: getCourseCreditHours(normCode, courseByNorm),
            initialResult: normalizeGrade(attempt.result),
            finalResult,
            makeupCount: attempt.makeups?.length ?? 0,
          };
        });
        const termGpa = calculateWeightedTermGpa(
          courseEntries.map((c) => ({ grade: c.finalResult, creditHours: c.creditHours })),
        );
        return {
          termName: term.name,
          academicYear: term.academicYear,
          season: term.season,
          termGpa,
          courses: courseEntries,
        };
      });

      const cumulativeGpa =
        student.gpa !== null
          ? student.gpa
          : calculateWeightedTermGpa(
              studentAttempts.map((a) => ({
                grade: effectiveAttemptGrade(a),
                creditHours: getCourseCreditHours(normalizeCourseCode(a.courseCode), courseByNorm),
              })),
            );

      // Rules-first academic constraints
      const creditHourAllowance = calculateCreditHourAllowance(
        student.currentSemester,
        student.academicStanding,
      );

      const majorUpper = student.major?.trim().toUpperCase() || null;
      const mergedForBachelor = buildMergedCoursesForBachelorEligibility(
        student,
        studentAttempts,
        studentAcademicRecords,
      );
      const bachelorEligibility = calculateBachelorProjectEligibility(
        majorUpper,
        mergedForBachelor,
      );

      const wfState = resolveStudentWorkflowState({
        student,
        workflows: studentWorkflows,
        openSlotChanges,
        openExtraHours,
        pendingRemovals,
        academicTermId: targetTerm?.id ?? null,
        now,
      });

      // Evaluate remaining required courses & strictly eligible courses for targetTerm
      const publishedOfferingCodes = new Set(
        publishedOfferings
          .filter((offering) => {
            if (!majorUpper || offering.eligibleGroups.length === 0) return true;
            return offering.eligibleGroups.some(
              (group) => !group.major || group.major.trim().toUpperCase() === majorUpper,
            );
          })
          .map((o) => normalizeCourseCode(o.courseCode)),
      );
      const hasPublishedOfferings = publishedOfferings.length > 0;

      const candidateCourses = courses.filter((course) => {
        const normCode = normalizeCourseCode(course.code);
        if (passedCourseCodes.has(normCode)) return false;
        const isMandatory = mandatoryCodes.has(normCode);
        if (majorUpper) {
          const majorMatches =
            course.majors.length === 0 ||
            course.majors.some((m) => m.trim().toUpperCase() === majorUpper);
          if (!majorMatches && !isMandatory) return false;
        }
        return true;
      });

      const remainingRequiredCourses = candidateCourses
        .filter((course) => {
          const normCode = normalizeCourseCode(course.code);
          return course.courseType === "core" || mandatoryCodes.has(normCode);
        })
        .map((course) => {
          const normCode = normalizeCourseCode(course.code);
          const prerequisitesMet = course.prerequisites.every((prereq) =>
            passedCourseCodes.has(normalizeCourseCode(prereq)),
          );
          return {
            code: course.code,
            name: course.name,
            creditHours: course.creditHours,
            offeringSeasons: [...course.offeringSeasons],
            prerequisites: [...course.prerequisites],
            prerequisitesMet,
            isMandatory: mandatoryCodes.has(normCode),
            lowestSemester:
              course.recommendedSemesters.length > 0
                ? Math.min(...course.recommendedSemesters)
                : 99,
          };
        })
        .sort(
          (a, b) =>
            Number(b.isMandatory) - Number(a.isMandatory) ||
            a.lowestSemester - b.lowestSemester ||
            a.code.localeCompare(b.code),
        )
        .map(({ lowestSemester: _ignored, ...rest }) => rest);

      // Eligible courses: NOT passed, ALL prerequisites passed, offering season matches targetTerm,
      // and intersected with published CourseOffering records when published offerings exist.
      const eligibleBySeasonAndPrereqs = candidateCourses.filter((course) => {
        const prerequisitesMet = course.prerequisites.every((prereq) =>
          passedCourseCodes.has(normalizeCourseCode(prereq)),
        );
        if (!prerequisitesMet) return false;
        if (targetTerm && !course.offeringSeasons.includes(targetTerm.season)) {
          return false;
        }
        return true;
      });

      const eligibleCoursesRaw = hasPublishedOfferings
        ? eligibleBySeasonAndPrereqs.filter((course) =>
            publishedOfferingCodes.has(normalizeCourseCode(course.code)),
          )
        : eligibleBySeasonAndPrereqs;

      const eligibleCourses: StudentRulesEligibleCourse[] = eligibleCoursesRaw
        .map((course) => ({
          code: course.code,
          name: course.name,
          creditHours: course.creditHours,
          offeringSeasons: [...course.offeringSeasons],
          isMandatory: mandatoryCodes.has(normalizeCourseCode(course.code)),
        }))
        .sort(
          (a, b) => Number(b.isMandatory) - Number(a.isMandatory) || a.code.localeCompare(b.code),
        );

      const rulesContext: StudentRulesContext = {
        targetTerm: targetTerm
          ? {
              id: targetTerm.id,
              name: targetTerm.name,
              season: targetTerm.season,
              academicYear: targetTerm.academicYear,
            }
          : null,
        creditHourAllowance,
        eligibleCourses,
        bachelorEligibility,
        workflowStatus: wfState.status,
        blockingStep: wfState.blockingStep,
      };

      // Strictly anonymized record: NEVER includes name, studentId, email, userId, or advisor identity.
      const anonymizedRecord: AnonymizedStudentAcademicRecord = {
        studentType: student.studentType,
        major: student.major,
        currentSemester: student.currentSemester,
        academicStanding: student.academicStanding,
        cumulativeGpa,
        advisingReasons: [...student.advisingReasons],
        completedCreditHours,
        expectedCreditHours,
        termResults,
        remainingRequiredCourses,
        rulesContext,
      };

      return {
        anonymizedRecord,
        rulesContext,
        completedTermsCount,
      };
    },
  };
}

export const insightsTrendsService: InsightsTrendsService = createInsightsTrendsService();
