import { calculateCreditHourAllowance } from "../accounts/academic-policy.js";
import {
  findAdvisingStudentsByStudentId,
  findAdvisingStudentsByUserIds,
  getAccountIdentity,
  getScheduleStudent,
  getStudentProfile,
  isAdvisorAssignedToAdvisingStudent,
} from "../accounts/service.js";
import { listPriorCourseCodes, normalizeCourseCode } from "../advising/service.js";
import { courseService, getCoursesByCodes } from "../courses/service.js";
import { hasAcceptedGraduationPlan } from "../graduation/service.js";
import { getCurrentTermCreditLoad } from "../schedules/service.js";
import { Types } from "mongoose";
import { extraHoursRequestHistory } from "./extra-hours-history.js";
import type { ExtraHoursRequestHistory } from "./contract.js";
import { DeferredCharge, ExtraHoursRequest } from "./model.js";
import { notifyExtraHoursDecided } from "./student-notifications.js";
import { createExtraHoursRequestWithCoordinatorNotice } from "./coordinator-notifications.js";

export const ABSOLUTE_MAXIMUM_HOURS = 34;
export const NON_GRADUATING_EXTRA_HOURS = 3;
export const REPEATED_COURSE_HOUR_PRICE = 1000;
export const NEW_COURSE_HOUR_PRICE = 800;

export class ExtraCreditHoursRequestError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "ExtraCreditHoursRequestError";
  }
}

export type ExtraCreditCourseQuote = {
  courseCode: string;
  courseName: string;
  creditHours: number;
  classification: "repeated" | "new";
  pricePerHour: number;
  subtotal: number;
};

export type ExtraCreditHoursRequestView = {
  id: string;
  studentId: string;
  advisorId: string;
  academicTermId: string;
  status: "pending";
  requestedHours: number;
  courses: ExtraCreditCourseQuote[];
  totalCost: number;
  currentCreditHours: number;
  maximumTotalHours: number;
  submittedAt: string;
};

/** Immutable academic eligibility evidence captured at submission. */
export type ExtraHoursEligibilitySnapshot = {
  academicStanding: "good-academic-standing" | "probation" | null;
  currentCreditHours: number;
  standardAllowance: number | null;
  graduatingWithinOneYear: boolean;
  allowedExtraHours: number | null;
  requestedHours: number;
  resultingTotalHours: number;
  maximumTotalHours: number;
  absoluteMaximumHours: number;
  withinAbsoluteMaximum: boolean;
  eligible: boolean;
};

/** Complete evidence returned for current-schema requests. */
export type CoordinatorExtraHoursEligibilityComplete = ExtraHoursEligibilitySnapshot & {
  recorded: true;
};

/**
 * Historical evidence availability. Null means the academic value was never
 * stored at submission — not a live recomputation from current student state.
 */
export type CoordinatorExtraHoursEligibilityHistorical = {
  recorded: false;
  academicStanding: "good-academic-standing" | "probation" | null;
  currentCreditHours: number | null;
  standardAllowance: number | null;
  graduatingWithinOneYear: boolean | null;
  allowedExtraHours: number | null;
  requestedHours: number | null;
  resultingTotalHours: number | null;
  maximumTotalHours: number | null;
  absoluteMaximumHours: number | null;
  withinAbsoluteMaximum: boolean | null;
  eligible: boolean | null;
};

export type CoordinatorExtraHoursEligibility =
  | CoordinatorExtraHoursEligibilityComplete
  | CoordinatorExtraHoursEligibilityHistorical;

export type CoordinatorExtraHoursRequest = {
  id: string;
  student: { id: string; fullName: string; studentId: string };
  advisor: { id: string; fullName: string | null } | null;
  academicTermId: string;
  status:
    | "pending"
    | "awaiting-payment-choice"
    | "deferred"
    | "paid"
    | "rejected"
    | "withdrawn"
    | "cancelled";
  decision: "pending" | "approved" | "rejected" | "withdrawn";
  responseNote: string | null;
  decidedAt: string | null;
  settlementOption: "pay-now" | "next-installment" | null;
  settlementStatus: "outstanding" | "settled" | "cancelled" | null;
  requestedHours: number;
  courses: Array<
    Omit<ExtraCreditCourseQuote, "classification"> & {
      classification?: "repeated" | "new";
    }
  >;
  eligibility: CoordinatorExtraHoursEligibility;
  totalCost: number;
  submittedAt: string;
  requestHistory: ExtraHoursRequestHistory;
};

/**
 * Builds submission-time eligibility evidence from the canonical policy inputs.
 * Call only after maximumTotalHours() has already accepted the student.
 */
export function eligibilitySnapshotFromEvaluation(input: {
  academicStanding: "good-academic-standing" | "probation" | null;
  currentCreditHours: number;
  standardAllowance: number | null;
  graduatingWithinOneYear: boolean;
  maximumTotalHours: number;
  requestedHours: number;
}): ExtraHoursEligibilitySnapshot {
  const resultingTotalHours = input.currentCreditHours + input.requestedHours;
  const allowedExtraHours =
    input.standardAllowance == null ? null : input.maximumTotalHours - input.standardAllowance;
  const withinAbsoluteMaximum = resultingTotalHours <= ABSOLUTE_MAXIMUM_HOURS;
  const eligible =
    input.academicStanding !== "probation" &&
    resultingTotalHours <= input.maximumTotalHours &&
    withinAbsoluteMaximum;
  return {
    academicStanding: input.academicStanding,
    currentCreditHours: input.currentCreditHours,
    standardAllowance: input.standardAllowance,
    graduatingWithinOneYear: input.graduatingWithinOneYear,
    allowedExtraHours,
    requestedHours: input.requestedHours,
    resultingTotalHours,
    maximumTotalHours: input.maximumTotalHours,
    absoluteMaximumHours: ABSOLUTE_MAXIMUM_HOURS,
    withinAbsoluteMaximum,
    eligible,
  };
}

export type ExtraCreditHoursContext = {
  studentId: string;
  academicStanding: "good-academic-standing" | "probation" | null;
  currentCreditHours: number;
  standardAllowance: number | null;
  graduatingWithinOneYear: boolean;
  maximumTotalHours: number | null;
  blockedReason: string | null;
  courses: ExtraCreditCourseQuote[];
};

type Caller = { id: string; role: string };
type ProfileSnapshot = {
  academicStanding?: "good-academic-standing" | "probation" | null;
  currentSemester?: number | null;
} | null;

type CatalogueCourse = {
  code: string;
  name: string;
  creditHours?: number | null;
};

const extraHoursStatuses = [
  "pending",
  "awaiting-payment-choice",
  "deferred",
  "paid",
  "rejected",
  "withdrawn",
  "cancelled",
] as const;
const approvedExtraHoursStatuses = [
  "awaiting-payment-choice",
  "deferred",
  "paid",
  "cancelled",
] as const;
const settlementStatuses = ["outstanding", "settled", "cancelled"] as const;

export type ExtraHoursSearchFilters = {
  advisorId?: string;
  decision?: "pending" | "approved" | "rejected";
  settlementOption?: "pay-now" | "next-installment";
  settlementStatus?: (typeof settlementStatuses)[number];
};

/**
 * Canonical settlement option for Coordinator list/filter DTOs.
 * Cancelled requests distinguish refund (pay-now) from deferred-charge cancellation
 * (next-installment). Unknown/missing reversal types remain unmatched by option filters.
 */
export function mappedSettlementOption(
  status: string,
  reversalType?: "refund" | "deferred-charge-cancellation" | null,
): "pay-now" | "next-installment" | null {
  if (
    status === "deferred" ||
    (status === "cancelled" && reversalType === "deferred-charge-cancellation")
  ) {
    return "next-installment";
  }
  if (status === "paid" || (status === "cancelled" && reversalType === "refund")) {
    return "pay-now";
  }
  return null;
}

export function extraHoursSearchCriteria(filters: ExtraHoursSearchFilters = {}): {
  statuses: (typeof extraHoursStatuses)[number][] | null;
  advisorId?: string;
  settlementOption?: ExtraHoursSearchFilters["settlementOption"];
  settlementStatus?: ExtraHoursSearchFilters["settlementStatus"];
} {
  let statuses = new Set<(typeof extraHoursStatuses)[number]>(extraHoursStatuses);
  if (filters.decision === "pending") statuses = new Set(["pending"]);
  if (filters.decision === "approved") statuses = new Set(approvedExtraHoursStatuses);
  if (filters.decision === "rejected") statuses = new Set(["rejected"]);
  if (filters.settlementOption === "next-installment") {
    statuses = new Set(
      [...statuses].filter((status) => status === "deferred" || status === "cancelled"),
    );
  }
  if (filters.settlementOption === "pay-now") {
    statuses = new Set(
      [...statuses].filter((status) => status === "paid" || status === "cancelled"),
    );
  }
  return {
    statuses: statuses.size === 0 ? null : [...statuses],
    ...(filters.advisorId ? { advisorId: filters.advisorId } : {}),
    ...(filters.settlementOption ? { settlementOption: filters.settlementOption } : {}),
    ...(filters.settlementStatus ? { settlementStatus: filters.settlementStatus } : {}),
  };
}

function settlementOptionMatchClause(
  option: "pay-now" | "next-installment",
): Record<string, unknown> {
  if (option === "pay-now") {
    return {
      $or: [{ status: "paid" }, { status: "cancelled", reversalType: "refund" }],
    };
  }
  return {
    $or: [
      { status: "deferred" },
      { status: "cancelled", reversalType: "deferred-charge-cancellation" },
    ],
  };
}

async function listExtraHoursRequests(
  studentUserIds: readonly string[] | null,
  filters: ExtraHoursSearchFilters = {},
) {
  const criteria = extraHoursSearchCriteria(filters);
  if (!criteria.statuses) return [];
  if (studentUserIds && studentUserIds.length === 0) return [];
  const clauses: Record<string, unknown>[] = [{ status: { $in: criteria.statuses } }];
  if (studentUserIds) clauses.push({ studentUserId: { $in: [...studentUserIds] } });
  if (criteria.advisorId) clauses.push({ advisorUserId: criteria.advisorId });
  if (criteria.settlementOption) {
    // Preserve cancellation-origin distinction from mappedSettlementOption / DTO mapping.
    clauses.push(settlementOptionMatchClause(criteria.settlementOption));
  }
  if (criteria.settlementStatus) {
    const chargeQuery: Record<string, unknown> = { status: criteria.settlementStatus };
    if (studentUserIds) chargeQuery.studentUserId = { $in: [...studentUserIds] };
    const charges = await DeferredCharge.find(chargeQuery).select("_id").lean();
    const alternatives: Record<string, unknown>[] = [];
    if (charges.length > 0)
      alternatives.push({ deferredChargeId: { $in: charges.map((charge) => charge._id) } });
    if (criteria.settlementStatus === "settled") alternatives.push({ status: "paid" });
    if (criteria.settlementStatus === "cancelled") alternatives.push({ status: "cancelled" });
    if (alternatives.length === 0) return [];
    clauses.push({ $or: alternatives });
  }
  const query: Record<string, unknown> = clauses.length === 1 ? clauses[0]! : { $and: clauses };
  const requests = await ExtraHoursRequest.find(query).sort({ createdAt: 1, _id: 1 }).lean();
  const chargeIds = requests.flatMap((request) =>
    request.deferredChargeId ? [request.deferredChargeId] : [],
  );
  const charges =
    chargeIds.length === 0
      ? []
      : await DeferredCharge.find({ _id: { $in: chargeIds } })
          .select("status")
          .lean();
  const chargeStatus = new Map(charges.map((charge) => [charge._id.toString(), charge.status]));
  return requests.flatMap((request) => {
    if (!extraHoursStatuses.includes(request.status as (typeof extraHoursStatuses)[number])) {
      return [];
    }
    const settlementStatus =
      request.status === "paid"
        ? "settled"
        : request.status === "cancelled"
          ? "cancelled"
          : request.deferredChargeId
            ? (chargeStatus.get(request.deferredChargeId.toString()) ?? null)
            : null;
    return [
      {
        id: request._id.toString(),
        studentUserId: request.studentUserId,
        advisorUserId: request.advisorUserId ?? null,
        academicTermId: request.academicTermId,
        status: request.status as (typeof extraHoursStatuses)[number],
        ...(request.reversalType ? { reversalType: request.reversalType } : {}),
        settlementStatus:
          settlementStatus && settlementStatuses.includes(settlementStatus)
            ? settlementStatus
            : null,
        courses: request.courses.map((course) => ({
          courseCode: course.courseCode,
          courseName: course.courseName,
          creditHours: course.creditHours,
          classification: course.classification,
          pricePerHour: course.pricePerHour,
          subtotal: course.subtotal,
        })),
        requestedHours: request.requestedHours ?? null,
        totalCost: request.totalCost,
        // Preserve raw stored evidence (including missing/partial historical docs).
        eligibilitySnapshot: (request.eligibilitySnapshot ?? null) as unknown,
        responseNote: request.responseNote ?? null,
        decidedAt: request.decidedAt ?? null,
        submittedAt: request.createdAt ?? new Date(0),
        requestHistory: extraHoursRequestHistory({
          ...request,
          status: request.status as (typeof extraHoursStatuses)[number],
        }),
      },
    ];
  });
}

function readStanding(value: unknown): "good-academic-standing" | "probation" | null | undefined {
  if (value === null) return null;
  if (value === "good-academic-standing" || value === "probation") return value;
  return undefined;
}

function readNonNegativeInt(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return value === null ? null : undefined;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function readPositiveInt(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return value === null ? null : undefined;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function readBoolean(value: unknown): boolean | null | undefined {
  if (value === null || value === undefined) return value === null ? null : undefined;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Maps stored snapshot evidence to the Coordinator eligibility DTO.
 * Never invents academic values from mutable current student state.
 * Missing or partial historical evidence stays visible as recorded:false.
 */
export function toCoordinatorEligibility(value: unknown): CoordinatorExtraHoursEligibility {
  if (!value || typeof value !== "object") {
    return {
      recorded: false,
      academicStanding: null,
      currentCreditHours: null,
      standardAllowance: null,
      graduatingWithinOneYear: null,
      allowedExtraHours: null,
      requestedHours: null,
      resultingTotalHours: null,
      maximumTotalHours: null,
      absoluteMaximumHours: null,
      withinAbsoluteMaximum: null,
      eligible: null,
    };
  }
  const raw = value as Record<string, unknown>;
  const academicStanding = readStanding(raw.academicStanding);
  const currentCreditHours = readNonNegativeInt(raw.currentCreditHours);
  const standardAllowance = readPositiveInt(raw.standardAllowance);
  const graduatingWithinOneYear = readBoolean(raw.graduatingWithinOneYear);
  const allowedExtraHours = readNonNegativeInt(raw.allowedExtraHours);
  const requestedHours = readPositiveInt(raw.requestedHours);
  const resultingTotalHours = readNonNegativeInt(raw.resultingTotalHours);
  const maximumTotalHours = readPositiveInt(raw.maximumTotalHours);
  const absoluteMaximumHours = readPositiveInt(raw.absoluteMaximumHours);
  const withinAbsoluteMaximum = readBoolean(raw.withinAbsoluteMaximum);
  const eligible = readBoolean(raw.eligible);

  const complete =
    academicStanding !== undefined &&
    typeof currentCreditHours === "number" &&
    (standardAllowance === null || typeof standardAllowance === "number") &&
    typeof graduatingWithinOneYear === "boolean" &&
    (allowedExtraHours === null || typeof allowedExtraHours === "number") &&
    typeof requestedHours === "number" &&
    typeof resultingTotalHours === "number" &&
    typeof maximumTotalHours === "number" &&
    typeof absoluteMaximumHours === "number" &&
    typeof withinAbsoluteMaximum === "boolean" &&
    typeof eligible === "boolean";

  if (complete) {
    return {
      recorded: true,
      academicStanding: academicStanding ?? null,
      currentCreditHours,
      standardAllowance: standardAllowance ?? null,
      graduatingWithinOneYear,
      allowedExtraHours: allowedExtraHours ?? null,
      requestedHours,
      resultingTotalHours,
      maximumTotalHours,
      absoluteMaximumHours,
      withinAbsoluteMaximum,
      eligible,
    };
  }

  return {
    recorded: false,
    academicStanding: academicStanding === undefined ? null : academicStanding,
    currentCreditHours: typeof currentCreditHours === "number" ? currentCreditHours : null,
    standardAllowance: typeof standardAllowance === "number" ? standardAllowance : null,
    graduatingWithinOneYear:
      typeof graduatingWithinOneYear === "boolean" ? graduatingWithinOneYear : null,
    allowedExtraHours: typeof allowedExtraHours === "number" ? allowedExtraHours : null,
    requestedHours: typeof requestedHours === "number" ? requestedHours : null,
    resultingTotalHours: typeof resultingTotalHours === "number" ? resultingTotalHours : null,
    maximumTotalHours: typeof maximumTotalHours === "number" ? maximumTotalHours : null,
    absoluteMaximumHours: typeof absoluteMaximumHours === "number" ? absoluteMaximumHours : null,
    withinAbsoluteMaximum:
      typeof withinAbsoluteMaximum === "boolean" ? withinAbsoluteMaximum : null,
    eligible: typeof eligible === "boolean" ? eligible : null,
  };
}

function defaultDeps() {
  return {
    getStudent: getScheduleStudent,
    getProfile: async (studentUserId: string): Promise<ProfileSnapshot> =>
      getStudentProfile(studentUserId),
    isAssignedAdvisor: isAdvisorAssignedToAdvisingStudent,
    getCreditLoad: getCurrentTermCreditLoad,
    hasAcceptedPlan: hasAcceptedGraduationPlan,
    getCourses: async (codes: readonly string[]): Promise<CatalogueCourse[]> =>
      getCoursesByCodes(codes),
    listCourses: async (): Promise<CatalogueCourse[]> => courseService.listCourses(),
    listPriorCourseCodes,
    createRequest: async (doc: {
      studentUserId: string;
      advisorUserId: string;
      academicTermId: string;
      status: "pending";
      courses: ExtraCreditCourseQuote[];
      requestedHours: number;
      totalCost: number;
      eligibilitySnapshot: ExtraHoursEligibilitySnapshot;
    }) => {
      // The pending request and its Coordinator notifications commit together.
      return createExtraHoursRequestWithCoordinatorNotice(doc);
    },
  };
}

export type ExtraCreditHoursDeps = ReturnType<typeof defaultDeps>;

async function listRequestingAdvisorIds(studentUserIds?: readonly string[] | null) {
  if (studentUserIds && studentUserIds.length === 0) return [];
  const filter = studentUserIds == null ? {} : { studentUserId: { $in: [...studentUserIds] } };
  const ids = await ExtraHoursRequest.distinct("advisorUserId", filter);
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

type ExtraHoursSearchDeps = {
  findStudentsByStudentId: typeof findAdvisingStudentsByStudentId;
  findStudentsByUserIds: typeof findAdvisingStudentsByUserIds;
  getIdentity: typeof getAccountIdentity;
  listRequests: typeof listExtraHoursRequests;
  listAdvisorIds: typeof listRequestingAdvisorIds;
};

type StoredExtraHoursRequest = {
  id: string;
  studentUserId: string;
  academicTermId: string;
  status: (typeof extraHoursStatuses)[number];
  courses: ExtraCreditCourseQuote[];
  requestedHours: number | null;
  totalCost: number;
  responseNote: string | null;
  decidedAt: Date | null;
  approvedAt: Date | null;
};

type ExtraHoursDecisionWrite = {
  status: "awaiting-payment-choice" | "rejected";
  responseNote: string;
  decidedAt: Date;
  approvedAt?: Date;
};

async function listAdvisorExtraHoursRequests(advisorUserId: string, studentUserId: string) {
  const requests = await ExtraHoursRequest.find({ advisorUserId, studentUserId })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  return requests.map((request) => ({
    id: request._id.toString(),
    status: request.status,
    requestedHours:
      request.requestedHours ??
      request.courses.reduce((sum, course) => sum + course.creditHours, 0),
    courses: request.courses.map((course) => ({
      courseCode: course.courseCode,
      courseName: course.courseName,
      creditHours: course.creditHours,
      subtotal: course.subtotal,
    })),
    totalCost: request.totalCost,
    submittedAt: (request.createdAt ?? new Date(0)).toISOString(),
    decidedAt: request.decidedAt?.toISOString() ?? null,
    responseNote: request.responseNote ?? null,
    withdrawnAt: request.withdrawnAt?.toISOString() ?? null,
    reversalRequestedAt: request.reversalRequestedAt?.toISOString() ?? null,
    requestHistory: extraHoursRequestHistory({
      ...request,
      status: request.status as (typeof extraHoursStatuses)[number],
    }),
  }));
}

function storedExtraHoursRequest(request: {
  _id: { toString(): string };
  studentUserId: string;
  academicTermId: string;
  status: string;
  courses: Array<{
    courseCode: string;
    courseName: string;
    creditHours: number;
    classification?: "repeated" | "new" | null;
    pricePerHour: number;
    subtotal: number;
  }>;
  requestedHours?: number | null;
  totalCost: number;
  responseNote?: string | null;
  decidedAt?: Date | null;
  approvedAt?: Date | null;
}): StoredExtraHoursRequest | null {
  if (!extraHoursStatuses.includes(request.status as (typeof extraHoursStatuses)[number])) {
    return null;
  }
  return {
    id: request._id.toString(),
    studentUserId: request.studentUserId,
    academicTermId: request.academicTermId,
    status: request.status as (typeof extraHoursStatuses)[number],
    courses: request.courses.map((course) => ({
      courseCode: course.courseCode,
      courseName: course.courseName,
      creditHours: course.creditHours,
      classification: course.classification === "repeated" ? "repeated" : "new",
      pricePerHour: course.pricePerHour,
      subtotal: course.subtotal,
    })),
    requestedHours: request.requestedHours ?? null,
    totalCost: request.totalCost,
    responseNote: request.responseNote ?? null,
    decidedAt: request.decidedAt ?? null,
    approvedAt: request.approvedAt ?? null,
  };
}

async function findExtraHoursRequest(id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  const request = await ExtraHoursRequest.findById(id).lean();
  return request ? storedExtraHoursRequest(request) : null;
}

async function claimExtraHoursDecision(id: string, write: ExtraHoursDecisionWrite) {
  // The conditional decision and the student's notification commit together.
  return ExtraHoursRequest.db.transaction(async (session) => {
    const updated = await ExtraHoursRequest.findOneAndUpdate(
      { _id: id, status: "pending" },
      {
        $set: {
          status: write.status,
          responseNote: write.responseNote,
          decidedAt: write.decidedAt,
          ...(write.approvedAt ? { approvedAt: write.approvedAt } : {}),
        },
      },
      { returnDocument: "after", overwriteImmutable: true, runValidators: true, session },
    ).lean();
    const stored = updated ? storedExtraHoursRequest(updated) : null;
    if (stored)
      await notifyExtraHoursDecided(
        {
          request: stored,
          decision: write.status === "rejected" ? "rejected" : "approved",
          responseNote: write.responseNote,
          decidedAt: write.decidedAt,
        },
        session,
      );
    return stored;
  });
}

type ExtraHoursDecisionDeps = {
  findRequest: typeof findExtraHoursRequest;
  claimDecision: typeof claimExtraHoursDecision;
};

function defaultDecisionDeps(): ExtraHoursDecisionDeps {
  return {
    findRequest: findExtraHoursRequest,
    claimDecision: claimExtraHoursDecision,
  };
}

function defaultSearchDeps(): ExtraHoursSearchDeps {
  return {
    findStudentsByStudentId: findAdvisingStudentsByStudentId,
    findStudentsByUserIds: findAdvisingStudentsByUserIds,
    getIdentity: getAccountIdentity,
    listRequests: listExtraHoursRequests,
    listAdvisorIds: listRequestingAdvisorIds,
  };
}

export function maximumTotalHours(input: {
  semester: number | null | undefined;
  standing: "good-academic-standing" | "probation" | null | undefined;
  graduatingWithinOneYear: boolean;
}): { maximumTotalHours: number; standardAllowance: number | null } | { blockedReason: string } {
  if (input.standing === "probation") {
    return { blockedReason: "Probation students cannot receive extra credit hours." };
  }
  const allowance = calculateCreditHourAllowance(input.semester, input.standing);
  if (input.graduatingWithinOneYear) {
    return {
      maximumTotalHours: ABSOLUTE_MAXIMUM_HOURS,
      standardAllowance: allowance?.standardHours ?? null,
    };
  }
  if (!allowance) {
    return { blockedReason: "This student's standard credit-hour allowance is not defined." };
  }
  return {
    maximumTotalHours: Math.min(
      allowance.standardHours + NON_GRADUATING_EXTRA_HOURS,
      ABSOLUTE_MAXIMUM_HOURS,
    ),
    standardAllowance: allowance.standardHours,
  };
}

function creditLimitMessage(input: {
  graduatingWithinOneYear: boolean;
  standardAllowance: number | null;
  maximumTotalHours: number;
}) {
  const standardCap =
    input.standardAllowance == null ? null : input.standardAllowance + NON_GRADUATING_EXTRA_HOURS;
  const limitedByStandard =
    !input.graduatingWithinOneYear &&
    standardCap != null &&
    standardCap < ABSOLUTE_MAXIMUM_HOURS &&
    input.maximumTotalHours === standardCap;
  return limitedByStandard
    ? "Requested extra hours would exceed the standard allowance by more than 3 hours."
    : "Requested extra hours would exceed 34 total hours.";
}

function quoteCourses(
  selected: { code: string; name: string; creditHours: number }[],
  priorCodes: ReadonlySet<string>,
): ExtraCreditCourseQuote[] {
  return selected.map((course) => {
    const classification = priorCodes.has(normalizeCourseCode(course.code)) ? "repeated" : "new";
    const pricePerHour =
      classification === "repeated" ? REPEATED_COURSE_HOUR_PRICE : NEW_COURSE_HOUR_PRICE;
    return {
      courseCode: course.code,
      courseName: course.name,
      creditHours: course.creditHours,
      classification,
      pricePerHour,
      subtotal: course.creditHours * pricePerHour,
    };
  });
}

export function createExtraCreditHoursService(
  overrides: Partial<ExtraCreditHoursDeps> = {},
  searchOverrides: Partial<ExtraHoursSearchDeps> = {},
  decisionOverrides: Partial<ExtraHoursDecisionDeps> = {},
) {
  const deps = { ...defaultDeps(), ...overrides };
  const searchDeps = { ...defaultSearchDeps(), ...searchOverrides };
  const decisionDeps = { ...defaultDecisionDeps(), ...decisionOverrides };

  async function loadStudent(studentId: string) {
    const student = await deps.getStudent(studentId);
    if (!student) throw new ExtraCreditHoursRequestError(404, "Advising student not found.");
    if (student.studentType !== "advising-student") {
      throw new ExtraCreditHoursRequestError(
        404,
        "Extra credit hours can be requested only for an advising student.",
      );
    }
    const profile = await deps.getProfile(student.id);
    if (!profile) throw new ExtraCreditHoursRequestError(404, "Advising student not found.");
    return { student, profile };
  }

  async function assertAdvisorOwnsStudent(caller: Caller, studentUserId: string) {
    if (caller.role !== "advisor") {
      throw new ExtraCreditHoursRequestError(403, "Advisor access required.");
    }
    const assigned = await deps.isAssignedAdvisor(caller.id, studentUserId);
    if (!assigned) {
      throw new ExtraCreditHoursRequestError(
        403,
        "This advising student is outside your permitted scope.",
      );
    }
  }

  async function policyFor(studentId: string) {
    const { student, profile } = await loadStudent(studentId);
    const [load, graduatingWithinOneYear, priorCodes] = await Promise.all([
      deps.getCreditLoad(student.id),
      deps.hasAcceptedPlan(student.id),
      deps.listPriorCourseCodes(student.id),
    ]);
    if (!load.academicTermId) {
      throw new ExtraCreditHoursRequestError(
        400,
        "This advising student has no current academic term.",
      );
    }
    const limit = maximumTotalHours({
      semester: profile.currentSemester,
      standing: profile.academicStanding,
      graduatingWithinOneYear,
    });
    return {
      student,
      profile,
      load: { ...load, academicTermId: load.academicTermId },
      graduatingWithinOneYear,
      priorCodes: new Set(priorCodes),
      limit,
    };
  }

  async function confirmPendingApproval(request: StoredExtraHoursRequest) {
    const policy = await policyFor(request.studentUserId);
    if (policy.load.academicTermId !== request.academicTermId) {
      throw new ExtraCreditHoursRequestError(
        409,
        "This request no longer matches the student's current academic term.",
      );
    }
    if ("blockedReason" in policy.limit) {
      throw new ExtraCreditHoursRequestError(409, policy.limit.blockedReason);
    }
    const normalized = request.courses.map((course) => normalizeCourseCode(course.courseCode));
    const scheduled = new Set(
      policy.load.courseCodes.map((courseCode) => normalizeCourseCode(courseCode)),
    );
    const alreadyScheduled = normalized.find((courseCode) => scheduled.has(courseCode));
    if (alreadyScheduled) {
      throw new ExtraCreditHoursRequestError(
        409,
        `Course ${alreadyScheduled} is already on the current schedule.`,
      );
    }
    const catalogue = await deps.getCourses(normalized);
    const byCode = new Map(catalogue.map((course) => [normalizeCourseCode(course.code), course]));
    const selected = normalized.map((courseCode) => {
      const course = byCode.get(courseCode);
      if (
        !course ||
        course.creditHours == null ||
        !Number.isInteger(course.creditHours) ||
        course.creditHours < 1
      ) {
        throw new ExtraCreditHoursRequestError(
          409,
          `Course ${courseCode} is no longer available for extra hours.`,
        );
      }
      return { code: course.code, name: course.name, creditHours: course.creditHours };
    });
    const courseHours = selected.reduce((total, course) => total + course.creditHours, 0);
    const requestedHours = request.requestedHours ?? courseHours;
    if (courseHours !== requestedHours) {
      throw new ExtraCreditHoursRequestError(
        409,
        "Requested hours no longer match the selected courses' credit hours.",
      );
    }
    if (policy.load.totalCreditHours + requestedHours > policy.limit.maximumTotalHours) {
      throw new ExtraCreditHoursRequestError(
        409,
        creditLimitMessage({
          graduatingWithinOneYear: policy.graduatingWithinOneYear,
          standardAllowance: policy.limit.standardAllowance,
          maximumTotalHours: policy.limit.maximumTotalHours,
        }),
      );
    }
    const quoted = quoteCourses(selected, policy.priorCodes);
    const storedMatches = request.courses.every((course) => {
      const fresh = quoted.find(
        (item) => normalizeCourseCode(item.courseCode) === normalizeCourseCode(course.courseCode),
      );
      return (
        fresh?.classification === course.classification &&
        fresh.creditHours === course.creditHours &&
        fresh.pricePerHour === course.pricePerHour &&
        fresh.subtotal === course.subtotal
      );
    });
    const totalCost = quoted.reduce((total, course) => total + course.subtotal, 0);
    if (
      !storedMatches ||
      quoted.length !== request.courses.length ||
      totalCost !== request.totalCost
    ) {
      throw new ExtraCreditHoursRequestError(
        409,
        "The itemized cost no longer matches the current course history and catalogue.",
      );
    }
  }

  return {
    async getContext(caller: Caller, studentId: string): Promise<ExtraCreditHoursContext> {
      const { student } = await loadStudent(studentId);
      await assertAdvisorOwnsStudent(caller, student.id);
      const policy = await policyFor(studentId);
      const catalogue = await deps.listCourses();
      const scheduled = new Set(
        policy.load.courseCodes.map((courseCode) => normalizeCourseCode(courseCode)),
      );
      const courses = quoteCourses(
        catalogue.flatMap((course) => {
          if (scheduled.has(normalizeCourseCode(course.code))) return [];
          if (
            course.creditHours == null ||
            !Number.isInteger(course.creditHours) ||
            course.creditHours < 1
          ) {
            return [];
          }
          return [{ code: course.code, name: course.name, creditHours: course.creditHours }];
        }),
        policy.priorCodes,
      );
      const base = {
        studentId: policy.student.id,
        academicStanding: policy.profile.academicStanding ?? null,
        currentCreditHours: policy.load.totalCreditHours,
        graduatingWithinOneYear: policy.graduatingWithinOneYear,
        courses,
      };
      if ("blockedReason" in policy.limit) {
        return {
          ...base,
          standardAllowance: null,
          maximumTotalHours: null,
          blockedReason: policy.limit.blockedReason,
        };
      }
      return {
        ...base,
        standardAllowance: policy.limit.standardAllowance,
        maximumTotalHours: policy.limit.maximumTotalHours,
        blockedReason: null,
      };
    },

    async createRequest(
      caller: Caller,
      input: { studentId: string; courseCodes: string[]; requestedHours: number },
    ): Promise<ExtraCreditHoursRequestView> {
      const normalized = input.courseCodes.map((courseCode) => normalizeCourseCode(courseCode));
      if (normalized.some((courseCode) => !courseCode)) {
        throw new ExtraCreditHoursRequestError(400, "Select a catalogue course.");
      }
      if (new Set(normalized).size !== normalized.length) {
        throw new ExtraCreditHoursRequestError(400, "Selected courses must be unique.");
      }
      const { student } = await loadStudent(input.studentId);
      await assertAdvisorOwnsStudent(caller, student.id);
      const policy = await policyFor(input.studentId);
      if ("blockedReason" in policy.limit) {
        throw new ExtraCreditHoursRequestError(400, policy.limit.blockedReason);
      }
      const scheduled = new Set(
        policy.load.courseCodes.map((courseCode) => normalizeCourseCode(courseCode)),
      );
      const alreadyScheduled = normalized.find((courseCode) => scheduled.has(courseCode));
      if (alreadyScheduled) {
        throw new ExtraCreditHoursRequestError(
          400,
          `Course ${alreadyScheduled} is already on the current schedule.`,
        );
      }
      const catalogue = await deps.getCourses(normalized);
      const byCode = new Map(catalogue.map((course) => [normalizeCourseCode(course.code), course]));
      const selected = normalized.map((courseCode) => {
        const course = byCode.get(courseCode);
        if (!course)
          throw new ExtraCreditHoursRequestError(400, `Course ${courseCode} was not found.`);
        if (
          course.creditHours == null ||
          !Number.isInteger(course.creditHours) ||
          course.creditHours < 1
        ) {
          throw new ExtraCreditHoursRequestError(
            400,
            `Course ${courseCode} has no catalogue credit hours.`,
          );
        }
        return { code: course.code, name: course.name, creditHours: course.creditHours };
      });
      const courseHours = selected.reduce((total, course) => total + course.creditHours, 0);
      if (courseHours !== input.requestedHours) {
        throw new ExtraCreditHoursRequestError(
          400,
          "Requested hours must equal the selected courses' credit hours.",
        );
      }
      const projected = policy.load.totalCreditHours + input.requestedHours;
      if (projected > policy.limit.maximumTotalHours) {
        throw new ExtraCreditHoursRequestError(
          400,
          creditLimitMessage({
            graduatingWithinOneYear: policy.graduatingWithinOneYear,
            standardAllowance: policy.limit.standardAllowance,
            maximumTotalHours: policy.limit.maximumTotalHours,
          }),
        );
      }
      const courses = quoteCourses(selected, policy.priorCodes);
      const totalCost = courses.reduce((total, course) => total + course.subtotal, 0);
      const eligibilitySnapshot = eligibilitySnapshotFromEvaluation({
        academicStanding: policy.profile.academicStanding ?? null,
        currentCreditHours: policy.load.totalCreditHours,
        standardAllowance: policy.limit.standardAllowance,
        graduatingWithinOneYear: policy.graduatingWithinOneYear,
        maximumTotalHours: policy.limit.maximumTotalHours,
        requestedHours: input.requestedHours,
      });
      const created = await deps.createRequest({
        studentUserId: policy.student.id,
        advisorUserId: caller.id,
        academicTermId: policy.load.academicTermId,
        status: "pending",
        courses,
        requestedHours: input.requestedHours,
        totalCost,
        eligibilitySnapshot,
      });
      return {
        id: created.id,
        studentId: policy.student.id,
        advisorId: caller.id,
        academicTermId: policy.load.academicTermId,
        status: "pending",
        requestedHours: input.requestedHours,
        courses,
        totalCost,
        currentCreditHours: policy.load.totalCreditHours,
        maximumTotalHours: policy.limit.maximumTotalHours,
        submittedAt: created.submittedAt.toISOString(),
      };
    },

    async listOwnRequests(caller: Caller, studentUserId: string) {
      if (caller.role !== "advisor") {
        throw new ExtraCreditHoursRequestError(403, "Advisor access required.");
      }
      const assigned = await deps.isAssignedAdvisor(caller.id, studentUserId);
      if (!assigned) {
        throw new ExtraCreditHoursRequestError(404, "Advising student not found.");
      }
      return listAdvisorExtraHoursRequests(caller.id, studentUserId);
    },

    async withdrawRequest(caller: Caller, requestId: string) {
      if (caller.role !== "advisor") {
        throw new ExtraCreditHoursRequestError(403, "Advisor access required.");
      }
      if (!Types.ObjectId.isValid(requestId)) {
        throw new ExtraCreditHoursRequestError(400, "Invalid extra-hours request identifier.");
      }
      const existing = await ExtraHoursRequest.findOne({ _id: requestId, advisorUserId: caller.id })
        .select("studentUserId")
        .lean();
      if (!existing) throw new ExtraCreditHoursRequestError(404, "Extra-hours request not found.");
      const assigned = await deps.isAssignedAdvisor(caller.id, existing.studentUserId);
      if (!assigned) throw new ExtraCreditHoursRequestError(404, "Extra-hours request not found.");
      const withdrawnAt = new Date();
      const updated = await ExtraHoursRequest.findOneAndUpdate(
        {
          _id: requestId,
          advisorUserId: caller.id,
          studentUserId: existing.studentUserId,
          status: "pending",
        },
        { $set: { status: "withdrawn", withdrawnAt, withdrawnByUserId: caller.id } },
        { returnDocument: "after", overwriteImmutable: true, runValidators: true },
      ).lean();
      if (!updated) {
        throw new ExtraCreditHoursRequestError(
          409,
          "Only a pending extra-hours request can be withdrawn.",
        );
      }
      return {
        id: updated._id.toString(),
        status: "withdrawn" as const,
        withdrawnAt: withdrawnAt.toISOString(),
      };
    },

    async decideRequest(
      caller: Caller,
      requestId: string,
      input: { decision: "approved" | "rejected"; responseNote: string },
    ) {
      if (caller.role !== "coordinator") {
        throw new ExtraCreditHoursRequestError(403, "Coordinator access required.");
      }
      if (!Types.ObjectId.isValid(requestId)) {
        throw new ExtraCreditHoursRequestError(400, "Invalid extra-hours request identifier.");
      }
      const responseNote = input.responseNote.trim();
      if (!responseNote || responseNote.length > 500) {
        throw new ExtraCreditHoursRequestError(
          400,
          responseNote
            ? "Enter a response note of at most 500 characters."
            : "Enter a response note.",
        );
      }
      const existing = await decisionDeps.findRequest(requestId);
      if (!existing) {
        throw new ExtraCreditHoursRequestError(404, "Extra-hours request not found.");
      }
      if (existing.status !== "pending") {
        throw new ExtraCreditHoursRequestError(
          409,
          "This extra-hours request has already been decided.",
        );
      }
      if (input.decision === "approved") await confirmPendingApproval(existing);

      const decidedAt = new Date();
      const claimed = await decisionDeps.claimDecision(requestId, {
        status: input.decision === "approved" ? "awaiting-payment-choice" : "rejected",
        responseNote,
        decidedAt,
        ...(input.decision === "approved" ? { approvedAt: decidedAt } : {}),
      });
      if (!claimed || claimed.status === "pending") {
        throw new ExtraCreditHoursRequestError(
          409,
          "This extra-hours request has already been decided.",
        );
      }
      return {
        id: claimed.id,
        status: claimed.status,
        decision: input.decision,
        responseNote,
        decidedAt: decidedAt.toISOString(),
        settlementOption: null,
        settlementStatus: null,
      };
    },

    async listRequestingAdvisors(studentId?: string) {
      let studentUserIds: string[] | null = null;
      if (studentId) {
        const students = await searchDeps.findStudentsByStudentId(studentId);
        if (students.length === 0) return [];
        studentUserIds = students.map((student) => student.id);
      }
      const ids = await searchDeps.listAdvisorIds(studentUserIds);
      const advisors = [];
      for (const id of ids) {
        const identity = await searchDeps.getIdentity(id);
        advisors.push({ id, fullName: identity?.fullName ?? null });
      }
      return advisors.sort((left, right) =>
        (left.fullName ?? "").localeCompare(right.fullName ?? ""),
      );
    },

    async searchByStudentId(
      studentId?: string,
      filters: ExtraHoursSearchFilters = {},
    ): Promise<CoordinatorExtraHoursRequest[]> {
      if (!extraHoursSearchCriteria(filters).statuses) return [];
      let studentsById = new Map<string, { id: string; fullName: string; studentId: string }>();
      let studentUserIds: string[] | null = null;
      if (studentId) {
        const students = await searchDeps.findStudentsByStudentId(studentId);
        if (students.length === 0) return [];
        studentsById = new Map(students.map((student) => [student.id, student]));
        studentUserIds = [...studentsById.keys()];
      }
      const records = await searchDeps.listRequests(studentUserIds, filters);
      if (!studentId) {
        const students = await searchDeps.findStudentsByUserIds([
          ...new Set(records.map((record) => record.studentUserId)),
        ]);
        studentsById = new Map(students.map((student) => [student.id, student]));
      }
      const advisorNames = new Map<string, string | null>();
      for (const record of records) {
        if (!record.advisorUserId || advisorNames.has(record.advisorUserId)) continue;
        const identity = await searchDeps.getIdentity(record.advisorUserId);
        advisorNames.set(record.advisorUserId, identity?.fullName ?? null);
      }
      return records.flatMap((record) => {
        const student = studentsById.get(record.studentUserId);
        if (!student) return [];
        const requestedHours =
          record.requestedHours ??
          record.courses.reduce((total, course) => total + course.creditHours, 0);
        if (!Number.isInteger(requestedHours) || requestedHours < 1) return [];
        const courses = record.courses.map((course) => ({
          courseCode: course.courseCode,
          courseName: course.courseName,
          creditHours: course.creditHours,
          ...(course.classification === "repeated" || course.classification === "new"
            ? { classification: course.classification }
            : {}),
          pricePerHour: course.pricePerHour,
          subtotal: course.subtotal,
        }));
        return [
          {
            id: record.id,
            student,
            advisor: record.advisorUserId
              ? {
                  id: record.advisorUserId,
                  fullName: advisorNames.get(record.advisorUserId) ?? null,
                }
              : null,
            academicTermId: record.academicTermId,
            status: record.status,
            decision: record.requestHistory.decision.result,
            responseNote: record.responseNote,
            decidedAt: record.decidedAt ? record.decidedAt.toISOString() : null,
            settlementOption: mappedSettlementOption(record.status, record.reversalType),
            settlementStatus: record.settlementStatus,
            requestedHours,
            courses,
            eligibility: toCoordinatorEligibility(record.eligibilitySnapshot),
            totalCost: record.totalCost,
            submittedAt: record.submittedAt.toISOString(),
            requestHistory: record.requestHistory,
          },
        ];
      });
    },
  };
}

export const extraCreditHoursService = createExtraCreditHoursService();
