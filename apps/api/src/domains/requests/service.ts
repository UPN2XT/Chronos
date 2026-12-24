import { Types, type ClientSession } from "mongoose";
import {
  findAdvisingStudentProfileIdsBySearch,
  findAssignedAdvisingStudentProfileIds,
  getAdvisingStudentIdentityMap,
  getScheduleStudent,
  getStudentProfile,
  syncStudentStudyGroup,
  type CurrentAccount,
} from "../accounts/service.js";
import { StudentProfile } from "../accounts/model.js";
import { calendarService } from "../schedules/calendar-service.js";
import { getEligibleDestinationGroups, getStoredStudentSchedule } from "../schedules/service.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "../schedules/model.js";
import { scheduleStage } from "../schedules/visibility.js";
import {
  acquireOfferingTermMutation,
  prepareOfferingTermMutation,
  withOfferingMutation,
} from "../offerings/mutation.js";
import { getOfferingSlotCapacity, getTermOfferings, slotCapacity } from "../offerings/service.js";
import { getAcademicTerm, isBeforeTermDeadline } from "../terms/service.js";
import "../courses/model.js";
import { inspectAssignments, sessionsOverlap } from "../schedules/validation.js";
import { getCoursesByCodes } from "../courses/service.js";
import { getCourseCodeById } from "../courses/service.js";
import { SlotChangeRequest, SwapRequest } from "./model.js";
import { slotChangeReviewService } from "./slot-change-review-service.js";
import { notifyAssignedAdvisorOfSlotChange } from "./advisor-notifications.js";
import { notifySwapRequestCompleted, notifySwapRequestOpened } from "./student-notifications.js";
import { marketplaceMatchService } from "./match-service.js";
import { enqueueMarketplaceRematch } from "./match-rematch.js";
import {
  type CreateSlotChangeRequest,
  slotChangeRequestStatusSchema,
  swapRequestStatusSchema,
  type CompleteSwapRequestView,
  type CreateSwapRequest,
  type EligibleSwapRequestView,
  type MySwapRequestView,
  type SwapRequestView,
  type SlotChangeRequestView,
  type MySlotChangeRequestView,
  type StaffSlotChangeRequestView,
  type StaffSlotChangeRequestDetailView,
  type StaffSlotChangeRequestFilters,
  staffSlotChangeRequestDetailSchema,
  staffSlotChangeReviewDetailsSchema,
  slotChangeComparisonSchema,
  type SlotChangeComparison,
  type WithdrawSwapRequestView,
  type WithdrawSlotChangeRequestView,
} from "./contract.js";

export class SwapDestinationError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404,
    message: string,
  ) {
    super(message);
  }
}

export class SwapRequestError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export class SlotChangeRequestError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

type CreateSwapRequestRecord = {
  requester: Types.ObjectId;
  academicTermId: string;
  currentGroup: string;
  currentGroupTemplateId: Types.ObjectId | null;
  currentSchedule: SwapRequestView["currentSchedule"];
  desiredGroups: string[];
  desiredGroupTemplateIds: Types.ObjectId[];
  status: "Open";
};

type CreateSlotChangeRequestRecord = {
  requester: Types.ObjectId;
  academicTermId: string;
  scheduleId: string;
  scheduleRevision: number;
  courseCode: string;
  componentType: CreateSlotChangeRequest["componentType"];
  currentSlot: SlotChangeRequestView["currentSlot"];
  preferenceNote: string;
  status: "Pending";
};

type PopulatedSlotChangeCourse = { code: string; name: string };

type MySlotChangeRequestRecord = {
  _id: Types.ObjectId;
  academicTermId: string;
  scheduleId: string;
  scheduleRevision: number;
  courseCode: string;
  course: PopulatedSlotChangeCourse | null;
  componentType: string;
  currentSlot: MySlotChangeRequestView["currentSlot"];
  replacementSlot: MySlotChangeRequestView["replacementSlot"] | undefined;
  preferenceNote?: string;
  responseNote?: string | null;
  status: string;
  createdAt: Date;
};

type StaffRequesterProfile = {
  _id: Types.ObjectId;
  userId: string;
  studentId: string | null;
};

type StaffSlotChangeRequestRecord = Omit<MySlotChangeRequestRecord, "course"> & {
  requester: StaffRequesterProfile | null;
  course: PopulatedSlotChangeCourse | null;
};

type PopulatedStaffCourseDetails = Omit<StaffSlotChangeRequestDetailView["course"], "id"> & {
  _id: Types.ObjectId;
};

type StaffSlotChangeRequestDetailRecord = Omit<StaffSlotChangeRequestRecord, "course"> & {
  scheduleRevision: number;
  course: PopulatedStaffCourseDetails | null;
};

type StaffSlotChangeQuery = {
  requesterIds: readonly Types.ObjectId[] | null;
  searchRequesterIds?: readonly Types.ObjectId[];
  search?: string;
  courseCode?: string;
  status?: StaffSlotChangeRequestFilters["status"];
  createdAt?: { $gte?: Date; $lt?: Date };
};

type OwnedSlotChangeRequestStatus = { status: string } | null;
type WithdrawnSlotChangeRequestRecord = { _id: Types.ObjectId; status: "Withdrawn" } | null;

type PopulatedGroupTemplate = {
  _id: Types.ObjectId;
  academicTermId: string;
  major: string;
  semester: number;
  groupNumber: string;
  assignments: { courseCode: string; offeringRevision: number; slotIds: string[] }[];
};

type EligibleSwapRequestRecord = {
  _id: Types.ObjectId;
  requester: Types.ObjectId;
  academicTermId: string;
  currentGroup: string;
  currentGroupTemplateId: PopulatedGroupTemplate | null;
  currentSchedule: SwapRequestView["currentSchedule"];
  desiredGroups: string[];
  desiredGroupTemplateIds: (PopulatedGroupTemplate | null)[];
  status: string;
  createdAt: Date;
};

type EligibleRequesterProfile = {
  _id: Types.ObjectId;
  userId: string;
  currentAcademicTermId: string | null;
  major: string | null;
  currentSemester: number;
};

type EligibleRequesterSchedule = {
  _id: Types.ObjectId;
  studentUserId: string;
  academicTermId: string;
  kind: string;
  revision: number;
  standardTemplateId: string | null;
  groupNumber: string | null;
  assignments: { courseCode: string; offeringRevision: number; slotIds: string[] }[];
  validation?: {
    revision?: number | null;
    checkedAt?: Date | null;
    checkedBy?: string | null;
    blockingIssues?: string[];
  };
};

type EligibleRequesterWorkflow = {
  studentUserId: string;
  actions: {
    action: string;
    sourceId: string;
    revision?: number | null;
    actorRole?: string | null;
  }[];
};

type RequestScheduleSnapshot = {
  sessions: (Omit<SwapRequestView["currentSchedule"]["sessions"][number], "instructor"> & {
    instructor?: string | null;
  })[];
  daysOff: number[];
};

function asTemplateObjectId(value: string | null | undefined) {
  return value && Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;
}

function cairoDayStart(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  const utcGuess = Date.UTC(year!, month! - 1, day!);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(utcGuess));
  const local: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") local[part.type] = Number(part.value);
  }
  const localAsUtc = Date.UTC(
    local.year!,
    local.month! - 1,
    local.day!,
    local.hour!,
    local.minute!,
    local.second!,
  );
  return new Date(utcGuess - (localAsUtc - utcGuess));
}

function nextIsoDay(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
}

function submittedDateFilter(filters: StaffSlotChangeRequestFilters) {
  if (filters.date) {
    return { $gte: cairoDayStart(filters.date), $lt: cairoDayStart(nextIsoDay(filters.date)) };
  }
  if (filters.startDate || filters.endDate) {
    return {
      ...(filters.startDate ? { $gte: cairoDayStart(filters.startDate) } : {}),
      ...(filters.endDate ? { $lt: cairoDayStart(nextIsoDay(filters.endDate)) } : {}),
    };
  }
  return undefined;
}

export async function withdrawOpenSwapRequestsForStudents(
  requesterIds: readonly Types.ObjectId[],
  session: ClientSession,
) {
  if (requesterIds.length === 0) return;
  await SwapRequest.updateMany(
    { requester: { $in: [...requesterIds] }, status: "Open" },
    { $set: { status: "Withdrawn" } },
    { runValidators: true, session },
  );
}

const defaultDependencies = {
  startSession: () => SwapRequest.db.startSession(),
  prepareOfferingMutation: prepareOfferingTermMutation,
  acquireOfferingMutation: acquireOfferingTermMutation,
  getStudent: getScheduleStudent,
  getStudentProfile,
  getTerm: getAcademicTerm,
  getStudentSchedule: getStoredStudentSchedule,
  getGroupSchedules: (termId: string, courseCodes: readonly string[]) =>
    getEligibleDestinationGroups(termId, null, courseCodes),
  getWeeklySchedule: (caller: CurrentAccount) =>
    calendarService.getWeeklySchedule(caller, caller.id),
  getEligibleDestinationGroups,
  findOpenSwapRequest: async (requester: Types.ObjectId) =>
    Boolean(await SwapRequest.exists({ requester, status: "Open" })),
  findIncomingOpenSwapRequests: async (
    academicTermId: string,
    groupNumber: string,
    viewerProfileId: Types.ObjectId,
  ): Promise<EligibleSwapRequestRecord[]> => {
    const requests = await SwapRequest.find({
      status: "Open",
      academicTermId,
      desiredGroups: groupNumber,
      requester: { $ne: viewerProfileId },
    })
      .select(
        "requester academicTermId currentGroup currentGroupTemplateId currentSchedule desiredGroups desiredGroupTemplateIds status createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .populate<{ currentGroupTemplateId: PopulatedGroupTemplate | null }>(
        "currentGroupTemplateId",
        "academicTermId major semester groupNumber assignments",
      )
      .populate<{ desiredGroupTemplateIds: PopulatedGroupTemplate[] }>(
        "desiredGroupTemplateIds",
        "academicTermId major semester groupNumber assignments",
      )
      .lean();
    return requests as unknown as EligibleSwapRequestRecord[];
  },
  findRequesterProfiles: async (
    requesterIds: Types.ObjectId[],
    academicTermId: string,
  ): Promise<EligibleRequesterProfile[]> =>
    (await StudentProfile.find({
      _id: { $in: requesterIds },
      currentAcademicTermId: academicTermId,
    })
      .select("_id userId currentAcademicTermId major currentSemester")
      .lean()) as unknown as EligibleRequesterProfile[],
  findRequesterSchedules: async (
    userIds: string[],
    academicTermId: string,
  ): Promise<EligibleRequesterSchedule[]> =>
    (await StudentSchedule.find({ studentUserId: { $in: userIds }, academicTermId })
      .select(
        "_id studentUserId academicTermId kind revision standardTemplateId groupNumber assignments validation",
      )
      .lean()) as unknown as EligibleRequesterSchedule[],
  findRequesterWorkflows: async (
    userIds: string[],
    academicTermId: string,
  ): Promise<EligibleRequesterWorkflow[]> =>
    (await ScheduleWorkflow.find({ studentUserId: { $in: userIds }, academicTermId })
      .select("studentUserId actions.action actions.sourceId actions.revision actions.actorRole")
      .lean()) as unknown as EligibleRequesterWorkflow[],
  enqueueMarketplaceRematch: (academicTermId: string) => enqueueMarketplaceRematch(academicTermId),
  syncStudyGroup: syncStudentStudyGroup,
  invalidateMarketplaceMatchesForRequests: (
    requestIds: readonly Types.ObjectId[],
    reason: string,
    session: ClientSession,
  ) => marketplaceMatchService.invalidateMatchesForRequestIds(requestIds, reason, session),
  invalidateMarketplaceMatchesForStudents: (
    userIds: readonly string[],
    reason: string,
    session: ClientSession,
  ) => marketplaceMatchService.invalidateMatchesForStudentUserIds(userIds, reason, session),
  createSwapRequest: async (input: CreateSwapRequestRecord): Promise<SwapRequestView> => {
    // The Open request and the requester's notification commit together.
    const request = await SwapRequest.db.transaction(async (session) => {
      const [created] = await SwapRequest.create([input], { session });
      if (!created) throw new Error("Could not create the swap request.");
      await notifySwapRequestOpened(created, session);
      return created;
    });
    return {
      id: request._id.toString(),
      academicTermId: request.academicTermId,
      currentGroup: request.currentGroup,
      currentSchedule: request.currentSchedule as unknown as SwapRequestView["currentSchedule"],
      desiredGroups: [...request.desiredGroups],
      status: request.status as SwapRequestView["status"],
    };
  },
  createSlotChangeRequest: async (
    input: CreateSlotChangeRequestRecord,
  ): Promise<SlotChangeRequestView> =>
    withOfferingMutation(input.academicTermId, async (session) => {
      const currentSchedule = await StudentSchedule.findOne({
        _id: input.scheduleId,
        academicTermId: input.academicTermId,
      })
        .session(session)
        .lean();
      const workflow = currentSchedule
        ? await ScheduleWorkflow.findOne({
            studentUserId: currentSchedule.studentUserId,
            academicTermId: input.academicTermId,
          })
            .session(session)
            .lean()
        : null;
      if (
        !currentSchedule ||
        currentSchedule.revision !== input.scheduleRevision ||
        scheduleStage(
          currentSchedule.kind,
          currentSchedule._id.toString(),
          currentSchedule.revision,
          workflow?.actions ?? [],
        ) !== "review-ready"
      ) {
        throw new SlotChangeRequestError(
          409,
          "Your schedule is no longer Ready for Student Review. Refresh it before requesting a slot change.",
        );
      }

      // The term lock serializes the final-stage check, duplicate check and insert.
      const pending = await SlotChangeRequest.exists({
        requester: input.requester,
        academicTermId: input.academicTermId,
        courseCode: input.courseCode,
        componentType: input.componentType,
        "currentSlot.id": input.currentSlot.id,
        status: "Pending",
      }).session(session);
      if (pending) {
        throw new SlotChangeRequestError(
          409,
          "You already have a pending change request for this slot. Withdraw it before submitting another.",
        );
      }
      const [request] = await SlotChangeRequest.create([input], { session });
      if (!request) throw new Error("Could not create the slot-change request.");
      await notifyAssignedAdvisorOfSlotChange(
        "submitted",
        input.requester,
        { ...input, requestId: request._id.toString() },
        session,
        request.createdAt,
      );
      return {
        id: request._id.toString(),
        academicTermId: request.academicTermId,
        scheduleId: request.scheduleId,
        scheduleRevision: request.scheduleRevision,
        courseCode: request.courseCode,
        componentType: request.componentType as SlotChangeRequestView["componentType"],
        currentSlot: request.currentSlot as unknown as SlotChangeRequestView["currentSlot"],
        preferenceNote: request.preferenceNote,
        submittedAt: request.createdAt.toISOString(),
        status: request.status as SlotChangeRequestView["status"],
      };
    }),
  findMySlotChangeRequests: async (
    requester: Types.ObjectId,
  ): Promise<MySlotChangeRequestRecord[]> =>
    (await SlotChangeRequest.find({ requester })
      .select(
        "academicTermId scheduleId scheduleRevision courseCode componentType currentSlot replacementSlot preferenceNote responseNote status createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .populate<{ course: PopulatedSlotChangeCourse | null }>("course", "code name")
      .lean()) as unknown as MySlotChangeRequestRecord[],
  findAssignedAdvisingStudentProfileIds,
  findStaffSlotChangeRequests: async (
    requesterIds: readonly Types.ObjectId[] | null,
  ): Promise<StaffSlotChangeRequestRecord[]> => {
    if (requesterIds?.length === 0) return [];
    const query = requesterIds ? { requester: { $in: [...requesterIds] } } : {};
    return (await SlotChangeRequest.find(query)
      .select(
        "requester academicTermId scheduleId scheduleRevision courseCode componentType currentSlot replacementSlot preferenceNote responseNote status createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .populate<{ requester: StaffRequesterProfile | null }>("requester", "studentId userId")
      .populate<{ course: PopulatedSlotChangeCourse | null }>("course", "code name")
      .lean()) as unknown as StaffSlotChangeRequestRecord[];
  },
  findStaffSlotChangeRequestById: async (
    id: Types.ObjectId,
    requesterIds: readonly Types.ObjectId[] | null,
  ): Promise<StaffSlotChangeRequestDetailRecord | null> => {
    if (requesterIds?.length === 0) return null;
    const query = {
      _id: id,
      ...(requesterIds ? { requester: { $in: [...requesterIds] } } : {}),
    };
    return (await SlotChangeRequest.findOne(query)
      .select(
        "requester academicTermId scheduleId scheduleRevision courseCode componentType currentSlot replacementSlot preferenceNote responseNote status createdAt",
      )
      .populate<{ requester: StaffRequesterProfile | null }>("requester", "studentId userId")
      .populate<{ course: PopulatedStaffCourseDetails | null }>(
        "course",
        "code name creditHours courseType faculty majors recommendedSemesters offeringSeasons prerequisites requiredSessions",
      )
      .lean()) as unknown as StaffSlotChangeRequestDetailRecord | null;
  },
  getOfferingSlotCapacity,
  getComparisonOfferings: getTermOfferings,
  getComparisonCourses: getCoursesByCodes,
  findFilteredStaffSlotChangeRequests: async (
    filters: StaffSlotChangeQuery,
  ): Promise<StaffSlotChangeRequestRecord[]> => {
    const clauses: Record<string, unknown>[] = [];
    if (filters.requesterIds) {
      if (filters.requesterIds.length === 0) return [];
      clauses.push({ requester: { $in: [...filters.requesterIds] } });
    }
    if (filters.status) clauses.push({ status: filters.status });
    if (filters.courseCode) clauses.push({ courseCode: filters.courseCode });
    if (filters.createdAt) clauses.push({ createdAt: filters.createdAt });

    if (filters.search) {
      const searchAlternatives: Record<string, unknown>[] = [];
      if (filters.searchRequesterIds?.length) {
        searchAlternatives.push({ requester: { $in: [...filters.searchRequesterIds] } });
      }
      const escapedSearch = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      searchAlternatives.push({ courseCode: { $regex: escapedSearch, $options: "i" } });
      clauses.push({ $or: searchAlternatives });
    }

    const query = clauses.length > 1 ? { $and: clauses } : (clauses[0] ?? {});
    return (await SlotChangeRequest.find(query)
      .select(
        "requester academicTermId scheduleId scheduleRevision courseCode componentType currentSlot replacementSlot preferenceNote responseNote status createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .populate<{ requester: StaffRequesterProfile | null }>("requester", "studentId userId")
      .populate<{ course: PopulatedSlotChangeCourse | null }>("course", "code name")
      .lean()) as unknown as StaffSlotChangeRequestRecord[];
  },
  findAdvisingStudentProfileIdsBySearch,
  getCourseCodeById,
  getAdvisingStudentIdentityMap,
  findOwnedSlotChangeRequestStatus: async (
    id: Types.ObjectId,
    requester: Types.ObjectId,
  ): Promise<OwnedSlotChangeRequestStatus> =>
    (await SlotChangeRequest.findOne({ _id: id, requester })
      .select("status")
      .lean()) as OwnedSlotChangeRequestStatus,
  withdrawPendingSlotChangeRequest: async (
    id: Types.ObjectId,
    requester: Types.ObjectId,
  ): Promise<WithdrawnSlotChangeRequestRecord> =>
    // The conditional withdrawal and the advisor notice commit together.
    SlotChangeRequest.db.transaction(async (session) => {
      const request = await SlotChangeRequest.findOneAndUpdate(
        { _id: id, requester, status: "Pending" },
        { $set: { status: "Withdrawn" } },
        { returnDocument: "after", runValidators: true, session },
      )
        .select("_id status courseCode componentType currentSlot")
        .lean();
      if (!request) return null;
      await notifyAssignedAdvisorOfSlotChange(
        "withdrawn",
        requester,
        { ...request, requestId: request._id.toString() },
        session,
      );
      return { _id: request._id, status: "Withdrawn" as const };
    }),
  now: () => new Date(),
};

function isDuplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function courseCodeSet(codes: readonly string[]) {
  return [...new Set(codes)].sort();
}

function sameCourseCodeSet(left: readonly string[], right: readonly string[]) {
  const leftSet = courseCodeSet(left);
  const rightSet = courseCodeSet(right);
  return (
    leftSet.length === rightSet.length && leftSet.every((code, index) => code === rightSet[index])
  );
}

function scheduleAssignmentKey(
  assignments: readonly {
    courseCode: string;
    offeringRevision: number;
    slotIds: readonly string[];
  }[],
) {
  return JSON.stringify(
    assignments
      .map((assignment) => ({
        courseCode: assignment.courseCode,
        offeringRevision: assignment.offeringRevision,
        slotIds: [...assignment.slotIds].sort(),
      }))
      .sort((left, right) => left.courseCode.localeCompare(right.courseCode)),
  );
}

function scheduleSessionKey(
  sessions: readonly EligibleSwapRequestView["currentGroup"]["sessions"][number][],
) {
  return JSON.stringify(
    sessions
      .map(({ instructor: _instructor, ...session }) => session)
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
}

function sameNumberSet(left: readonly number[], right: readonly number[]) {
  const leftSet = [...new Set(left)].sort((a, b) => a - b);
  const rightSet = [...new Set(right)].sort((a, b) => a - b);
  return (
    leftSet.length === rightSet.length && leftSet.every((day, index) => day === rightSet[index])
  );
}

export function createRequestsService(overrides: Partial<typeof defaultDependencies> = {}) {
  const deps = { ...defaultDependencies, ...overrides };

  // Marketplace rematching runs after the business transaction commits; the job row retries.
  async function enqueueRematch(academicTermIds: Iterable<string>) {
    for (const academicTermId of new Set(academicTermIds)) {
      if (!academicTermId) continue;
      try {
        await deps.enqueueMarketplaceRematch(academicTermId);
      } catch (error) {
        console.error("Unable to enqueue marketplace rematch", academicTermId, error);
      }
    }
  }

  // One authorization boundary for details and comparison, including masked scope failures.
  async function staffRequest(caller: CurrentAccount, requestId: string) {
    if (caller.role !== "advisor" && caller.role !== "coordinator") {
      throw new SlotChangeRequestError(
        403,
        "Only Advisors and Coordinators may view advising-student slot-change request details.",
      );
    }
    if (!/^[a-f\d]{24}$/i.test(requestId)) {
      throw new SlotChangeRequestError(400, "Invalid slot-change request identifier.");
    }

    const requesterIds =
      caller.role === "advisor"
        ? await deps.findAssignedAdvisingStudentProfileIds(caller.id)
        : null;
    const request = await deps.findStaffSlotChangeRequestById(
      new Types.ObjectId(requestId),
      requesterIds,
    );
    if (!request) throw new SlotChangeRequestError(404, "Slot-change request not found.");

    const profile = request.requester;
    const identity = profile
      ? (await deps.getAdvisingStudentIdentityMap([profile.userId])).get(profile.userId)
      : undefined;
    if (!profile || !identity) {
      throw new SlotChangeRequestError(404, "Slot-change request not found.");
    }
    return { request, identity, profile };
  }

  async function getStaffSlotChangeRequestById(
    caller: CurrentAccount,
    requestId: string,
  ): Promise<StaffSlotChangeRequestDetailView> {
    const { request, identity, profile } = await staffRequest(caller, requestId);
    if (!request.course) {
      throw new SlotChangeRequestError(404, "Course details for this request were not found.");
    }
    const capacity = await deps.getOfferingSlotCapacity(
      request.academicTermId,
      request.course.code,
      request.currentSlot.id,
    );
    return staffSlotChangeRequestDetailSchema.parse({
      id: request._id.toString(),
      academicTermId: request.academicTermId,
      scheduleRevision: request.scheduleRevision,
      student: { fullName: identity.fullName, studentId: profile.studentId ?? null },
      course: {
        id: request.course._id.toString(),
        code: request.course.code,
        name: request.course.name,
        creditHours: request.course.creditHours,
        courseType: request.course.courseType,
        faculty: request.course.faculty,
        majors: request.course.majors,
        recommendedSemesters: request.course.recommendedSemesters,
        offeringSeasons: request.course.offeringSeasons,
        prerequisites: request.course.prerequisites,
        ...(request.course.requiredSessions !== undefined
          ? { requiredSessions: request.course.requiredSessions }
          : {}),
      },
      componentType: request.componentType,
      currentSlot: { ...request.currentSlot, capacity },
      replacementSlot: request.replacementSlot ?? null,
      preferenceNote: request.preferenceNote ?? "",
      responseNote: request.responseNote ?? null,
      submittedAt: request.createdAt.toISOString(),
      status: slotChangeRequestStatusSchema.parse(request.status),
    });
  }

  return {
    async getSlotChangeRequestDetails(caller: CurrentAccount, requestId: string) {
      const detail = await getStaffSlotChangeRequestById(caller, requestId);
      const review = await slotChangeReviewService.getDetails(caller, requestId);
      return staffSlotChangeReviewDetailsSchema.parse({ ...review, ...detail });
    },
    reviewSlotChangeRequest: slotChangeReviewService.review,
    async withdrawSwapRequest(
      caller: CurrentAccount,
      requestId: string,
    ): Promise<WithdrawSwapRequestView> {
      if (caller.role !== "normal-student") {
        throw new SwapRequestError(403, "Only normal students may withdraw their swap requests.");
      }
      if (!Types.ObjectId.isValid(requestId) || !/^[a-f\d]{24}$/i.test(requestId)) {
        throw new SwapRequestError(400, "Invalid swap request identifier.");
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id || !Types.ObjectId.isValid(profile._id.toString())) {
        throw new SwapRequestError(404, "Student profile not found.");
      }

      const objectId = new Types.ObjectId(requestId);
      const requesterId = new Types.ObjectId(profile._id.toString());
      const ownedRequest = await SwapRequest.findOne({ _id: objectId, requester: requesterId })
        .select("status academicTermId")
        .lean();

      if (!ownedRequest) {
        throw new SwapRequestError(404, "Swap request not found.");
      }
      if (ownedRequest.status !== "Open") {
        throw new SwapRequestError(409, "Only open swap requests can be withdrawn.");
      }

      // Keep ownership and status in the write filter so a concurrent status change cannot be overwritten.
      const withdrawnRequest = await SwapRequest.findOneAndUpdate(
        { _id: objectId, requester: requesterId, status: "Open" },
        { $set: { status: "Withdrawn" } },
        { returnDocument: "after", runValidators: true },
      )
        .select("_id status")
        .lean();

      if (!withdrawnRequest) {
        throw new SwapRequestError(409, "Only open swap requests can be withdrawn.");
      }

      // Release any active marketplace reservation tied to this preference.
      const rematchTermIds = new Set<string>(
        ownedRequest.academicTermId ? [ownedRequest.academicTermId] : [],
      );
      const session = await deps.startSession();
      try {
        session.startTransaction();
        const invalidated = await deps.invalidateMarketplaceMatchesForRequests(
          [objectId],
          "A participant withdrew their open swap preference.",
          session,
        );
        await session.commitTransaction();
        for (const termId of invalidated?.academicTermIds ?? []) rematchTermIds.add(termId);
      } catch (error) {
        if (session.inTransaction()) {
          try {
            await session.abortTransaction();
          } catch {
            // Preserve withdrawal success; matching can recover on the next scan.
          }
        }
        console.error("Unable to invalidate marketplace matches after withdrawal", error);
      } finally {
        await session.endSession();
      }
      await enqueueRematch(rematchTermIds);

      return { id: withdrawnRequest._id.toString(), status: "Withdrawn" };
    },

    async completeSwapRequest(
      caller: CurrentAccount,
      requestId: string,
    ): Promise<CompleteSwapRequestView> {
      if (caller.role !== "normal-student") {
        throw new SwapRequestError(403, "Only normal students may complete swap requests.");
      }
      if (!Types.ObjectId.isValid(requestId) || !/^[a-f\d]{24}$/i.test(requestId)) {
        throw new SwapRequestError(400, "Invalid swap request identifier.");
      }

      const objectId = new Types.ObjectId(requestId);
      const requestReference = await SwapRequest.findById(objectId).select("academicTermId").lean();
      if (!requestReference) throw new SwapRequestError(404, "Swap request not found.");
      await deps.prepareOfferingMutation(requestReference.academicTermId);
      const session = await deps.startSession();
      try {
        session.startTransaction();
        // Match schedule/template writers' catalogue-then-term lock order while using this
        // endpoint's explicit transaction session.
        await deps.acquireOfferingMutation(requestReference.academicTermId, session);

        const request = await SwapRequest.findById(objectId).session(session).lean();
        if (!request) throw new SwapRequestError(404, "Swap request not found.");
        if (request.academicTermId !== requestReference.academicTermId) {
          throw new SwapRequestError(409, "This swap request changed. Refresh and try again.");
        }
        if (request.status !== "Open") {
          throw new SwapRequestError(409, "This swap request is no longer open.");
        }

        const viewerProfile = await StudentProfile.findOne({ userId: caller.id })
          .session(session)
          .lean();
        const requesterProfile = await StudentProfile.findById(request.requester)
          .session(session)
          .lean();
        if (!viewerProfile || !requesterProfile) {
          throw new SwapRequestError(404, "Student profile not found.");
        }
        if (
          viewerProfile._id.toString() === requesterProfile._id.toString() ||
          !viewerProfile.currentAcademicTermId ||
          viewerProfile.currentAcademicTermId !== request.academicTermId ||
          requesterProfile.currentAcademicTermId !== request.academicTermId
        ) {
          throw new SwapRequestError(409, "This swap request is no longer eligible.");
        }

        const term = await deps.getTerm(request.academicTermId, session);
        if (!term) throw new SwapRequestError(404, "Academic term not found.");
        if (!isBeforeTermDeadline(term, "normal-student-schedule-swap", deps.now())) {
          throw new SwapRequestError(
            403,
            "The whole-schedule swap deadline for this term has passed.",
          );
        }

        const viewerSchedule = await StudentSchedule.findOne({
          studentUserId: caller.id,
          academicTermId: request.academicTermId,
        })
          .session(session)
          .lean();
        const requesterSchedule = await StudentSchedule.findOne({
          studentUserId: requesterProfile.userId,
          academicTermId: request.academicTermId,
        })
          .session(session)
          .lean();
        if (!viewerSchedule || !requesterSchedule) {
          throw new SwapRequestError(409, "Both students must have processed schedules to swap.");
        }
        if (
          viewerSchedule.kind !== "standard" ||
          requesterSchedule.kind !== "standard" ||
          !viewerSchedule.groupNumber ||
          !requesterSchedule.groupNumber ||
          viewerSchedule.groupNumber === requesterSchedule.groupNumber ||
          !viewerSchedule.standardTemplateId ||
          !requesterSchedule.standardTemplateId ||
          !Types.ObjectId.isValid(viewerSchedule.standardTemplateId) ||
          !Types.ObjectId.isValid(requesterSchedule.standardTemplateId) ||
          request.currentGroup !== requesterSchedule.groupNumber ||
          request.currentSchedule.scheduleId !== requesterSchedule._id.toString() ||
          request.currentSchedule.revision !== requesterSchedule.revision ||
          !request.desiredGroups.includes(viewerSchedule.groupNumber)
        ) {
          throw new SwapRequestError(409, "This swap request is no longer eligible.");
        }

        const viewerWorkflow = await ScheduleWorkflow.findOne({
          studentUserId: caller.id,
          academicTermId: request.academicTermId,
        })
          .session(session)
          .lean();
        const requesterWorkflow = await ScheduleWorkflow.findOne({
          studentUserId: requesterProfile.userId,
          academicTermId: request.academicTermId,
        })
          .session(session)
          .lean();
        const isProcessed = (
          schedule: NonNullable<typeof viewerSchedule>,
          workflow: typeof viewerWorkflow,
        ) =>
          Boolean(
            workflow &&
            scheduleStage(
              "standard",
              schedule._id.toString(),
              schedule.revision,
              workflow.actions,
            ) === "processed" &&
            schedule.validation?.revision === schedule.revision &&
            schedule.validation.checkedAt &&
            schedule.validation.checkedBy &&
            (schedule.validation.blockingIssues?.length ?? 0) === 0,
          );
        if (
          !isProcessed(viewerSchedule, viewerWorkflow) ||
          !isProcessed(requesterSchedule, requesterWorkflow)
        ) {
          throw new SwapRequestError(409, "Both students must have processed schedules to swap.");
        }

        const viewerCourseCodes = courseCodeSet(viewerSchedule.requiredCourseCodes);
        const requesterCourseCodes = courseCodeSet(requesterSchedule.requiredCourseCodes);
        if (
          viewerCourseCodes.length === 0 ||
          !sameCourseCodeSet(viewerCourseCodes, requesterCourseCodes) ||
          !sameCourseCodeSet(
            viewerCourseCodes,
            viewerSchedule.assignments.map((assignment) => assignment.courseCode),
          ) ||
          !sameCourseCodeSet(
            requesterCourseCodes,
            requesterSchedule.assignments.map((assignment) => assignment.courseCode),
          ) ||
          !sameCourseCodeSet(
            requesterCourseCodes,
            request.currentSchedule.sessions.map((item) => item.courseCode),
          )
        ) {
          throw new SwapRequestError(
            409,
            "Both students must have the same registered course set.",
          );
        }

        // A group number identifies a template within a major and semester. Requiring the same
        // cohort prevents a swapped template reference from invalidating either student's schedule.
        if (
          !viewerProfile.major ||
          viewerProfile.major !== requesterProfile.major ||
          viewerProfile.currentSemester !== requesterProfile.currentSemester
        ) {
          throw new SwapRequestError(
            409,
            "These students do not share compatible schedule groups.",
          );
        }

        const viewerTemplate = await StandardScheduleTemplate.findById(
          viewerSchedule.standardTemplateId,
        )
          .session(session)
          .lean();
        const requesterTemplate = await StandardScheduleTemplate.findById(
          requesterSchedule.standardTemplateId,
        )
          .session(session)
          .lean();
        const requesterTemplateId = requesterTemplate?._id.toString();
        const viewerTemplateId = viewerTemplate?._id.toString();
        const validTemplate = (
          template: typeof viewerTemplate,
          profile: typeof viewerProfile,
          schedule: typeof viewerSchedule,
        ) =>
          Boolean(
            template?.published &&
            template.academicTermId === request.academicTermId &&
            template.major === profile.major &&
            template.semester === profile.currentSemester &&
            template.groupNumber === schedule.groupNumber &&
            scheduleAssignmentKey(template.assignments) ===
              scheduleAssignmentKey(schedule.assignments),
          );
        if (
          !validTemplate(viewerTemplate, viewerProfile, viewerSchedule) ||
          !validTemplate(requesterTemplate, requesterProfile, requesterSchedule) ||
          !request.currentGroupTemplateId ||
          request.currentGroupTemplateId.toString() !== requesterTemplateId ||
          !request.desiredGroupTemplateIds.some((id) => id.toString() === viewerTemplateId)
        ) {
          throw new SwapRequestError(
            409,
            "The published group schedules have changed. Refresh and try again.",
          );
        }

        // Claim the Open request before changing schedules. This conditional write is in the
        // transaction, so concurrent completions serialize on the request and only one commits.
        const claimed = await SwapRequest.findOneAndUpdate(
          { _id: objectId, academicTermId: request.academicTermId, status: "Open" },
          { $set: { status: "Completed", completionSource: "manual" } },
          { returnDocument: "after", runValidators: true, session },
        ).lean();
        if (!claimed) {
          throw new SwapRequestError(409, "This swap request was completed by another student.");
        }

        const now = deps.now();
        const nextViewerRevision = viewerSchedule.revision + 1;
        const nextRequesterRevision = requesterSchedule.revision + 1;
        const viewerUpdate = await StudentSchedule.updateOne(
          {
            _id: viewerSchedule._id,
            studentUserId: caller.id,
            academicTermId: request.academicTermId,
            revision: viewerSchedule.revision,
            standardTemplateId: viewerSchedule.standardTemplateId,
            groupNumber: viewerSchedule.groupNumber,
          },
          {
            $set: {
              revision: nextViewerRevision,
              standardTemplateId: requesterSchedule.standardTemplateId,
              groupNumber: requesterSchedule.groupNumber,
              assignments: requesterSchedule.assignments,
              validation: {
                revision: nextViewerRevision,
                checkedAt: now,
                checkedBy: caller.id,
                blockingIssues: [],
              },
            },
          },
          { runValidators: true, session },
        );
        const requesterUpdate = await StudentSchedule.updateOne(
          {
            _id: requesterSchedule._id,
            studentUserId: requesterProfile.userId,
            academicTermId: request.academicTermId,
            revision: requesterSchedule.revision,
            standardTemplateId: requesterSchedule.standardTemplateId,
            groupNumber: requesterSchedule.groupNumber,
          },
          {
            $set: {
              revision: nextRequesterRevision,
              standardTemplateId: viewerSchedule.standardTemplateId,
              groupNumber: viewerSchedule.groupNumber,
              assignments: viewerSchedule.assignments,
              validation: {
                revision: nextRequesterRevision,
                checkedAt: now,
                checkedBy: caller.id,
                blockingIssues: [],
              },
            },
          },
          { runValidators: true, session },
        );
        if (viewerUpdate.matchedCount !== 1 || requesterUpdate.matchedCount !== 1) {
          throw new SwapRequestError(409, "A student schedule changed while completing this swap.");
        }
        // StudentSchedule.groupNumber is authoritative; keep the profile roster group in step.
        await deps.syncStudyGroup(viewerProfile._id, requesterSchedule.groupNumber, session);
        await deps.syncStudyGroup(requesterProfile._id, viewerSchedule.groupNumber, session);

        const viewerWorkflowUpdate = await ScheduleWorkflow.updateOne(
          { studentUserId: caller.id, academicTermId: request.academicTermId },
          {
            $push: {
              actions: {
                action: "swap-completed",
                occurredAt: now,
                actorUserId: caller.id,
                sourceId: viewerSchedule._id.toString(),
                revision: nextViewerRevision,
              },
            },
          },
          { runValidators: true, session },
        );
        const requesterWorkflowUpdate = await ScheduleWorkflow.updateOne(
          { studentUserId: requesterProfile.userId, academicTermId: request.academicTermId },
          {
            $push: {
              actions: {
                action: "swap-completed",
                occurredAt: now,
                actorUserId: caller.id,
                sourceId: requesterSchedule._id.toString(),
                revision: nextRequesterRevision,
              },
            },
          },
          { runValidators: true, session },
        );
        if (viewerWorkflowUpdate.matchedCount !== 1 || requesterWorkflowUpdate.matchedCount !== 1) {
          throw new SwapRequestError(
            409,
            "A student schedule workflow changed while completing this swap.",
          );
        }

        // Manual completion must invalidate any active marketplace matches for these students
        // before leftover Open preferences are withdrawn, so a marketplace execution cannot
        // proceed on stale schedule revisions.
        const invalidated = await deps.invalidateMarketplaceMatchesForStudents(
          [viewerProfile.userId, requesterProfile.userId],
          "A participant completed a manual whole-schedule swap.",
          session,
        );

        // The target request is already Completed above, so this only closes any other Open
        // requests belonging to either participant. Keep the cleanup in this transaction so
        // neither participant can retain an active request for their previous group.
        await withdrawOpenSwapRequestsForStudents(
          [viewerProfile._id, requesterProfile._id],
          session,
        );
        // Notify both participants in this transaction; cleanup withdrawals are silent.
        await notifySwapRequestCompleted(
          {
            requestId: objectId.toString(),
            requesterUserId: requesterProfile.userId,
            requesterPreviousGroup: requesterSchedule.groupNumber,
            completerUserId: viewerProfile.userId,
            completerPreviousGroup: viewerSchedule.groupNumber,
            occurredAt: now,
          },
          session,
        );

        await session.commitTransaction();
        await enqueueRematch([request.academicTermId, ...(invalidated?.academicTermIds ?? [])]);
        return {
          id: objectId.toString(),
          status: "Completed",
          newGroupNumber: requesterSchedule.groupNumber,
        };
      } catch (error) {
        if (session.inTransaction()) {
          try {
            await session.abortTransaction();
          } catch {
            // Preserve the original failure; the driver will clean up the session on close.
          }
        }
        if (error instanceof SwapRequestError) throw error;
        const mongoError = error as {
          code?: number;
          hasErrorLabel?: (label: string) => boolean;
        };
        if (
          mongoError.code === 112 ||
          mongoError.code === 251 ||
          mongoError.hasErrorLabel?.("TransientTransactionError")
        ) {
          throw new SwapRequestError(409, "This swap changed concurrently. Refresh and try again.");
        }
        throw error;
      } finally {
        await session.endSession();
      }
    },

    async getMySwapRequests(caller: CurrentAccount): Promise<MySwapRequestView[]> {
      if (caller.role !== "normal-student") {
        throw new SwapRequestError(403, "Only normal students may view their swap requests.");
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id || !Types.ObjectId.isValid(profile._id.toString())) {
        throw new SwapRequestError(404, "Student profile not found.");
      }

      // requester is a BSON ObjectId ref to StudentProfile; cast explicitly before querying.
      const requesterId = new Types.ObjectId(profile._id.toString());
      const requests = await SwapRequest.find({ requester: requesterId })
        .sort({ createdAt: -1, _id: -1 })
        .populate<{ currentGroupTemplateId: PopulatedGroupTemplate | null }>(
          "currentGroupTemplateId",
          "academicTermId major semester groupNumber assignments",
        )
        .populate<{ desiredGroupTemplateIds: PopulatedGroupTemplate[] }>(
          "desiredGroupTemplateIds",
          "academicTermId major semester groupNumber assignments",
        )
        .lean();

      return Promise.all(
        requests.map(async (request) => {
          const courseCodes = [
            ...new Set(request.currentSchedule.sessions.map((session) => session.courseCode)),
          ].sort();
          const availableGroupSchedules = courseCodes.length
            ? await deps.getGroupSchedules(request.academicTermId, courseCodes)
            : [];
          const groupSchedules = availableGroupSchedules.filter(
            (group) => group.major === profile.major && group.semester === profile.currentSemester,
          );
          const groupScheduleByNumber = new Map(
            groupSchedules.map((group) => [group.groupNumber, group]),
          );
          const populatedDesiredByNumber = new Map(
            request.desiredGroupTemplateIds.map((template) => [template.groupNumber, template]),
          );

          const toGroupDetails = (
            groupNumber: string,
            template: PopulatedGroupTemplate | null,
            snapshot?: RequestScheduleSnapshot,
          ) => {
            const schedule = groupScheduleByNumber.get(groupNumber);
            const assignments = template?.assignments ?? [];
            const codes = snapshot
              ? [...new Set(snapshot.sessions.map((session) => session.courseCode))].sort()
              : (schedule?.courseCodes ??
                [...new Set(assignments.map((a) => a.courseCode))].sort());
            return {
              templateId: template?._id.toString() ?? schedule?.templateId ?? null,
              groupNumber,
              major: template?.major ?? schedule?.major ?? profile.major ?? null,
              semester: template?.semester ?? schedule?.semester ?? profile.currentSemester ?? null,
              courseCodes: codes,
              sessions: snapshot
                ? snapshot.sessions.map((session) => ({
                    ...session,
                    instructor: session.instructor ?? null,
                  }))
                : (schedule?.sessions ?? []),
              daysOff: snapshot?.daysOff ?? schedule?.daysOff ?? [],
            };
          };

          return {
            id: request._id.toString(),
            academicTermId: request.academicTermId,
            currentGroup: toGroupDetails(
              request.currentGroup,
              request.currentGroupTemplateId,
              request.currentSchedule,
            ),
            desiredGroups: request.desiredGroups.map((groupNumber) =>
              toGroupDetails(groupNumber, populatedDesiredByNumber.get(groupNumber) ?? null),
            ),
            submittedAt: request.createdAt.toISOString(),
            status: swapRequestStatusSchema.parse(request.status),
          };
        }),
      );
    },

    async getEligibleSwapRequests(caller: CurrentAccount): Promise<EligibleSwapRequestView[]> {
      if (caller.role !== "normal-student") {
        throw new SwapRequestError(
          403,
          "Only normal students may view eligible open swap requests.",
        );
      }

      const viewerProfile = await deps.getStudentProfile(caller.id);
      if (!viewerProfile?._id || !Types.ObjectId.isValid(viewerProfile._id.toString())) {
        throw new SwapRequestError(404, "Student profile not found.");
      }
      if (!viewerProfile.currentAcademicTermId) return [];

      const viewerProfileId = new Types.ObjectId(viewerProfile._id.toString());
      const weeklySchedule = await deps.getWeeklySchedule(caller);
      const viewerSchedule = weeklySchedule.schedule;
      if (
        weeklySchedule.availability !== "available" ||
        !viewerSchedule ||
        viewerSchedule.kind !== "standard" ||
        viewerSchedule.stage !== "processed" ||
        !viewerSchedule.groupNumber ||
        viewerSchedule.term.id !== viewerProfile.currentAcademicTermId
      ) {
        return [];
      }

      const termId = viewerProfile.currentAcademicTermId;
      const viewerRecord = await deps.getStudentSchedule(caller.id, termId);
      if (
        !viewerRecord ||
        viewerRecord.kind !== "standard" ||
        viewerRecord._id.toString() !== viewerSchedule.id ||
        viewerRecord.revision !== viewerSchedule.revision ||
        viewerRecord.groupNumber !== viewerSchedule.groupNumber
      ) {
        return [];
      }

      const viewerCourseCodes = courseCodeSet(
        viewerRecord.assignments.map((assignment) => assignment.courseCode),
      );
      if (
        viewerCourseCodes.length === 0 ||
        !sameCourseCodeSet(
          viewerCourseCodes,
          viewerSchedule.sessions.map((session) => session.courseCode),
        )
      ) {
        return [];
      }

      // This lookup validates published group templates and their complete slot assignments.
      const validGroupSchedules = await deps.getGroupSchedules(termId, viewerCourseCodes);
      const viewerGroupIsProcessed = validGroupSchedules.some(
        (group) =>
          group.templateId === viewerRecord.standardTemplateId &&
          group.groupNumber === viewerRecord.groupNumber &&
          group.major === viewerProfile.major &&
          group.semester === viewerProfile.currentSemester &&
          group.academicTermId === termId,
      );
      if (!viewerGroupIsProcessed) return [];

      const incomingRequests = await deps.findIncomingOpenSwapRequests(
        termId,
        viewerSchedule.groupNumber,
        viewerProfileId,
      );
      const requesterIds = [
        ...new Map(
          incomingRequests
            .filter((request) => Types.ObjectId.isValid(request.requester?.toString() ?? ""))
            .map((request) => {
              const id = new Types.ObjectId(request.requester.toString());
              return [id.toString(), id] as const;
            }),
        ).values(),
      ];
      if (requesterIds.length === 0) return [];

      const requesterProfiles = await deps.findRequesterProfiles(requesterIds, termId);
      const userIds = requesterProfiles.map((profile) => profile.userId);
      if (userIds.length === 0) return [];
      const [requesterSchedules, requesterWorkflows] = await Promise.all([
        deps.findRequesterSchedules(userIds, termId),
        deps.findRequesterWorkflows(userIds, termId),
      ]);

      const profileById = new Map(
        requesterProfiles.map((profile) => [profile._id.toString(), profile]),
      );
      const scheduleByUserId = new Map(
        requesterSchedules.map((schedule) => [schedule.studentUserId, schedule]),
      );
      const workflowByUserId = new Map(
        requesterWorkflows.map((workflow) => [workflow.studentUserId, workflow]),
      );
      const validGroupByTemplateId = new Map(
        validGroupSchedules.map((group) => [group.templateId, group]),
      );

      const eligible: EligibleSwapRequestView[] = [];
      for (const request of incomingRequests) {
        if (
          !Types.ObjectId.isValid(request.requester?.toString() ?? "") ||
          request.status !== "Open" ||
          request.academicTermId !== termId ||
          !request.desiredGroups.includes(viewerSchedule.groupNumber)
        ) {
          continue;
        }

        const requesterId = request.requester.toString();
        if (requesterId === viewerProfileId.toString()) continue;
        const profile = profileById.get(requesterId);
        if (
          !profile ||
          profile.currentAcademicTermId !== termId ||
          profile.major !== viewerProfile.major ||
          profile.currentSemester !== viewerProfile.currentSemester
        ) {
          continue;
        }

        const schedule = scheduleByUserId.get(profile.userId);
        const workflow = workflowByUserId.get(profile.userId);
        if (
          !schedule ||
          !workflow ||
          schedule.academicTermId !== termId ||
          schedule.kind !== "standard" ||
          !schedule.groupNumber ||
          schedule.groupNumber !== request.currentGroup ||
          !schedule.standardTemplateId ||
          !Types.ObjectId.isValid(schedule.standardTemplateId) ||
          scheduleStage(
            "standard",
            schedule._id.toString(),
            schedule.revision,
            workflow.actions,
          ) !== "processed" ||
          schedule.validation?.revision !== schedule.revision ||
          !schedule.validation.checkedAt ||
          !schedule.validation.checkedBy ||
          (schedule.validation.blockingIssues?.length ?? 0) > 0 ||
          request.currentSchedule.scheduleId !== schedule._id.toString() ||
          request.currentSchedule.revision !== schedule.revision
        ) {
          continue;
        }

        const requesterCourseCodes = courseCodeSet(
          schedule.assignments.map((assignment) => assignment.courseCode),
        );
        const snapshotCourseCodes = courseCodeSet(
          request.currentSchedule.sessions.map((session) => session.courseCode),
        );
        if (
          !sameCourseCodeSet(requesterCourseCodes, viewerCourseCodes) ||
          !sameCourseCodeSet(snapshotCourseCodes, viewerCourseCodes) ||
          request.currentSchedule.sessions.length === 0
        ) {
          continue;
        }

        const currentGroupSchedule = validGroupByTemplateId.get(schedule.standardTemplateId);
        const currentTemplate = request.currentGroupTemplateId;
        if (
          !currentGroupSchedule ||
          currentGroupSchedule.groupNumber !== request.currentGroup ||
          currentGroupSchedule.major !== profile.major ||
          currentGroupSchedule.semester !== profile.currentSemester ||
          currentGroupSchedule.academicTermId !== termId ||
          !currentTemplate ||
          currentTemplate._id.toString() !== schedule.standardTemplateId ||
          currentTemplate.groupNumber !== request.currentGroup ||
          currentTemplate.academicTermId !== termId ||
          currentTemplate.major !== profile.major ||
          currentTemplate.semester !== profile.currentSemester ||
          scheduleAssignmentKey(currentTemplate.assignments) !==
            scheduleAssignmentKey(schedule.assignments) ||
          scheduleSessionKey(request.currentSchedule.sessions) !==
            scheduleSessionKey(currentGroupSchedule.sessions) ||
          !sameNumberSet(request.currentSchedule.daysOff, currentGroupSchedule.daysOff)
        ) {
          continue;
        }

        const desiredGroups = request.desiredGroups.map((groupNumber) => {
          const desiredTemplate = request.desiredGroupTemplateIds.find(
            (template) => template?.groupNumber === groupNumber,
          );
          const resolvedSchedule = desiredTemplate
            ? validGroupByTemplateId.get(desiredTemplate._id.toString())
            : validGroupSchedules.find(
                (group) =>
                  group.groupNumber === groupNumber &&
                  group.major === profile.major &&
                  group.semester === profile.currentSemester,
              );
          const courseCodes =
            resolvedSchedule?.courseCodes ??
            desiredTemplate?.assignments.map((assignment) => assignment.courseCode).sort() ??
            requesterCourseCodes;

          return {
            templateId: resolvedSchedule?.templateId ?? desiredTemplate?._id.toString() ?? null,
            groupNumber,
            major: resolvedSchedule?.major ?? desiredTemplate?.major ?? profile.major,
            semester:
              resolvedSchedule?.semester ?? desiredTemplate?.semester ?? profile.currentSemester,
            courseCodes,
            assignments:
              desiredTemplate?.assignments.map((assignment) => ({
                courseCode: assignment.courseCode,
                slotIds: [...assignment.slotIds],
              })) ?? [],
            sessions: resolvedSchedule?.sessions ?? [],
            daysOff: resolvedSchedule?.daysOff ?? [],
          };
        });

        eligible.push({
          id: request._id.toString(),
          academicTermId: termId,
          currentGroup: {
            templateId: currentGroupSchedule.templateId,
            groupNumber: request.currentGroup,
            major: currentGroupSchedule.major,
            semester: currentGroupSchedule.semester,
            courseCodes: requesterCourseCodes,
            assignments: schedule.assignments.map((assignment) => ({
              courseCode: assignment.courseCode,
              slotIds: [...assignment.slotIds],
            })),
            sessions: request.currentSchedule.sessions.map((session) => ({
              ...session,
              instructor: session.instructor ?? null,
            })),
            daysOff: [...request.currentSchedule.daysOff],
          },
          desiredGroups,
          submittedAt: request.createdAt.toISOString(),
          status: "Open",
        });
      }

      return eligible;
    },

    async getSwapDestinations(
      caller: CurrentAccount,
      targetStudentId?: string,
    ): Promise<import("./contract.js").SwapDestinationsView> {
      const isNormalStudent = caller.role === "normal-student";
      const isStaff = ["coordinator", "administrator"].includes(caller.role);

      if (!isNormalStudent && !isStaff) {
        throw new SwapDestinationError(
          403,
          "Only normal students may view eligible whole-schedule swap destination groups.",
        );
      }

      if (caller.role.endsWith("student") && targetStudentId && targetStudentId !== caller.id) {
        throw new SwapDestinationError(403, "You may view only your own swap destinations.");
      }

      const studentId = isStaff ? (targetStudentId ?? caller.id) : caller.id;

      const student = await deps.getStudent(studentId);
      if (!student) {
        throw new SwapDestinationError(404, "Student not found.");
      }

      if (student.studentType !== "normal-student") {
        throw new SwapDestinationError(
          403,
          "Whole-schedule swap is only available for normal students.",
        );
      }

      if (!student.currentAcademicTermId) {
        return {
          student: {
            id: student.id,
            fullName: student.fullName,
            studentId: student.studentId,
            studentType: "normal-student",
            currentGroupNumber: null,
            registeredCourseCodes: [],
          },
          term: null,
          destinationGroups: [],
        };
      }

      const termId = student.currentAcademicTermId;
      const [term, currentSchedule] = await Promise.all([
        deps.getTerm(termId),
        deps.getStudentSchedule(student.id, termId),
      ]);

      if (!term) {
        throw new SwapDestinationError(404, "Academic term not found.");
      }

      const registeredCourseCodes = currentSchedule
        ? [...new Set(currentSchedule.assignments.map((a) => a.courseCode))].sort()
        : [];
      const currentGroupNumber = currentSchedule?.groupNumber ?? null;

      const destinationGroups = currentSchedule
        ? await deps.getEligibleDestinationGroups(termId, currentGroupNumber, registeredCourseCodes)
        : [];

      return {
        student: {
          id: student.id,
          fullName: student.fullName,
          studentId: student.studentId,
          studentType: "normal-student",
          currentGroupNumber,
          registeredCourseCodes,
        },
        term: {
          id: termId,
          name: term.name,
          academicYear: term.academicYear,
          season: term.season,
          timezone: "Africa/Cairo",
          swapDeadline: term.swapDeadline.toISOString(),
        },
        destinationGroups,
      };
    },

    async createSwapRequest(
      caller: CurrentAccount,
      input: CreateSwapRequest,
    ): Promise<SwapRequestView> {
      if (caller.role !== "normal-student") {
        throw new SwapRequestError(
          403,
          "Only normal students may submit whole-schedule swap requests.",
        );
      }

      const student = await deps.getStudent(caller.id);
      if (!student) throw new SwapRequestError(404, "Student profile not found.");
      if (student.studentType !== "normal-student") {
        throw new SwapRequestError(
          403,
          "Whole-schedule swap is only available for normal students.",
        );
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id) throw new SwapRequestError(404, "Student profile not found.");

      if (await deps.findOpenSwapRequest(profile._id)) {
        throw new SwapRequestError(409, "You already have an active whole-schedule swap request.");
      }

      const weeklySchedule = await deps.getWeeklySchedule(caller);
      const schedule = weeklySchedule.schedule;
      if (
        weeklySchedule.availability !== "available" ||
        !schedule ||
        schedule.kind !== "standard" ||
        schedule.stage !== "processed" ||
        !schedule.groupNumber
      ) {
        throw new SwapRequestError(
          400,
          "Your current standard schedule must be processed before requesting a swap.",
        );
      }

      if (student.currentAcademicTermId !== schedule.term.id) {
        throw new SwapRequestError(400, "Your current schedule does not match your active term.");
      }

      const term = await deps.getTerm(schedule.term.id);
      if (!term) throw new SwapRequestError(404, "Academic term not found.");
      if (!isBeforeTermDeadline(term, "normal-student-schedule-swap", deps.now())) {
        throw new SwapRequestError(
          403,
          "The whole-schedule swap deadline for this term has passed.",
        );
      }

      const registeredCourseCodes = [
        ...new Set(schedule.sessions.map((session) => session.courseCode)),
      ].sort();
      const eligibleGroups = await deps.getEligibleDestinationGroups(
        schedule.term.id,
        schedule.groupNumber,
        registeredCourseCodes,
      );
      const eligibleGroupNumbers = new Set(eligibleGroups.map((group) => group.groupNumber));
      if (!input.desiredGroups.every((groupNumber) => eligibleGroupNumbers.has(groupNumber))) {
        throw new SwapRequestError(400, "Select only currently eligible destination groups.");
      }

      // Recheck after schedule validation; the model's partial unique index also closes races.
      if (await deps.findOpenSwapRequest(profile._id)) {
        throw new SwapRequestError(409, "You already have an active whole-schedule swap request.");
      }

      if (!isBeforeTermDeadline(term, "normal-student-schedule-swap", deps.now())) {
        throw new SwapRequestError(
          403,
          "The whole-schedule swap deadline for this term has passed.",
        );
      }

      const request: CreateSwapRequestRecord = {
        requester: profile._id,
        academicTermId: schedule.term.id,
        currentGroup: schedule.groupNumber,
        currentGroupTemplateId: asTemplateObjectId(
          (await deps.getStudentSchedule(student.id, schedule.term.id))?.standardTemplateId,
        ),
        currentSchedule: {
          scheduleId: schedule.id,
          revision: schedule.revision,
          sessions: schedule.sessions.map((session) => ({ ...session })),
          daysOff: [...schedule.daysOff],
        },
        desiredGroups: [...input.desiredGroups],
        desiredGroupTemplateIds: input.desiredGroups.flatMap((groupNumber) => {
          const group = eligibleGroups.find((eligible) => eligible.groupNumber === groupNumber);
          const templateId = asTemplateObjectId(group?.templateId);
          return templateId ? [templateId] : [];
        }),
        status: "Open",
      };

      try {
        const created = await deps.createSwapRequest(request);
        // Automatic marketplace matching runs from a retried job; the Open request stays committed.
        await enqueueRematch([created.academicTermId]);
        return created;
      } catch (error) {
        if (isDuplicateKey(error)) {
          throw new SwapRequestError(
            409,
            "You already have an active whole-schedule swap request.",
          );
        }
        throw error;
      }
    },

    async createSlotChangeRequest(
      caller: CurrentAccount,
      input: CreateSlotChangeRequest,
    ): Promise<SlotChangeRequestView> {
      if (caller.role !== "advising-student") {
        throw new SlotChangeRequestError(
          403,
          "Only advising students may request a change to an assigned schedule slot.",
        );
      }

      const student = await deps.getStudent(caller.id);
      if (!student) throw new SlotChangeRequestError(404, "Student profile not found.");
      if (student.studentType !== "advising-student") {
        throw new SlotChangeRequestError(403, "Only advising students may request a slot change.");
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id || !Types.ObjectId.isValid(profile._id.toString())) {
        throw new SlotChangeRequestError(404, "Student profile not found.");
      }

      const weeklySchedule = await deps.getWeeklySchedule(caller);
      const schedule = weeklySchedule.schedule;
      if (
        weeklySchedule.availability !== "available" ||
        !schedule ||
        schedule.kind !== "advising" ||
        schedule.stage !== "review-ready" ||
        schedule.workflow.status !== "ready-for-student-review" ||
        schedule.blockingIssues.length > 0 ||
        student.currentAcademicTermId !== schedule.term.id
      ) {
        throw new SlotChangeRequestError(
          409,
          "Your completed schedule must be Ready for Student Review to request a slot change.",
        );
      }

      const term = await deps.getTerm(schedule.term.id);
      if (!term) throw new SlotChangeRequestError(404, "Academic term not found.");
      if (!isBeforeTermDeadline(term, "advising", deps.now())) {
        throw new SlotChangeRequestError(403, "The advising deadline for this term has passed.");
      }

      const matchingSlots = schedule.sessions.filter(
        (session) =>
          session.id === input.currentSlotId &&
          session.courseCode === input.courseCode &&
          session.component === input.componentType,
      );
      const currentSlot = matchingSlots[0];
      if (matchingSlots.length !== 1 || !currentSlot) {
        throw new SlotChangeRequestError(
          400,
          "Select a lecture, tutorial or lab slot from your current schedule.",
        );
      }

      return deps.createSlotChangeRequest({
        requester: new Types.ObjectId(profile._id.toString()),
        academicTermId: schedule.term.id,
        scheduleId: schedule.id,
        scheduleRevision: schedule.revision,
        courseCode: currentSlot.courseCode,
        componentType: currentSlot.component,
        currentSlot: { ...currentSlot },
        preferenceNote: input.preferenceNote ?? "",
        status: "Pending",
      });
    },

    async getMySlotChangeRequests(caller: CurrentAccount): Promise<MySlotChangeRequestView[]> {
      if (caller.role !== "advising-student") {
        throw new SlotChangeRequestError(
          403,
          "Only advising students may view their slot-change requests.",
        );
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id || !Types.ObjectId.isValid(profile._id.toString())) {
        throw new SlotChangeRequestError(404, "Student profile not found.");
      }

      const requests = await deps.findMySlotChangeRequests(
        new Types.ObjectId(profile._id.toString()),
      );
      return requests.map((request) => {
        const currentSlot = request.currentSlot;
        return {
          id: request._id.toString(),
          academicTermId: request.academicTermId,
          scheduleId: request.scheduleId,
          scheduleRevision: request.scheduleRevision,
          course: {
            code: request.course?.code ?? request.courseCode,
            name: request.course?.name ?? currentSlot.courseName,
          },
          componentType: request.componentType as MySlotChangeRequestView["componentType"],
          currentSlot,
          replacementSlot: request.replacementSlot ?? null,
          preferenceNote: request.preferenceNote ?? "",
          responseNote: request.responseNote ?? null,
          submittedAt: request.createdAt.toISOString(),
          status: slotChangeRequestStatusSchema.parse(request.status),
        };
      });
    },

    async getSlotChangeRequestsForStaff(
      caller: CurrentAccount,
      filters?: StaffSlotChangeRequestFilters,
    ): Promise<StaffSlotChangeRequestView[]> {
      if (caller.role !== "advisor" && caller.role !== "coordinator") {
        throw new SlotChangeRequestError(
          403,
          "Only Advisors and Coordinators may view advising-student slot-change requests.",
        );
      }

      let requesterIds =
        caller.role === "advisor"
          ? await deps.findAssignedAdvisingStudentProfileIds(caller.id)
          : null;
      const hasFilters = Boolean(
        filters &&
        (filters.search ||
          filters.status ||
          filters.advisor ||
          filters.course ||
          filters.date ||
          filters.startDate ||
          filters.endDate),
      );
      if (filters?.advisor) {
        if (
          caller.role === "advisor" &&
          filters.advisor.toLowerCase() !== caller.id.toLowerCase()
        ) {
          throw new SlotChangeRequestError(
            403,
            "Advisors may only view requests from students assigned to them.",
          );
        }
        if (caller.role === "coordinator") {
          requesterIds = await deps.findAssignedAdvisingStudentProfileIds(filters.advisor);
        }
      }
      if (requesterIds?.length === 0) return [];

      let requests: StaffSlotChangeRequestRecord[];
      if (!hasFilters) {
        // Keep the unfiltered path stable for existing callers.
        requests = await deps.findStaffSlotChangeRequests(requesterIds);
      } else {
        let courseCode: string | undefined;
        if (filters?.course) {
          courseCode = (await deps.getCourseCodeById(filters.course)) ?? undefined;
          if (!courseCode) return [];
        }

        let searchRequesterIds: Types.ObjectId[] | undefined;
        if (filters?.search) {
          searchRequesterIds = await deps.findAdvisingStudentProfileIdsBySearch(filters.search);
          if (requesterIds) {
            const allowed = new Set(requesterIds.map((id) => id.toString()));
            searchRequesterIds = searchRequesterIds.filter((id) => allowed.has(id.toString()));
          }
        }

        const createdAt = filters ? submittedDateFilter(filters) : undefined;
        requests = await deps.findFilteredStaffSlotChangeRequests({
          requesterIds,
          ...(searchRequesterIds ? { searchRequesterIds } : {}),
          ...(filters?.search ? { search: filters.search } : {}),
          ...(courseCode ? { courseCode } : {}),
          ...(filters?.status ? { status: filters.status } : {}),
          ...(createdAt ? { createdAt } : {}),
        });
      }
      const userIds = requests.flatMap((request) =>
        request.requester?.userId ? [request.requester.userId] : [],
      );
      const identities = await deps.getAdvisingStudentIdentityMap(userIds);

      return requests.flatMap((request) => {
        const profile = request.requester;
        const identity = profile ? identities.get(profile.userId) : undefined;
        if (!profile || !identity) return [];

        return [
          {
            id: request._id.toString(),
            student: { fullName: identity.fullName, studentId: profile.studentId ?? null },
            course: {
              code: request.course?.code ?? request.courseCode,
              name: request.course?.name ?? request.currentSlot.courseName,
            },
            componentType: request.componentType as StaffSlotChangeRequestView["componentType"],
            currentSlot: request.currentSlot,
            replacementSlot: request.replacementSlot ?? null,
            preferenceNote: request.preferenceNote ?? "",
            responseNote: request.responseNote ?? null,
            submittedAt: request.createdAt.toISOString(),
            status: slotChangeRequestStatusSchema.parse(request.status),
          },
        ];
      });
    },

    getStaffSlotChangeRequestById,

    async getSlotChangeComparison(
      caller: CurrentAccount,
      requestId: string,
    ): Promise<SlotChangeComparison> {
      const { request, profile } = await staffRequest(caller, requestId);
      const stale = () =>
        new SlotChangeRequestError(
          409,
          "This request no longer matches a complete current schedule. Refresh the request and timetable before comparing alternatives.",
        );
      const schedule = await deps.getStudentSchedule(profile.userId, request.academicTermId);
      if (
        !schedule ||
        schedule._id.toString() !== request.scheduleId ||
        schedule.studentUserId !== profile.userId ||
        schedule.academicTermId !== request.academicTermId ||
        schedule.kind !== "advising" ||
        schedule.revision !== request.scheduleRevision ||
        request.course?.code !== request.courseCode ||
        request.currentSlot.courseCode !== request.courseCode ||
        request.currentSlot.component !== request.componentType
      )
        throw stale();
      const codes = schedule.assignments.map((a) => a.courseCode);
      const [courses, offerings] = await Promise.all([
        deps.getComparisonCourses(codes),
        deps.getComparisonOfferings(request.academicTermId, codes),
      ]);
      const baseline = inspectAssignments(
        request.academicTermId,
        schedule.requiredCourseCodes,
        schedule.assignments,
        courses,
        offerings,
      );
      if (baseline.issues.length) throw stale();
      const course = courses.find((c) => c.code === request.courseCode);
      const offering = offerings.find(
        (o) => o.courseCode === request.courseCode && o.academicTermId === request.academicTermId,
      );
      const meeting = baseline.sessions.find(
        (s) =>
          s.id === request.currentSlot.id &&
          s.courseCode === request.courseCode &&
          s.component === request.componentType &&
          s.groupNumber === request.currentSlot.groupNumber &&
          s.sessionNumber === request.currentSlot.sessionNumber,
      );
      if (
        !course ||
        !offering ||
        !meeting ||
        !course.requiredSessions ||
        meeting.day !== request.currentSlot.day ||
        meeting.startTime !== request.currentSlot.startTime ||
        meeting.endTime !== request.currentSlot.endTime ||
        meeting.room !== request.currentSlot.room
      )
        throw stale();
      const component = meeting.component;
      const required = course.requiredSessions[component];
      const currentSessions = baseline.sessions.filter(
        (s) => s.courseCode === course.code && s.component === component,
      );
      const retained = baseline.sessions.filter(
        (s) => !(s.courseCode === course.code && s.component === component),
      );
      const groupView = (groupNumber: string) => {
        const slots = offering.slots
          .filter((s) => s.component === component && s.groupNumber === groupNumber)
          .sort((a, b) => a.sessionNumber - b.sessionNumber);
        // A complete group has each required meeting exactly once and no internal overlaps.
        if (
          !required ||
          slots.length !== required ||
          slots.some(
            (s, i) =>
              s.sessionNumber !== i + 1 ||
              !Number.isInteger(s.maximumCapacity) ||
              s.maximumCapacity < 1 ||
              !Number.isInteger(s.assignedStudentCount) ||
              s.assignedStudentCount < 0,
          ) ||
          slots.some((s, i) => slots.slice(i + 1).some((other) => sessionsOverlap(s, other)))
        )
          return null;
        const meetings = slots.map((slot) => ({
          id: `${course.code}:${slot.id}`,
          slotId: slot.id,
          courseCode: course.code,
          courseName: course.name,
          component,
          groupNumber,
          sessionNumber: slot.sessionNumber,
          day: slot.day,
          startTime: slot.startTime,
          endTime: slot.endTime,
          room: slot.room,
          instructor: slot.instructor ?? null,
          capacity: slotCapacity(slot),
        }));
        // Reuse structural validation so malformed candidate data never appears usable.
        const candidateInspection = inspectAssignments(
          request.academicTermId,
          [course.code],
          [
            {
              courseCode: course.code,
              offeringRevision: offering.revision,
              slotIds: slots.map((s) => s.id),
            },
          ],
          [
            {
              ...course,
              requiredSessions: { lecture: 0, tutorial: 0, lab: 0, [component]: required },
            },
          ],
          [offering],
        );
        if (
          candidateInspection.issues.length ||
          new Set(slots.map((s) => s.id)).size !== slots.length
        )
          return null;
        const remainingSeats = Math.min(...meetings.map((m) => m.capacity.remainingCapacity));
        return {
          groupNumber,
          slotIds: slots.map((s) => s.id),
          meetings,
          remainingSeats,
          hasCapacity: remainingSeats > 0,
        };
      };
      const current = groupView(meeting.groupNumber);
      if (
        !current ||
        current.meetings.some((m) => m.capacity.assignedStudentCount < 1) ||
        currentSessions.length !== current.meetings.length ||
        current.meetings.some((m) => !currentSessions.some((s) => s.id === m.id))
      )
        throw stale();
      const alternatives = [
        ...new Set(
          offering.slots.filter((s) => s.component === component).map((s) => s.groupNumber),
        ),
      ]
        .filter((group) => group !== current.groupNumber)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .flatMap((groupNumber) => {
          const group = groupView(groupNumber);
          if (!group) return [];
          const clashes = group.meetings.flatMap((candidate) =>
            retained
              .filter((other) => sessionsOverlap(candidate, other))
              .map((conflictingSession) => ({
                candidateSlotId: candidate.slotId,
                candidate,
                conflictingSession,
              })),
          );
          const hasClashes = clashes.length > 0;
          const unavailableReasons: ("full" | "timetable-clash")[] = [];
          if (!group.hasCapacity) unavailableReasons.push("full");
          if (hasClashes) unavailableReasons.push("timetable-clash");
          return [
            {
              ...group,
              hasClashes,
              clashes,
              usable: group.hasCapacity && !hasClashes,
              unavailableReasons,
            },
          ];
        });
      return slotChangeComparisonSchema.parse({
        requestId,
        academicTermId: request.academicTermId,
        scheduleRevision: schedule.revision,
        observedAt: deps.now().toISOString(),
        course: { code: course.code, name: course.name },
        componentType: component,
        requestedSlotSnapshot: request.currentSlot,
        current,
        alternatives,
      });
    },

    async withdrawSlotChangeRequest(
      caller: CurrentAccount,
      requestId: string,
    ): Promise<WithdrawSlotChangeRequestView> {
      if (caller.role !== "advising-student") {
        throw new SlotChangeRequestError(
          403,
          "Only advising students may withdraw their slot-change requests.",
        );
      }
      if (!Types.ObjectId.isValid(requestId) || !/^[a-f\d]{24}$/i.test(requestId)) {
        throw new SlotChangeRequestError(400, "Invalid slot-change request identifier.");
      }

      const profile = await deps.getStudentProfile(caller.id);
      if (!profile?._id || !Types.ObjectId.isValid(profile._id.toString())) {
        throw new SlotChangeRequestError(404, "Student profile not found.");
      }

      const requestObjectId = new Types.ObjectId(requestId);
      const requesterId = new Types.ObjectId(profile._id.toString());
      const ownedRequest = await deps.findOwnedSlotChangeRequestStatus(
        requestObjectId,
        requesterId,
      );
      if (!ownedRequest) {
        throw new SlotChangeRequestError(404, "Slot-change request not found.");
      }
      if (ownedRequest.status !== "Pending") {
        throw new SlotChangeRequestError(
          409,
          "Only pending slot-change requests may be withdrawn.",
        );
      }

      // Repeat ownership and status in the write filter to prevent overwriting a concurrent review.
      const withdrawnRequest = await deps.withdrawPendingSlotChangeRequest(
        requestObjectId,
        requesterId,
      );
      if (!withdrawnRequest) {
        throw new SlotChangeRequestError(
          409,
          "Only pending slot-change requests may be withdrawn.",
        );
      }

      return { id: withdrawnRequest._id.toString(), status: "Withdrawn" };
    },
  };
}

export const requestsService = createRequestsService();
