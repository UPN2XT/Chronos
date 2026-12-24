import { Types } from "mongoose";
import { GraduationPlan, ExitExamRequest } from "./model.js";
import { notifyExitExamDecided, notifyGraduationPlanDecided } from "./student-notifications.js";
import {
  createExitExamRequestWithCoordinatorNotice,
  submitGraduationPlanWithCoordinatorNotice,
} from "./coordinator-notifications.js";
import { AcademicCourseRecord } from "../advising/model.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { AcademicTerm } from "../terms/model.js";
import { getAcademicHistory } from "../advising/academic-history-service.js";
import { getStudentProfile, getAccountIdentity } from "../accounts/service.js";
import { calculateCreditHourAllowance } from "../accounts/academic-policy.js";
import { courseService } from "../courses/service.js";
import type {
  CreateGraduationPlanInput,
  UpdateGraduationPlanInput,
  CreateExitExamRequestInput,
  DecideExitExamRequestInput,
  DecideGraduationPlanInput,
  GraduationPlanView,
  GraduationPlanContext,
  GraduationCourse,
  GraduationPlanTermView,
  GraduationPlanListItem,
  ExitExamRequestView,
} from "./contract.js";
import type { AcademicHistory } from "../advising/contract.js";

export class GraduationPlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraduationPlanValidationError";
  }
}

export class GraduationPlanNotFoundError extends Error {
  constructor(message = "Graduation plan not found.") {
    super(message);
    this.name = "GraduationPlanNotFoundError";
  }
}

export class GraduationPlanForbiddenError extends Error {
  constructor(message = "Forbidden.") {
    super(message);
    this.name = "GraduationPlanForbiddenError";
  }
}

/** The authenticated caller, used to enforce draft privacy. */
export interface PlanActor {
  role: string;
  id: string;
}

/**
 * Optional filters for the graduation plan list. A Coordinator
 * can narrow the submitted plans by status, Advisor and submission date range.
 * `search` matches a student ID, an Advisor's name or a university
 * email. Private drafts stay excluded because they are visible only to their
 * creating Advisor.
 */
export interface PlanFilters {
  status?: "draft" | "submitted" | "accepted" | "rejected" | undefined;
  advisorUserId?: string | undefined;
  submittedFrom?: string | undefined;
  submittedTo?: string | undefined;
  search?: string | undefined;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Eligibility. An exit exam may replace exactly one remaining
 * failed course, and only when that course cannot be placed in the next Winter,
 * Spring or Summer term: it is not offered in any of those terms, no term has a
 * valid placement left for it (credit-hour capacity), or an unsatisfied
 * prerequisite is itself not offered within the window.
 */
export interface ExitExamEligibility {
  failedRemainingCourses: GraduationCourse[];
  eligible: boolean;
  blockedReason: string | null;
  unplaceableReasons: string[];
}

/**
 * Terms that are still open, i.e. their `endsAt` is missing (kept for backward
 * compatibility with fixtures that omit it) or has not passed yet.
 */
export function openAcademicTerms<T extends { endsAt?: Date | string | null }>(
  terms: T[],
  now: Date = new Date(),
): T[] {
  return terms.filter((term) => term.endsAt == null || new Date(term.endsAt) >= now);
}

export function computeExitExamEligibility(args: {
  history: AcademicHistory;
  allowedHours: number;
  academicTerms: Array<{ season: string; academicYear: string; endsAt?: Date | string | null }>;
  failedCodes: Iterable<string>;
}): ExitExamEligibility {
  const { history, allowedHours, academicTerms } = args;
  const failedSet = new Set([...args.failedCodes].map((code) => code.toUpperCase()));
  const failedRemainingCourses = history.remainingCourses.filter((course) =>
    failedSet.has(course.code.toUpperCase()),
  );

  if (failedRemainingCourses.length === 0) {
    return {
      failedRemainingCourses,
      eligible: false,
      blockedReason:
        "The student has no failed remaining courses that could be replaced by an exit exam.",
      unplaceableReasons: [],
    };
  }

  if (failedRemainingCourses.length > 1) {
    return {
      failedRemainingCourses,
      eligible: false,
      blockedReason: `The student has ${failedRemainingCourses.length} failed remaining courses; an exit exam can replace exactly one.`,
      unplaceableReasons: [],
    };
  }

  const course = failedRemainingCourses[0]!;
  // The plan can cover at most the next three terms (Winter, Spring, Summer)
  // from the academic term list. Any term present in that list counts as a
  // possible placement target, so a spring-only course is placeable as long as
  // a spring term exists in the list.
  const nextTerms = academicTerms.slice(0, 3);
  const nextSeasons = new Set(nextTerms.map((term) => term.season));
  const nextTermNames = nextTerms.map((term) => `${term.season} ${term.academicYear}`).join(", ");

  const unplaceableReasons: string[] = [];
  if (!course.offeringSeasons.some((season) => nextSeasons.has(season))) {
    unplaceableReasons.push(
      `Course ${course.code} is not offered in any of the next terms (${nextTermNames}).`,
    );
  }
  if (course.creditHours !== null && course.creditHours > allowedHours) {
    unplaceableReasons.push(
      `Course ${course.code} (${course.creditHours} credit hours) exceeds the per-term limit of ${allowedHours} credit hours, so no valid placement remains.`,
    );
  }

  const completedCodes = new Set(history.completedCourses.map((c) => c.code.toUpperCase()));
  const currentCodes = new Set(history.currentCourses.map((c) => c.code.toUpperCase()));
  const remainingByCode = new Map(history.remainingCourses.map((c) => [c.code.toUpperCase(), c]));
  for (const rawPrerequisite of course.prerequisites) {
    const prerequisite = rawPrerequisite.trim().toUpperCase();
    if (completedCodes.has(prerequisite) || currentCodes.has(prerequisite)) continue;
    const prerequisiteCourse = remainingByCode.get(prerequisite);
    if (!prerequisiteCourse) continue;
    if (!prerequisiteCourse.offeringSeasons.some((season) => nextSeasons.has(season))) {
      unplaceableReasons.push(
        `Prerequisite ${prerequisite} of course ${course.code} is also not offered in the next terms, so ${course.code} cannot be scheduled after it.`,
      );
    }
  }

  if (unplaceableReasons.length === 0) {
    return {
      failedRemainingCourses,
      eligible: false,
      blockedReason: `Course ${course.code} can still be placed in the next Winter, Spring or Summer term. Assign it to a term instead of requesting an exit exam.`,
      unplaceableReasons: [],
    };
  }

  return { failedRemainingCourses, eligible: true, blockedReason: null, unplaceableReasons };
}

export function createGraduationPlanService(
  deps = {
    getAcademicHistory,
    getStudentProfile,
    getAccountIdentity,
    getExitExamRequest: async (studentUserId: string, courseCode?: string) => {
      const filter: Record<string, unknown> = { studentUserId, status: "approved" };
      if (courseCode) filter.courseCode = courseCode.toUpperCase();
      return ExitExamRequest.findOne(filter).lean();
    },
    hasFailedCourseRecord: async (studentUserId: string, courseCode: string) => {
      return Boolean(
        await AcademicCourseRecord.exists({
          studentUserId,
          courseCode: courseCode.toUpperCase(),
          status: "failed",
        }),
      );
    },
    getAcademicTerms: async (): Promise<
      Array<{
        _id?: unknown;
        name: string;
        academicYear: string;
        season: "winter" | "spring" | "summer" | string;
        endsAt?: Date | string | null;
      }>
    > => {
      return AcademicTerm.find().sort({ startsAt: 1 }).lean();
    },
    getCourses: courseService.listCourses,
    savePlan: async (
      doc: Record<string, unknown>,
    ): Promise<{
      _id?: unknown;
      status?: "draft" | "submitted" | "accepted" | "rejected" | string;
      submittedAt?: Date | string | null;
      responseNote?: string | null;
      decidedAt?: Date | string | null;
      decidedBy?: string | null;
      createdAt?: Date | string;
      updatedAt?: Date | string;
      [key: string]: unknown;
    }> => {
      const plan = await GraduationPlan.create(doc);
      return plan.toObject();
    },
    findPlanByStudent: async (studentUserId: string) => {
      return GraduationPlan.findOne({ studentUserId }).sort({ updatedAt: -1 }).lean();
    },
    findPlanById: async (
      planId: string,
    ): Promise<{
      _id?: unknown;
      studentUserId: string;
      advisorUserId: string;
      status: "draft" | "submitted" | "accepted" | "rejected" | string;
      terms: Array<{
        termId?: string | null;
        season: "winter" | "spring" | "summer";
        academicYear: string;
        courseCodes: string[];
        totalCreditHours: number;
        maxCreditHours: number;
      }>;
      totalCreditHours: number;
      exitExamCourseCode?: string | null;
      responseNote?: string | null;
      decidedAt?: Date | string | null;
      decidedBy?: string | null;
      createdAt?: Date | string;
      updatedAt?: Date | string;
      [key: string]: unknown;
    } | null> => {
      if (!Types.ObjectId.isValid(planId)) return null;
      return GraduationPlan.findById(planId).lean();
    },
    updatePlanById: async (
      planId: string,
      doc: Record<string, unknown>,
      // A submission is conditional and notifies Coordinators atomically.
      submission?: {
        advisorUserId: string;
        fromStatuses: readonly ("draft" | "rejected")[];
        submittedAt: Date;
      },
    ): Promise<{
      _id?: unknown;
      studentUserId?: string;
      advisorUserId?: string;
      status?: "draft" | "submitted" | "accepted" | "rejected" | string;
      terms?: unknown[];
      totalCreditHours?: number;
      exitExamCourseCode?: string | null;
      approvedCreditHourLimit?: number | null;
      submittedAt?: Date | string | null;
      responseNote?: string | null;
      decidedAt?: Date | string | null;
      decidedBy?: string | null;
      createdAt?: Date | string;
      updatedAt?: Date | string;
      [key: string]: unknown;
    } | null> => {
      if (!Types.ObjectId.isValid(planId)) return null;
      if (submission) return submitGraduationPlanWithCoordinatorNotice(planId, doc, submission);
      return GraduationPlan.findByIdAndUpdate(planId, { $set: doc }, { new: true }).lean();
    },
    deletePlanById: async (planId: string) => {
      if (!Types.ObjectId.isValid(planId)) return null;
      return GraduationPlan.findByIdAndDelete(planId).lean();
    },
    listPlansByFilter: async (filter: Record<string, unknown>) => {
      return GraduationPlan.find(filter).sort({ submittedAt: -1, updatedAt: -1 }).lean();
    },
    // Resolve a search term to Advisor account ids matching
    // the Advisor's name or university email.
    findAdvisorIdsMatchingSearch: async (term: string) => {
      const match = new RegExp(escapeRegExp(term), "i");
      return (
        await AccountIdentity.find({
          role: "advisor",
          $or: [{ name: match }, { email: match }],
        })
          .select("_id")
          .lean()
      ).map((user) => user._id.toString());
    },
    // Resolve a search term to student account ids whose
    // student ID contains the term.
    findStudentUserIdsMatchingSearch: async (term: string) => {
      const match = new RegExp(escapeRegExp(term), "i");
      return (await StudentProfile.find({ studentId: match }).select("userId").lean()).map(
        (profile) => profile.userId,
      );
    },
    // Failed-attempt and exit-exam request storage.
    listFailedCourseCodes: async (studentUserId: string) => {
      return AcademicCourseRecord.distinct("courseCode", {
        studentUserId,
        status: "failed",
      });
    },
    findLatestExitExamRequest: async (studentUserId: string) => {
      return ExitExamRequest.findOne({ studentUserId })
        .sort({ createdAt: -1, updatedAt: -1 })
        .lean();
    },
    findPendingExitExamRequest: async (studentUserId: string, courseCode: string) => {
      return ExitExamRequest.findOne({
        studentUserId,
        courseCode: courseCode.toUpperCase(),
        status: "pending",
      }).lean();
    },
    saveExitExamRequest: async (
      doc: Record<string, unknown>,
    ): Promise<{ _id?: unknown; createdAt?: Date | string; updatedAt?: Date | string }> => {
      // The pending request and its Coordinator notifications commit together.
      return createExitExamRequestWithCoordinatorNotice(doc);
    },
    listExitExamRequestsByStudent: async (studentUserId: string) => {
      return ExitExamRequest.find({ studentUserId }).sort({ createdAt: -1, updatedAt: -1 }).lean();
    },
    // Coordinator decision on a pending exit-exam request.
    findExitExamRequestById: async (requestId: string) => {
      if (!Types.ObjectId.isValid(requestId)) return null;
      return ExitExamRequest.findById(requestId).lean();
    },
    // Coordinator decision on a submitted graduation plan.
    // Conditional on the submitted status so two Coordinators cannot both
    // decide the same plan.
    decidePlanById: async (planId: string, doc: Record<string, unknown>) => {
      if (!Types.ObjectId.isValid(planId)) return null;
      // The conditional decision and the student's notification commit together.
      return GraduationPlan.db.transaction(async (session) => {
        const updated = await GraduationPlan.findOneAndUpdate(
          { _id: planId, status: "submitted" },
          { $set: doc },
          { returnDocument: "after", session },
        ).lean();
        if (updated) await notifyGraduationPlanDecided(updated, session);
        return updated;
      });
    },
    decideExitExamRequest: async (
      requestId: string,
      studentUserId: string,
      doc: Record<string, unknown>,
    ) => {
      if (!Types.ObjectId.isValid(requestId)) return null;
      // Conditional on the pending status so two Coordinators cannot both decide
      // the same request; scoped to the student so a foreign request id cannot
      // be decided through another student's route.
      return ExitExamRequest.db.transaction(async (session) => {
        const updated = await ExitExamRequest.findOneAndUpdate(
          { _id: requestId, studentUserId, status: "pending" },
          { $set: doc },
          { returnDocument: "after", session },
        ).lean();
        // Notify the request's own student in the decision transaction.
        if (updated) await notifyExitExamDecided(updated, session);
        return updated;
      });
    },
  },
) {
  // isDraft relaxes the completeness rules so an unfinished
  // plan can be saved as a private draft. Term-level rules (offered season,
  // credit-hour limit, prerequisite ordering among assigned courses) still apply.
  async function validateAndComputeTerms(
    input: CreateGraduationPlanInput,
    studentUserId: string,
    isDraft = false,
  ) {
    const [identity, profile, history] = await Promise.all([
      deps.getAccountIdentity(studentUserId),
      deps.getStudentProfile(studentUserId),
      deps.getAcademicHistory(studentUserId),
    ]);

    if (!identity || identity.role !== "advising-student" || !profile) {
      throw new GraduationPlanNotFoundError("Student not found or is not an advising student.");
    }
    if (!history) {
      throw new GraduationPlanValidationError("Student academic history could not be retrieved.");
    }

    // 1. Credit-hour allowance
    const allowance = calculateCreditHourAllowance(
      profile.currentSemester,
      profile.academicStanding,
    );
    const standardAllowedHours = allowance?.allowedHours ?? 24;
    const effectiveMaxHours = input.approvedCreditHourLimit ?? standardAllowedHours;

    if (input.approvedCreditHourLimit !== undefined && input.approvedCreditHourLimit !== null) {
      if (input.approvedCreditHourLimit > 34 || input.approvedCreditHourLimit < 1) {
        throw new GraduationPlanValidationError(
          "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
        );
      }
    }
    if (effectiveMaxHours > 34) {
      throw new GraduationPlanValidationError(
        "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
      );
    }
    if (
      profile.academicStanding === "probation" &&
      !input.approvedCreditHourLimit &&
      effectiveMaxHours > standardAllowedHours
    ) {
      throw new GraduationPlanValidationError(
        "Probation students cannot exceed their reduced credit-hour allowance without explicit approval.",
      );
    }

    // Map remaining courses
    const remainingCourseMap = new Map<string, GraduationCourse>(
      history.remainingCourses.map((c) => [c.code.toUpperCase(), c]),
    );
    const completedCodes = new Set<string>(
      history.completedCourses.map((c) => c.code.toUpperCase()),
    );
    const currentCodes = new Set<string>(history.currentCourses.map((c) => c.code.toUpperCase()));

    // 2. Exit exam check
    let exitExamCourseCode = input.exitExamCourseCode?.trim().toUpperCase() ?? null;
    let approvedExitExam: { courseCode: string; reason: string; decidedAt?: Date | null } | null =
      null;

    if (exitExamCourseCode) {
      const exitReq = await deps.getExitExamRequest(studentUserId, exitExamCourseCode);
      if (!exitReq || exitReq.status !== "approved") {
        throw new GraduationPlanValidationError(
          `Course ${exitExamCourseCode} does not have an approved exit-exam request.`,
        );
      }
      const hasFailed = await deps.hasFailedCourseRecord(studentUserId, exitExamCourseCode);
      if (!hasFailed) {
        throw new GraduationPlanValidationError(
          `Course ${exitExamCourseCode} cannot be replaced by an exit exam because it has no recorded failed attempt.`,
        );
      }
      if (!remainingCourseMap.has(exitExamCourseCode)) {
        throw new GraduationPlanValidationError(
          `Course ${exitExamCourseCode} is not among the student's remaining courses.`,
        );
      }
      approvedExitExam = {
        courseCode: exitReq.courseCode,
        reason: exitReq.reason,
        decidedAt: exitReq.decidedAt ?? null,
      };
    } else {
      // Check if there is an approved exit exam for this student that covers a single failed course
      const generalExitReq = await deps.getExitExamRequest(studentUserId);
      if (generalExitReq && remainingCourseMap.has(generalExitReq.courseCode.toUpperCase())) {
        const hasFailed = await deps.hasFailedCourseRecord(
          studentUserId,
          generalExitReq.courseCode.toUpperCase(),
        );
        if (hasFailed) {
          exitExamCourseCode = generalExitReq.courseCode.toUpperCase();
          approvedExitExam = {
            courseCode: generalExitReq.courseCode,
            reason: generalExitReq.reason,
            decidedAt: generalExitReq.decidedAt ?? null,
          };
        }
      }
    }

    // 3. Process terms and assigned courses
    const assignedCourseCodes = new Set<string>();
    const termCourseMap = new Map<number, Set<string>>();
    const computedTerms: GraduationPlanTermView[] = [];

    for (let i = 0; i < input.terms.length; i++) {
      const termInput = input.terms[i]!;
      const termCourses: GraduationCourse[] = [];
      const termSet = new Set<string>();
      termCourseMap.set(i, termSet);

      let termHours = 0;

      for (const rawCode of termInput.courseCodes) {
        const code = rawCode.trim().toUpperCase();

        if (exitExamCourseCode && code === exitExamCourseCode) {
          throw new GraduationPlanValidationError(
            `Course ${code} is covered by an approved exit exam and must not be assigned to a term.`,
          );
        }

        const course = remainingCourseMap.get(code);
        if (!course) {
          if (completedCodes.has(code)) {
            throw new GraduationPlanValidationError(
              `Course ${code} is already completed by this student.`,
            );
          }
          if (currentCodes.has(code)) {
            throw new GraduationPlanValidationError(
              `Course ${code} is already being taken in the current semester.`,
            );
          }
          throw new GraduationPlanValidationError(
            `Course ${code} is not among the remaining courses for this student's curriculum.`,
          );
        }

        if (assignedCourseCodes.has(code)) {
          throw new GraduationPlanValidationError(
            `Course ${code} is assigned more than once in the graduation plan.`,
          );
        }

        // Offering season check
        if (!course.offeringSeasons.includes(termInput.season)) {
          throw new GraduationPlanValidationError(
            `Course ${code} (${course.name}) is not offered in ${termInput.season} term (offered in: ${course.offeringSeasons.join(", ")}).`,
          );
        }

        assignedCourseCodes.add(code);
        termSet.add(code);
        termCourses.push(course);
        termHours += course.creditHours ?? 0;
      }

      // Term credit-hour check
      if (termHours > effectiveMaxHours) {
        throw new GraduationPlanValidationError(
          `Term ${termInput.season} ${termInput.academicYear} total credit hours (${termHours} hrs) exceeds the limit of ${effectiveMaxHours} credit hours.`,
        );
      }

      computedTerms.push({
        termId: termInput.termId ?? null,
        season: termInput.season,
        academicYear: termInput.academicYear,
        courses: termCourses,
        totalCreditHours: termHours,
        maxCreditHours: effectiveMaxHours,
      });
    }

    // 4. Prerequisite Order Check
    for (let i = 0; i < input.terms.length; i++) {
      const termInput = input.terms[i]!;
      for (const rawCode of termInput.courseCodes) {
        const code = rawCode.trim().toUpperCase();
        const course = remainingCourseMap.get(code)!;

        for (const rawPrereq of course.prerequisites) {
          const prereq = rawPrereq.trim().toUpperCase();

          // Satisfied if already completed or currently taking
          if (completedCodes.has(prereq) || currentCodes.has(prereq)) {
            continue;
          }

          // Check if assigned in an earlier term
          let satisfiedInEarlierTerm = false;
          let assignedInSameTerm = false;
          let assignedInLaterTerm = false;

          for (let j = 0; j < input.terms.length; j++) {
            const earlierTermSet = termCourseMap.get(j);
            if (earlierTermSet?.has(prereq)) {
              if (j < i) {
                satisfiedInEarlierTerm = true;
              } else if (j === i) {
                assignedInSameTerm = true;
              } else {
                assignedInLaterTerm = true;
              }
              break;
            }
          }

          if (satisfiedInEarlierTerm) {
            continue;
          }

          if (assignedInSameTerm) {
            throw new GraduationPlanValidationError(
              `Prerequisite violation: Course ${code} cannot be taken in the same term as its prerequisite ${prereq}.`,
            );
          }
          if (assignedInLaterTerm) {
            throw new GraduationPlanValidationError(
              `Prerequisite violation: Course ${code} is scheduled before its prerequisite ${prereq}.`,
            );
          }

          // The prerequisite is neither completed, currently taken, nor assigned to
          // any term yet. A private draft may still be saved and the prerequisite can
          // be scheduled later.
          if (isDraft) {
            continue;
          }

          throw new GraduationPlanValidationError(
            `Prerequisite violation: Course ${code} requires prerequisite ${prereq}, which has not been completed or scheduled in an earlier term.`,
          );
        }
      }
    }

    // 5. Check that EVERY remaining course is assigned (unless covered by approved exit exam).
    // A private draft may be saved while unfinished, so this completeness rule is
    // skipped when isDraft is true.
    if (!isDraft) {
      for (const [code, course] of remainingCourseMap.entries()) {
        if (assignedCourseCodes.has(code)) continue;

        if (exitExamCourseCode && code === exitExamCourseCode) {
          // Replaced by approved exit exam
          continue;
        }

        throw new GraduationPlanValidationError(
          `Every remaining course must be assigned. Course ${code} (${course.name}) was not assigned to any term.`,
        );
      }
    }

    const totalPlanHours = computedTerms.reduce((sum, term) => sum + term.totalCreditHours, 0);

    return {
      identity,
      profile,
      history,
      computedTerms,
      totalPlanHours,
      exitExamCourseCode,
      effectiveMaxHours,
      approvedExitExam,
    };
  }

  async function createPlan(
    advisorUserId: string,
    input: CreateGraduationPlanInput,
  ): Promise<GraduationPlanView> {
    if (!Types.ObjectId.isValid(input.studentUserId)) {
      throw new GraduationPlanValidationError("Invalid student identifier format.");
    }

    const advisor = await deps.getAccountIdentity(advisorUserId);
    if (!advisor || advisor.role !== "advisor") {
      throw new GraduationPlanValidationError(
        "Only advisors are authorized to create graduation plans.",
      );
    }

    const { computedTerms, totalPlanHours, exitExamCourseCode, history } =
      await validateAndComputeTerms(input, input.studentUserId, input.isDraft === true);

    const termRecords = computedTerms.map((t) => ({
      termId: t.termId,
      season: t.season,
      academicYear: t.academicYear,
      courseCodes: t.courses.map((c) => c.code),
      totalCreditHours: t.totalCreditHours,
      maxCreditHours: t.maxCreditHours,
    }));

    const saved = await deps.savePlan({
      studentUserId: input.studentUserId,
      advisorUserId,
      status: "draft",
      terms: termRecords,
      totalCreditHours: totalPlanHours,
      exitExamCourseCode: exitExamCourseCode ?? null,
      approvedCreditHourLimit: input.approvedCreditHourLimit ?? null,
      submittedAt: null,
      responseNote: null,
      decidedAt: null,
      decidedBy: null,
    });

    const exitCourse = exitExamCourseCode
      ? (history.remainingCourses.find((c) => c.code.toUpperCase() === exitExamCourseCode) ?? null)
      : null;

    return {
      id: saved._id?.toString() ?? "new",
      studentUserId: input.studentUserId,
      advisorUserId,
      status: (saved.status as "draft" | "submitted" | "accepted" | "rejected") ?? "draft",
      terms: computedTerms,
      totalCreditHours: totalPlanHours,
      exitExamCourseCode: exitExamCourseCode ?? null,
      exitExamCourse: exitCourse,
      responseNote: typeof saved.responseNote === "string" ? saved.responseNote : null,
      submittedAt: saved.submittedAt ? new Date(saved.submittedAt).toISOString() : null,
      decidedAt: saved.decidedAt ? new Date(saved.decidedAt).toISOString() : null,
      decidedBy: typeof saved.decidedBy === "string" ? saved.decidedBy : null,
      createdAt: saved.createdAt
        ? new Date(saved.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: saved.updatedAt
        ? new Date(saved.updatedAt).toISOString()
        : new Date().toISOString(),
    };
  }

  async function updatePlan(
    advisorUserId: string,
    planId: string,
    input: UpdateGraduationPlanInput,
  ): Promise<GraduationPlanView> {
    if (!Types.ObjectId.isValid(planId)) {
      throw new GraduationPlanValidationError("Invalid graduation plan identifier format.");
    }

    const advisor = await deps.getAccountIdentity(advisorUserId);
    if (!advisor || advisor.role !== "advisor") {
      throw new GraduationPlanForbiddenError(
        "Only advisors are authorized to update graduation plans.",
      );
    }

    const existingPlan = await deps.findPlanById(planId);
    if (!existingPlan) {
      throw new GraduationPlanNotFoundError("Graduation plan not found.");
    }

    if (existingPlan.advisorUserId !== advisorUserId) {
      throw new GraduationPlanForbiddenError(
        "You can only update graduation plans that you created.",
      );
    }

    // A rejected plan is back with its creating Advisor as a
    // private draft that can be corrected, so it updates like any other draft.
    if (existingPlan.status !== "draft" && existingPlan.status !== "rejected") {
      throw new GraduationPlanValidationError("A submitted plan cannot be updated.");
    }

    const { computedTerms, totalPlanHours, exitExamCourseCode, history } =
      await validateAndComputeTerms(
        {
          studentUserId: existingPlan.studentUserId,
          terms: input.terms,
          exitExamCourseCode: input.exitExamCourseCode,
          approvedCreditHourLimit: input.approvedCreditHourLimit,
        },
        existingPlan.studentUserId,
        input.isDraft === true,
      );

    const termRecords = computedTerms.map((t) => ({
      termId: t.termId,
      season: t.season,
      academicYear: t.academicYear,
      courseCodes: t.courses.map((c) => c.code),
      totalCreditHours: t.totalCreditHours,
      maxCreditHours: t.maxCreditHours,
    }));

    const updated = await deps.updatePlanById(planId, {
      // Correcting a rejected plan starts a fresh decision cycle.
      status: "draft",
      terms: termRecords,
      totalCreditHours: totalPlanHours,
      exitExamCourseCode: exitExamCourseCode ?? null,
      approvedCreditHourLimit: input.approvedCreditHourLimit ?? null,
      submittedAt: null,
      responseNote: null,
      decidedAt: null,
      decidedBy: null,
      updatedAt: new Date(),
    });

    if (!updated) {
      throw new GraduationPlanNotFoundError("Graduation plan could not be updated.");
    }

    const exitCourse = exitExamCourseCode
      ? (history.remainingCourses.find((c) => c.code.toUpperCase() === exitExamCourseCode) ?? null)
      : null;

    return {
      id: planId,
      studentUserId: existingPlan.studentUserId,
      advisorUserId,
      status: "draft",
      terms: computedTerms,
      totalCreditHours: totalPlanHours,
      exitExamCourseCode: exitExamCourseCode ?? null,
      exitExamCourse: exitCourse,
      responseNote: typeof updated.responseNote === "string" ? updated.responseNote : null,
      submittedAt: updated.submittedAt ? new Date(updated.submittedAt).toISOString() : null,
      decidedAt: updated.decidedAt ? new Date(updated.decidedAt).toISOString() : null,
      decidedBy: typeof updated.decidedBy === "string" ? updated.decidedBy : null,
      createdAt: updated.createdAt
        ? new Date(updated.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: updated.updatedAt
        ? new Date(updated.updatedAt).toISOString()
        : new Date().toISOString(),
    };
  }

  async function getPlanContext(
    studentUserId: string,
    actor: PlanActor,
  ): Promise<GraduationPlanContext> {
    if (!Types.ObjectId.isValid(studentUserId)) {
      throw new GraduationPlanValidationError("Invalid student identifier format.");
    }

    const [
      identity,
      profile,
      history,
      existingPlanDoc,
      academicTerms,
      failedCodes,
      latestRequestDoc,
    ] = await Promise.all([
      deps.getAccountIdentity(studentUserId),
      deps.getStudentProfile(studentUserId),
      deps.getAcademicHistory(studentUserId),
      deps.findPlanByStudent(studentUserId),
      deps.getAcademicTerms(),
      // Failed attempts and the latest exit-exam request.
      deps.listFailedCourseCodes(studentUserId),
      deps.findLatestExitExamRequest(studentUserId),
    ]);

    if (!identity || identity.role !== "advising-student" || !profile) {
      throw new GraduationPlanNotFoundError("Student not found or is not an advising student.");
    }
    if (!history) {
      throw new GraduationPlanValidationError("Student academic history could not be retrieved.");
    }

    const allowance = calculateCreditHourAllowance(
      profile.currentSemester,
      profile.academicStanding,
    );
    const standardCreditHours = allowance?.standardHours ?? 24;
    const allowedCreditHours = allowance?.allowedHours ?? 24;
    const reductionPercent = allowance?.reductionPercent ?? 0;

    const exitReq = await deps.getExitExamRequest(studentUserId);
    const approvedExitExam =
      exitReq && exitReq.status === "approved"
        ? {
            courseCode: exitReq.courseCode,
            reason: exitReq.reason,
            decidedAt: exitReq.decidedAt ? new Date(exitReq.decidedAt).toISOString() : null,
          }
        : null;

    let existingPlan: GraduationPlanView | null = null;
    const allCourses = existingPlanDoc || latestRequestDoc ? await deps.getCourses() : [];
    const courseMap = new Map(allCourses.map((c) => [c.code.toUpperCase(), c]));
    if (existingPlanDoc) {
      existingPlan = {
        id: existingPlanDoc._id?.toString() ?? "",
        studentUserId: existingPlanDoc.studentUserId,
        advisorUserId: existingPlanDoc.advisorUserId,
        status: existingPlanDoc.status as "draft" | "submitted" | "accepted" | "rejected",
        terms: existingPlanDoc.terms.map(
          (t: {
            termId?: string | null;
            season: "winter" | "spring" | "summer";
            academicYear: string;
            courseCodes: string[];
            totalCreditHours: number;
            maxCreditHours: number;
          }) => ({
            termId: t.termId ?? null,
            season: t.season,
            academicYear: t.academicYear,
            courses: t.courseCodes.map((cCode) => {
              const course = courseMap.get(cCode.toUpperCase());
              return {
                code: cCode,
                name: course?.name ?? cCode,
                creditHours: course?.creditHours ?? null,
                prerequisites: course?.prerequisites ?? [],
                offeringSeasons: course?.offeringSeasons ?? [],
              };
            }),
            totalCreditHours: t.totalCreditHours,
            maxCreditHours: t.maxCreditHours,
          }),
        ),
        totalCreditHours: existingPlanDoc.totalCreditHours,
        exitExamCourseCode: existingPlanDoc.exitExamCourseCode ?? null,
        exitExamCourse: existingPlanDoc.exitExamCourseCode
          ? (() => {
              const c = courseMap.get(existingPlanDoc.exitExamCourseCode.toUpperCase());
              return c
                ? {
                    code: c.code,
                    name: c.name,
                    creditHours: c.creditHours ?? null,
                    prerequisites: c.prerequisites,
                    offeringSeasons: c.offeringSeasons,
                  }
                : null;
            })()
          : null,
        responseNote: existingPlanDoc.responseNote ?? null,
        submittedAt: existingPlanDoc.submittedAt
          ? new Date(existingPlanDoc.submittedAt).toISOString()
          : null,
        decidedAt: existingPlanDoc.decidedAt
          ? new Date(existingPlanDoc.decidedAt).toISOString()
          : null,
        decidedBy: existingPlanDoc.decidedBy ?? null,
        createdAt: new Date(existingPlanDoc.createdAt).toISOString(),
        updatedAt: new Date(existingPlanDoc.updatedAt).toISOString(),
      };
    }

    // A private draft is visible only to the advisor who created it.
    // It stays hidden from Coordinators, the student and other Advisors until submitted.
    if (
      existingPlan &&
      existingPlan.status === "draft" &&
      !(actor.role === "advisor" && actor.id === existingPlan.advisorUserId)
    ) {
      existingPlan = null;
    }

    // The plan becomes visible to the advising student only
    // after Coordinator acceptance. Draft, submitted and rejected plans stay
    // hidden from the student — a rejection returns the plan to its creating
    // Advisor as a private draft that can be corrected and resubmitted.
    if (existingPlan && actor.role === "advising-student" && existingPlan.status !== "accepted") {
      existingPlan = null;
    }

    // Expose the failed remaining courses, exit-exam eligibility
    // and the student's latest exit-exam request so an Advisor can request an
    // exit exam for the one failed course that cannot be placed.
    const exitExamEligibility = computeExitExamEligibility({
      history,
      allowedHours: allowedCreditHours,
      academicTerms,
      failedCodes,
    });

    let exitExamRequest: ExitExamRequestView | null = null;
    if (latestRequestDoc) {
      const requestCourse = courseMap.get(latestRequestDoc.courseCode.toUpperCase());
      exitExamRequest = {
        id: latestRequestDoc._id?.toString() ?? "",
        studentUserId: latestRequestDoc.studentUserId,
        advisorUserId: latestRequestDoc.advisorUserId,
        courseCode: latestRequestDoc.courseCode,
        course: requestCourse
          ? {
              code: requestCourse.code,
              name: requestCourse.name,
              creditHours: requestCourse.creditHours ?? null,
              prerequisites: requestCourse.prerequisites,
              offeringSeasons: requestCourse.offeringSeasons,
            }
          : null,
        status: latestRequestDoc.status as "pending" | "approved" | "rejected",
        reason: latestRequestDoc.reason,
        responseNote:
          typeof latestRequestDoc.responseNote === "string" ? latestRequestDoc.responseNote : null,
        createdAt: new Date(latestRequestDoc.createdAt).toISOString(),
        decidedAt: latestRequestDoc.decidedAt
          ? new Date(latestRequestDoc.decidedAt).toISOString()
          : null,
        decidedBy:
          typeof latestRequestDoc.decidedBy === "string" ? latestRequestDoc.decidedBy : null,
      };
    }

    // Every term in the academic term list is offered as a placement target so
    // the UI defaults mirror the terms an advisor can actually plan against.
    const availableTerms = academicTerms.map((t) => ({
      id: t._id?.toString(),
      name: t.name,
      academicYear: t.academicYear,
      season: t.season as "winter" | "spring" | "summer",
    }));

    return {
      student: {
        id: identity.id,
        fullName: identity.fullName,
        studentId: profile.studentId,
        advisor: history.student.advisor,
        major: profile.major ?? null,
        gpa: profile.gpa ?? null,
        completedHours: history.student.completedHours,
        currentSemester: profile.currentSemester,
        academicStanding: profile.academicStanding ?? null,
        standardCreditHours,
        allowedCreditHours,
        reductionPercent,
      },
      remainingCourses: history.remainingCourses,
      completedCourses: history.completedCourses,
      currentCourses: history.currentCourses,
      approvedExitExam,
      failedRemainingCourses: exitExamEligibility.failedRemainingCourses,
      exitExamEligibility: {
        eligible: exitExamEligibility.eligible,
        blockedReason: exitExamEligibility.blockedReason,
        unplaceableReasons: exitExamEligibility.unplaceableReasons,
      },
      exitExamRequest,
      approvedCreditHourLimit: null,
      existingPlan,
      availableTerms,
    };
  }

  async function getPlan(
    studentUserId: string,
    actor: PlanActor,
  ): Promise<GraduationPlanView | null> {
    const context = await getPlanContext(studentUserId, actor);
    return context.existingPlan;
  }

  // List the graduation plans visible to the caller. An Advisor
  // sees every plan they created, private drafts included. A Coordinator sees
  // every submitted, accepted or rejected plan from all advisors. Private drafts
  // remain visible only to their creating Advisor.
  async function listPlans(
    actor: PlanActor,
    filters: PlanFilters = {},
  ): Promise<GraduationPlanListItem[]> {
    let filter: Record<string, unknown>;
    if (actor.role === "advisor") {
      // An advisor sees every plan they created, including private drafts.
      filter = { advisorUserId: actor.id };
    } else if (actor.role === "coordinator") {
      // A coordinator only ever sees submitted or decided plans; private
      // drafts stay hidden.
      filter = { status: { $in: ["submitted", "accepted", "rejected"] } };
    } else {
      throw new GraduationPlanForbiddenError(
        "Only advisors and coordinators can view graduation plans.",
      );
    }

    // Optional filters, combined with AND semantics on top of
    // the role-based visibility above.
    if (filters.status) {
      if (actor.role === "coordinator") {
        // Keep the draft exclusion intact: only a non-draft status can match.
        filter.status = filters.status === "draft" ? { $in: [] } : { $in: [filters.status] };
      } else {
        filter.status = filters.status;
      }
    }

    if (actor.role === "coordinator" && filters.advisorUserId) {
      filter.advisorUserId = filters.advisorUserId;
    }

    // A Coordinator searches the submitted plans by student
    // ID, Advisor name or university email. The term is resolved to account ids and
    // applied with OR semantics inside the search, AND semantics with the
    // other filters.
    if (actor.role === "coordinator" && filters.search?.trim()) {
      const [advisorIds, studentUserIds] = await Promise.all([
        deps.findAdvisorIdsMatchingSearch(filters.search.trim()),
        deps.findStudentUserIdsMatchingSearch(filters.search.trim()),
      ]);
      if (advisorIds.length === 0 && studentUserIds.length === 0) {
        return [];
      }
      filter.$or = [
        ...(advisorIds.length > 0 ? [{ advisorUserId: { $in: advisorIds } }] : []),
        ...(studentUserIds.length > 0 ? [{ studentUserId: { $in: studentUserIds } }] : []),
      ];
    }

    const submittedAt: Record<string, unknown> = {};
    if (filters.submittedFrom) {
      const from = new Date(filters.submittedFrom);
      if (!Number.isNaN(from.getTime())) submittedAt.$gte = from;
    }
    if (filters.submittedTo) {
      const to = new Date(filters.submittedTo);
      if (!Number.isNaN(to.getTime())) submittedAt.$lte = to;
    }
    if (Object.keys(submittedAt).length > 0) {
      filter.submittedAt = submittedAt;
    }

    const docs = await deps.listPlansByFilter(filter);
    const studentCache = new Map<string, { fullName: string; studentId: string | null }>();
    const advisorNameCache = new Map<string, string | null>();

    const items: GraduationPlanListItem[] = [];
    for (const doc of docs) {
      let student = studentCache.get(doc.studentUserId);
      if (!student) {
        const [identity, profile] = await Promise.all([
          deps.getAccountIdentity(doc.studentUserId),
          deps.getStudentProfile(doc.studentUserId),
        ]);
        student = {
          fullName: identity?.fullName ?? "Unknown student",
          studentId: typeof profile?.studentId === "string" ? profile.studentId : null,
        };
        studentCache.set(doc.studentUserId, student);
      }

      let advisorName: string | null = null;
      if (actor.role === "coordinator") {
        if (!advisorNameCache.has(doc.advisorUserId)) {
          advisorNameCache.set(
            doc.advisorUserId,
            (await deps.getAccountIdentity(doc.advisorUserId))?.fullName ?? null,
          );
        }
        advisorName = advisorNameCache.get(doc.advisorUserId) ?? null;
      }

      items.push({
        id: doc._id?.toString() ?? "",
        studentUserId: doc.studentUserId,
        student,
        advisorUserId: doc.advisorUserId,
        advisorName,
        status: doc.status as "draft" | "submitted" | "accepted" | "rejected",
        totalCreditHours: doc.totalCreditHours,
        termCount: Array.isArray(doc.terms) ? doc.terms.length : 0,
        exitExamCourseCode: doc.exitExamCourseCode ?? null,
        responseNote: typeof doc.responseNote === "string" ? doc.responseNote : null,
        submittedAt: doc.submittedAt ? new Date(doc.submittedAt).toISOString() : null,
        decidedAt: doc.decidedAt ? new Date(doc.decidedAt).toISOString() : null,
        updatedAt: new Date(doc.updatedAt).toISOString(),
      });
    }

    return items;
  }

  async function deletePlan(
    advisorUserId: string,
    planId: string,
  ): Promise<{ message: string; id: string }> {
    if (!Types.ObjectId.isValid(planId)) {
      throw new GraduationPlanValidationError("Invalid graduation plan identifier format.");
    }

    const advisor = await deps.getAccountIdentity(advisorUserId);
    if (!advisor || advisor.role !== "advisor") {
      throw new GraduationPlanForbiddenError(
        "Only advisors are authorized to delete graduation plans.",
      );
    }

    const existingPlan = await deps.findPlanById(planId);
    if (!existingPlan) {
      throw new GraduationPlanNotFoundError("Graduation plan not found.");
    }

    if (existingPlan.advisorUserId !== advisorUserId) {
      throw new GraduationPlanForbiddenError(
        "You can only delete graduation plans that you created.",
      );
    }

    // A rejected plan is a private draft again and can be
    // deleted like any other draft.
    if (existingPlan.status !== "draft" && existingPlan.status !== "rejected") {
      throw new GraduationPlanValidationError("A submitted plan cannot be deleted.");
    }

    await deps.deletePlanById(planId);

    return {
      message: "Graduation plan deleted successfully.",
      id: planId,
    };
  }

  // Submit a finalized graduation plan for the Coordinator's
  // decision. Submission is allowed only when every remaining course is assigned
  // to the next Winter, Spring or Summer term, or when the only unassigned failed
  // course has an approved exit-exam request. The plan becomes read-only (status
  // "submitted") while awaiting the Coordinator's decision.
  async function submitPlan(advisorUserId: string, planId: string): Promise<GraduationPlanView> {
    if (!Types.ObjectId.isValid(planId)) {
      throw new GraduationPlanValidationError("Invalid graduation plan identifier format.");
    }

    const advisor = await deps.getAccountIdentity(advisorUserId);
    if (!advisor || advisor.role !== "advisor") {
      throw new GraduationPlanForbiddenError(
        "Only advisors are authorized to submit graduation plans.",
      );
    }

    const existingPlan = await deps.findPlanById(planId);
    if (!existingPlan) {
      throw new GraduationPlanNotFoundError("Graduation plan not found.");
    }

    if (existingPlan.advisorUserId !== advisorUserId) {
      throw new GraduationPlanForbiddenError(
        "You can only submit graduation plans that you created.",
      );
    }

    // A rejected plan behaves as a private draft again, so
    // the creating Advisor may correct it and resubmit it (or resubmit it
    // unchanged).
    if (existingPlan.status !== "draft" && existingPlan.status !== "rejected") {
      throw new GraduationPlanValidationError(
        "Only a draft plan can be submitted. A submitted plan is awaiting the Coordinator's decision.",
      );
    }

    // Re-run the full (non-draft) academic validation so the completeness rule
    // holds at submission time: every remaining course must be assigned, or the
    // only unassigned failed course must have an approved exit-exam request.
    const { computedTerms, totalPlanHours, exitExamCourseCode, history } =
      await validateAndComputeTerms(
        {
          studentUserId: existingPlan.studentUserId,
          terms: existingPlan.terms.map((t) => ({
            termId: t.termId ?? null,
            season: t.season,
            academicYear: t.academicYear,
            courseCodes: t.courseCodes,
          })),
          exitExamCourseCode: existingPlan.exitExamCourseCode ?? null,
          approvedCreditHourLimit: (existingPlan.approvedCreditHourLimit as number | null) ?? null,
        },
        existingPlan.studentUserId,
        false,
      );

    const termRecords = computedTerms.map((t) => ({
      termId: t.termId,
      season: t.season,
      academicYear: t.academicYear,
      courseCodes: t.courses.map((c) => c.code),
      totalCreditHours: t.totalCreditHours,
      maxCreditHours: t.maxCreditHours,
    }));

    const submittedAt = new Date();
    const updated = await deps.updatePlanById(
      planId,
      {
        status: "submitted",
        terms: termRecords,
        totalCreditHours: totalPlanHours,
        exitExamCourseCode: exitExamCourseCode ?? null,
        submittedAt,
        // A resubmission starts a fresh decision cycle.
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        updatedAt: new Date(),
      },
      { advisorUserId, fromStatuses: ["draft", "rejected"], submittedAt },
    );

    if (!updated) {
      throw new GraduationPlanValidationError(
        "The graduation plan changed before it could be submitted. Reload it and try again.",
      );
    }

    const exitCourse = exitExamCourseCode
      ? (history.remainingCourses.find((c) => c.code.toUpperCase() === exitExamCourseCode) ?? null)
      : null;

    return {
      id: planId,
      studentUserId: existingPlan.studentUserId,
      advisorUserId,
      status: "submitted",
      terms: computedTerms,
      totalCreditHours: totalPlanHours,
      exitExamCourseCode: exitExamCourseCode ?? null,
      exitExamCourse: exitCourse,
      responseNote: typeof updated.responseNote === "string" ? updated.responseNote : null,
      submittedAt: updated.submittedAt ? new Date(updated.submittedAt).toISOString() : null,
      decidedAt: updated.decidedAt ? new Date(updated.decidedAt).toISOString() : null,
      decidedBy: typeof updated.decidedBy === "string" ? updated.decidedBy : null,
      createdAt: updated.createdAt
        ? new Date(updated.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: updated.updatedAt
        ? new Date(updated.updatedAt).toISOString()
        : new Date().toISOString(),
    };
  }

  // An Advisor requests an exit exam for an advising student
  // who has exactly one remaining failed course that cannot be repeated before
  // graduation. The request identifies the course and explains why it cannot be
  // placed in the next Winter, Spring or Summer term. It stays pending until the
  // Coordinator approves or rejects it.
  async function requestExitExam(
    advisorUserId: string,
    studentUserId: string,
    input: CreateExitExamRequestInput,
  ): Promise<ExitExamRequestView> {
    if (!Types.ObjectId.isValid(studentUserId)) {
      throw new GraduationPlanValidationError("Invalid student identifier format.");
    }

    const advisor = await deps.getAccountIdentity(advisorUserId);
    if (!advisor || advisor.role !== "advisor") {
      throw new GraduationPlanForbiddenError(
        "Only advisors are authorized to request an exit exam.",
      );
    }

    const [identity, profile, history, academicTerms, failedCodes] = await Promise.all([
      deps.getAccountIdentity(studentUserId),
      deps.getStudentProfile(studentUserId),
      deps.getAcademicHistory(studentUserId),
      deps.getAcademicTerms(),
      deps.listFailedCourseCodes(studentUserId),
    ]);

    if (!identity || identity.role !== "advising-student" || !profile) {
      throw new GraduationPlanNotFoundError("Student not found or is not an advising student.");
    }
    if (!history) {
      throw new GraduationPlanValidationError("Student academic history could not be retrieved.");
    }

    const allowance = calculateCreditHourAllowance(
      profile.currentSemester,
      profile.academicStanding,
    );
    const allowedHours = allowance?.allowedHours ?? 24;

    // The advisor's plan rows are the placement window they are working with:
    // if they removed a season from the plan, a course only offered in that
    // season cannot be placed. Fall back to the full academic term list when
    // no plan rows are provided.
    const eligibility = computeExitExamEligibility({
      history,
      allowedHours,
      academicTerms: input.planTerms?.length ? input.planTerms : academicTerms,
      failedCodes,
    });
    if (!eligibility.eligible) {
      throw new GraduationPlanValidationError(
        eligibility.blockedReason ?? "The student is not eligible for an exit-exam request.",
      );
    }

    const course = eligibility.failedRemainingCourses[0]!;
    const code = input.courseCode.trim().toUpperCase();
    if (code !== course.code.toUpperCase()) {
      throw new GraduationPlanValidationError(
        `The exit-exam request must identify the student's only failed remaining course (${course.code}).`,
      );
    }

    const pendingRequest = await deps.findPendingExitExamRequest(studentUserId, code);
    if (pendingRequest) {
      throw new GraduationPlanValidationError(
        `A pending exit-exam request for ${course.code} already exists. Wait for the Coordinator's decision before requesting again.`,
      );
    }

    const latestRequest = await deps.findLatestExitExamRequest(studentUserId);
    if (
      latestRequest &&
      latestRequest.status === "approved" &&
      latestRequest.courseCode.toUpperCase() === code
    ) {
      throw new GraduationPlanValidationError(
        `Course ${course.code} already has an approved exit-exam request.`,
      );
    }

    const reason = input.reason.trim();
    const saved = await deps.saveExitExamRequest({
      studentUserId,
      advisorUserId,
      courseCode: code,
      status: "pending",
      reason,
      responseNote: null,
      decidedAt: null,
      decidedBy: null,
    });

    return {
      id: saved._id?.toString() ?? "",
      studentUserId,
      advisorUserId,
      courseCode: code,
      course,
      status: "pending",
      reason,
      responseNote: null,
      createdAt: saved.createdAt
        ? new Date(saved.createdAt).toISOString()
        : new Date().toISOString(),
      decidedAt: null,
      decidedBy: null,
    };
  }

  // List an advising student's exit-exam requests, newest
  // first. Advisors and Coordinators may view any advising student; the student
  // themself may view their own requests.
  async function listExitExamRequests(
    studentUserId: string,
    actor: PlanActor,
  ): Promise<ExitExamRequestView[]> {
    if (!Types.ObjectId.isValid(studentUserId)) {
      throw new GraduationPlanValidationError("Invalid student identifier format.");
    }

    const isSelf = actor.role === "advising-student" && actor.id === studentUserId;
    if (actor.role !== "advisor" && actor.role !== "coordinator" && !isSelf) {
      throw new GraduationPlanForbiddenError(
        "Only advisors, coordinators and the student themself can view exit-exam requests.",
      );
    }

    const identity = await deps.getAccountIdentity(studentUserId);
    if (!identity || identity.role !== "advising-student") {
      throw new GraduationPlanNotFoundError("Student not found or is not an advising student.");
    }

    const [requests, allCourses] = await Promise.all([
      deps.listExitExamRequestsByStudent(studentUserId),
      deps.getCourses(),
    ]);
    const courseMap = new Map(allCourses.map((c) => [c.code.toUpperCase(), c]));

    return requests.map((request) => {
      const course = courseMap.get(request.courseCode.toUpperCase());
      return {
        id: request._id?.toString() ?? "",
        studentUserId: request.studentUserId,
        advisorUserId: request.advisorUserId,
        courseCode: request.courseCode,
        course: course
          ? {
              code: course.code,
              name: course.name,
              creditHours: course.creditHours ?? null,
              prerequisites: course.prerequisites,
              offeringSeasons: course.offeringSeasons,
            }
          : null,
        status: request.status as "pending" | "approved" | "rejected",
        reason: request.reason,
        responseNote: typeof request.responseNote === "string" ? request.responseNote : null,
        createdAt: new Date(request.createdAt).toISOString(),
        decidedAt: request.decidedAt ? new Date(request.decidedAt).toISOString() : null,
        decidedBy: typeof request.decidedBy === "string" ? request.decidedBy : null,
      };
    });
  }

  // A Coordinator approves or rejects a pending exit-exam
  // request and provides a response note for the Advisor. Approval allows the
  // course to be represented by an exit exam in the graduation plan; rejection
  // requires the Advisor to place the course in a valid term before submitting
  // the plan.
  async function decideExitExam(
    coordinatorUserId: string,
    studentUserId: string,
    requestId: string,
    input: DecideExitExamRequestInput,
  ): Promise<ExitExamRequestView> {
    if (!Types.ObjectId.isValid(requestId)) {
      throw new GraduationPlanValidationError("Invalid exit-exam request identifier format.");
    }
    if (!Types.ObjectId.isValid(studentUserId)) {
      throw new GraduationPlanValidationError("Invalid student identifier format.");
    }

    const coordinator = await deps.getAccountIdentity(coordinatorUserId);
    if (!coordinator || coordinator.role !== "coordinator") {
      throw new GraduationPlanForbiddenError(
        "Only coordinators are authorized to decide exit-exam requests.",
      );
    }

    const identity = await deps.getAccountIdentity(studentUserId);
    if (!identity || identity.role !== "advising-student") {
      throw new GraduationPlanNotFoundError("Student not found or is not an advising student.");
    }

    const existingRequest = await deps.findExitExamRequestById(requestId);
    if (!existingRequest || existingRequest.studentUserId !== studentUserId) {
      throw new GraduationPlanNotFoundError("Exit-exam request not found.");
    }

    const updated = await deps.decideExitExamRequest(requestId, studentUserId, {
      status: input.decision,
      responseNote: input.responseNote.trim(),
      decidedAt: new Date(),
      decidedBy: coordinatorUserId,
    });

    if (!updated) {
      throw new GraduationPlanValidationError("This exit-exam request has already been decided.");
    }

    const allCourses = await deps.getCourses();
    const courseMap = new Map(allCourses.map((c) => [c.code.toUpperCase(), c]));
    const course = courseMap.get(updated.courseCode.toUpperCase());

    return {
      id: updated._id?.toString() ?? requestId,
      studentUserId: updated.studentUserId,
      advisorUserId: updated.advisorUserId,
      courseCode: updated.courseCode,
      course: course
        ? {
            code: course.code,
            name: course.name,
            creditHours: course.creditHours ?? null,
            prerequisites: course.prerequisites,
            offeringSeasons: course.offeringSeasons,
          }
        : null,
      status: updated.status as "pending" | "approved" | "rejected",
      reason: updated.reason,
      responseNote: typeof updated.responseNote === "string" ? updated.responseNote : null,
      createdAt: new Date(updated.createdAt).toISOString(),
      decidedAt: updated.decidedAt ? new Date(updated.decidedAt).toISOString() : null,
      decidedBy: typeof updated.decidedBy === "string" ? updated.decidedBy : null,
    };
  }

  // A Coordinator accepts or rejects a submitted graduation
  // plan and provides a response note. Acceptance confirms that the student can
  // complete the remaining graduation requirements within one year. Rejection
  // returns the plan to its creating Advisor as a private draft that can be
  // corrected and resubmitted.
  async function decidePlan(
    coordinatorUserId: string,
    planId: string,
    input: DecideGraduationPlanInput,
  ): Promise<GraduationPlanView> {
    if (!Types.ObjectId.isValid(planId)) {
      throw new GraduationPlanValidationError("Invalid graduation plan identifier format.");
    }

    const coordinator = await deps.getAccountIdentity(coordinatorUserId);
    if (!coordinator || coordinator.role !== "coordinator") {
      throw new GraduationPlanForbiddenError(
        "Only coordinators are authorized to decide graduation plans.",
      );
    }

    const existingPlan = await deps.findPlanById(planId);
    if (!existingPlan) {
      throw new GraduationPlanNotFoundError("Graduation plan not found.");
    }

    if (existingPlan.status !== "submitted") {
      throw new GraduationPlanValidationError(
        "Only a submitted graduation plan can be decided. A draft is still private to its Advisor, and an accepted or rejected plan has already been decided.",
      );
    }

    const updated = await deps.decidePlanById(planId, {
      status: input.decision,
      responseNote: input.responseNote.trim(),
      decidedAt: new Date(),
      decidedBy: coordinatorUserId,
    });

    if (!updated) {
      throw new GraduationPlanValidationError("This graduation plan has already been decided.");
    }

    // Resolve the stored course codes back to full course views. Every assigned
    // course was a remaining course at submission time, so the academic history
    // covers them; unknown codes fall back to a minimal view.
    const history = await deps.getAcademicHistory(updated.studentUserId);
    const courseMap = new Map<string, GraduationCourse>();
    if (history) {
      for (const course of [
        ...history.remainingCourses,
        ...history.completedCourses.map((c): GraduationCourse => ({
          code: c.code,
          name: c.name,
          creditHours: c.creditHours,
          prerequisites: [],
          offeringSeasons: ["winter", "spring", "summer"],
        })),
      ]) {
        courseMap.set(course.code.toUpperCase(), course);
      }
    }

    const resolveCourse = (code: string): GraduationCourse =>
      courseMap.get(code.toUpperCase()) ?? {
        code,
        name: code,
        creditHours: null,
        prerequisites: [],
        offeringSeasons: ["winter", "spring", "summer"],
      };

    const terms: GraduationPlanTermView[] = (updated.terms ?? []).map((term) => ({
      termId: term.termId ?? null,
      season: term.season,
      academicYear: term.academicYear,
      courses: term.courseCodes.map(resolveCourse),
      totalCreditHours: term.totalCreditHours,
      maxCreditHours: term.maxCreditHours,
    }));

    const exitExamCourseCode = updated.exitExamCourseCode ?? null;

    return {
      id: planId,
      studentUserId: updated.studentUserId,
      advisorUserId: updated.advisorUserId,
      status: input.decision,
      terms,
      totalCreditHours: updated.totalCreditHours,
      exitExamCourseCode,
      exitExamCourse: exitExamCourseCode ? resolveCourse(exitExamCourseCode) : null,
      responseNote: typeof updated.responseNote === "string" ? updated.responseNote : null,
      submittedAt: updated.submittedAt ? new Date(updated.submittedAt).toISOString() : null,
      decidedAt: updated.decidedAt ? new Date(updated.decidedAt).toISOString() : null,
      decidedBy: typeof updated.decidedBy === "string" ? updated.decidedBy : null,
      createdAt: updated.createdAt
        ? new Date(updated.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: updated.updatedAt
        ? new Date(updated.updatedAt).toISOString()
        : new Date().toISOString(),
    };
  }

  return {
    createPlan,
    updatePlan,
    submitPlan,
    deletePlan,
    decidePlan,
    getPlanContext,
    getPlan,
    listPlans,
    requestExitExam,
    listExitExamRequests,
    decideExitExam,
    validateAndComputeTerms,
  };
}

export const graduationPlanService = createGraduationPlanService();

/** An accepted plan is the record that remaining requirements fit within one year. */
export async function hasAcceptedGraduationPlan(studentUserId: string): Promise<boolean> {
  return Boolean(await GraduationPlan.exists({ studentUserId, status: "accepted" }));
}
