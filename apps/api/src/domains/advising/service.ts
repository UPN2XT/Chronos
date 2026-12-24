import mongoose from "mongoose";
import type { RosterStudent } from "../accounts/service.js";
import {
  findStudentUserIdsByProfile,
  getAllStudents,
  getStudentProfile,
  listActiveAdvisors,
  listAdvisingStudentMajors,
  searchAdvisingStudents as searchStudents,
} from "../accounts/service.js";
import { advisingReasons } from "../accounts/contract.js";
import { advisingScheduleStatuses } from "../schedules/contract.js";
import {
  pendingRequestTypes,
  type AdvisingStudentFilterOptions,
  type AdvisingStudentsQuery,
  type PendingRequestType,
} from "./contract.js";
import { getCoursesByCodes } from "../courses/service.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "./model.js";
import { notifyCoordinatorsOfMandatoryRemovalRequest } from "./coordinator-notifications.js";
import { StudentSchedule, ScheduleWorkflow } from "../schedules/model.js";
import { scheduleStage } from "../schedules/visibility.js";
import { moveScheduleGroupSeats, withOfferingMutation } from "../offerings/service.js";
import type { z } from "zod";

export type AdvisingStudent = RosterStudent;

export type MandatoryCourseRemovalReason =
  | "first-makeup"
  | "second-makeup"
  | "credit-hours-deferral"
  | "restricted-course-pair";

export type MandatoryCourseCandidates = z.infer<
  typeof import("./contract.js").mandatoryCourseCandidatesSchema
>;

export async function getAdvisingStudents(): Promise<AdvisingStudent[]> {
  return getAllStudents({ studentType: "advising-student" });
}

export async function searchAdvisingStudentRoster(query: string): Promise<AdvisingStudent[]> {
  return searchStudents(query);
}

const pendingRequestStudentFinders: Record<PendingRequestType, () => Promise<string[]>> = {
  "mandatory-course-removal": () =>
    MandatoryCourseRemovalRequest.distinct("studentUserId", { status: "pending" }),
};

/** Advising students matching the optional search and every selected filter. */
export async function filterAdvisingStudents(
  filters: AdvisingStudentsQuery,
): Promise<AdvisingStudent[]> {
  const { q, assignedAdvisorId, major, advisingReason, scheduleStatus, pendingRequestType } =
    filters;

  const candidateIdSets: Set<string>[] = [];

  if (assignedAdvisorId || major || advisingReason) {
    candidateIdSets.push(
      new Set(await findStudentUserIdsByProfile({ assignedAdvisorId, major, advisingReason })),
    );
  }

  if (pendingRequestType) {
    candidateIdSets.push(new Set(await pendingRequestStudentFinders[pendingRequestType]()));
  }

  const candidateIds = candidateIdSets.length
    ? [...candidateIdSets[0]!].filter((id) => candidateIdSets.every((ids) => ids.has(id)))
    : undefined;

  const search = q?.trim();
  let students: AdvisingStudent[];

  if (search) {
    const allowed = candidateIds && new Set(candidateIds);

    students = (await searchStudents(search)).filter(
      (student) => !allowed || allowed.has(student.id),
    );
  } else if (candidateIds) {
    students = candidateIds.length
      ? await getAllStudents({ studentType: "advising-student", userIds: candidateIds })
      : [];
  } else {
    students = await getAdvisingStudents();
  }

  return scheduleStatus
    ? students.filter((student) => student.schedule.status === scheduleStatus)
    : students;
}

export async function getAdvisingStudentFilterOptions(): Promise<AdvisingStudentFilterOptions> {
  const [advisors, majors] = await Promise.all([listActiveAdvisors(), listAdvisingStudentMajors()]);

  return {
    advisors,
    majors,
    advisingReasons: [...advisingReasons],
    scheduleStatuses: [...advisingScheduleStatuses],
    pendingRequestTypes: [...pendingRequestTypes],
  };
}

/** Identity used for mandatory-course candidates. Failed and unattended courses stay mandatory unless an approved removal matches this code. */
export function normalizeCourseCode(courseCode: string) {
  return courseCode.trim().toUpperCase().replace(/\s+/g, " ");
}

type CandidateCourseRecord = {
  code: string;
  name?: string | null;
  creditHours?: number | null;
  courseType?: "core" | "elective" | "huma" | null;
};

type CandidateAcademicRecord = {
  courseCode: string;
  courseName?: string | null;
  status: "failed" | "unattended";
  grade?: string | null;
  academicTermLabel?: string | null;
};

export function buildMandatoryCourseCandidates(
  studentUserId: string,
  records: CandidateAcademicRecord[],
  approvedRemovals: { courseCode: string }[],
  courses: CandidateCourseRecord[],
): MandatoryCourseCandidates {
  const removedCodes = new Set(
    approvedRemovals.map((removal) => normalizeCourseCode(removal.courseCode)),
  );

  const courseMap = new Map(courses.map((course) => [normalizeCourseCode(course.code), course]));

  const candidateMap = new Map<
    string,
    {
      sourceStatuses: Set<"failed" | "unattended">;
      latestAcademicTermLabel: string | null;
      latestGrade: string | null;
      courseName: string | null;
    }
  >();

  for (const record of records) {
    const courseCode = normalizeCourseCode(record.courseCode);

    if (removedCodes.has(courseCode)) continue;

    const current = candidateMap.get(courseCode) ?? {
      sourceStatuses: new Set<"failed" | "unattended">(),
      latestAcademicTermLabel: null,
      latestGrade: null,
      courseName: null,
    };

    current.sourceStatuses.add(record.status);
    current.latestAcademicTermLabel ??= record.academicTermLabel ?? null;
    current.latestGrade ??= record.grade ?? null;
    current.courseName ??= record.courseName ?? null;

    candidateMap.set(courseCode, current);
  }

  return {
    studentId: studentUserId,
    candidates: Array.from(candidateMap.entries())
      .map(([courseCode, candidate]) => {
        const course = courseMap.get(courseCode);

        return {
          courseCode,
          courseName: course?.name ?? candidate.courseName,
          creditHours: course?.creditHours ?? null,
          courseType: course?.courseType ?? null,
          sourceStatuses: Array.from(candidate.sourceStatuses).sort(),
          latestAcademicTermLabel: candidate.latestAcademicTermLabel,
          latestGrade: candidate.latestGrade,
          mandatory: true as const,
        };
      })
      .sort((a, b) => a.courseCode.localeCompare(b.courseCode)),
  };
}

/** Course codes this advising student has already attempted or completed. */
export async function listPriorCourseCodes(studentUserId: string): Promise<string[]> {
  const [records, profile] = await Promise.all([
    AcademicCourseRecord.find({ studentUserId }).select("courseCode").lean(),
    getStudentProfile(studentUserId),
  ]);

  return [
    ...new Set(
      [
        ...records.map((record) => record.courseCode),
        ...(profile?.completedCourses ?? []).map((course) => course.courseCode),
      ]
        .map((courseCode) => normalizeCourseCode(courseCode))
        .filter(Boolean),
    ),
  ];
}

export async function getMandatoryCourseCandidates(
  studentUserId: string,
): Promise<MandatoryCourseCandidates | null> {
  const profile = await getStudentProfile(studentUserId);

  if (!profile) return null;

  const [student] = await getAllStudents({
    userIds: [studentUserId],
    studentType: "advising-student",
  });

  if (!student) return null;

  const records = await AcademicCourseRecord.find({
    studentUserId,
    status: { $in: ["failed", "unattended"] },
  })
    .sort({ attemptedAt: -1, updatedAt: -1 })
    .lean();

  const courseCodes = Array.from(
    new Set(records.map((record) => normalizeCourseCode(record.courseCode))),
  );

  const approvedRemovals = await MandatoryCourseRemovalRequest.find({
    studentUserId,
    courseCode: { $in: courseCodes },
    status: "approved",
  })
    .select("courseCode")
    .lean();

  const courses = await getCoursesByCodes(courseCodes);

  return buildMandatoryCourseCandidates(
    studentUserId,
    records.map((record) => ({
      courseCode: record.courseCode,
      courseName: record.courseName ?? null,
      status: record.status as "failed" | "unattended",
      grade: record.grade ?? null,
      academicTermLabel: record.academicTermLabel ?? null,
    })),
    approvedRemovals,
    courses,
  );
}
/** Pending mandatory-course removals for the coordinator's workload. */
export async function getPendingMandatoryRemovals(studentUserId: string) {
  const records = await MandatoryCourseRemovalRequest.find({
    studentUserId,
    status: "pending",
  }).lean();
  return records.map((record) => ({
    type: "Mandatory course removal",
    status: record.status,
    detail: record.courseCode,
    updatedAt: record.updatedAt.toISOString(),
  }));
}

export function validateMandatoryCourseRemovalEligibility(
  reasonType: MandatoryCourseRemovalReason,
  failedCourseCount: number,
  completedCreditHours: number,
  hasRestrictedCoursePair: boolean,
) {
  switch (reasonType) {
    case "first-makeup":
      return true;

    case "second-makeup":
      return failedCourseCount >= 1 && failedCourseCount <= 2;

    case "credit-hours-deferral":
      return completedCreditHours > 157;

    case "restricted-course-pair":
      return hasRestrictedCoursePair;

    default:
      return false;
  }
}

// Submit a mandatory-course removal request.
export async function submitMandatoryCourseRemovalRequest(
  studentUserId: string,
  courseCode: string,
  reason: string,
  advisorUserId?: string,
) {
  const normalizedCourseCode = normalizeCourseCode(courseCode);
  const normalizedReason = reason.trim();

  if (!normalizedCourseCode || !normalizedReason) {
    throw new Error("Course code and removal reason are required.");
  }

  const validReasons: MandatoryCourseRemovalReason[] = [
    "first-makeup",
    "second-makeup",
    "credit-hours-deferral",
    "restricted-course-pair",
  ];

  if (!validReasons.includes(normalizedReason as MandatoryCourseRemovalReason)) {
    throw new Error("Invalid mandatory-course removal reason.");
  }

  const profile = await getStudentProfile(studentUserId);

  if (!profile) {
    throw new Error("Student not found.");
  }

  const mandatoryCourses = await getMandatoryCourseCandidates(studentUserId);

  const isMandatory = mandatoryCourses?.candidates.some(
    (course) => course.courseCode === normalizedCourseCode,
  );

  if (!isMandatory) {
    throw new Error("The selected course is not mandatory for this student.");
  }

  const records = await AcademicCourseRecord.find({ studentUserId }).lean();

  const failedCourseCodes = new Set(
    records
      .filter((record) => record.status === "failed")
      .map((record) => normalizeCourseCode(record.courseCode)),
  );

  const failedCourseCount = failedCourseCodes.size;

  const passedCourseCodes = new Set([
    ...records
      .filter((record) => record.status === "passed")
      .map((record) => normalizeCourseCode(record.courseCode)),
    ...(profile.completedCourses ?? []).map((course) => normalizeCourseCode(course.courseCode)),
  ]);

  const completedCourses = await getCoursesByCodes([...passedCourseCodes]);

  const completedCreditHours = completedCourses.reduce(
    (total, course) => total + (course.creditHours ?? 0),
    0,
  );

  const reasonType = normalizedReason as MandatoryCourseRemovalReason;

  // Specific restricted course pairs are not modelled.
  // Requests for this reason remain pending for coordinator review.
  const hasRestrictedCoursePair = false;

  const eligible = validateMandatoryCourseRemovalEligibility(
    reasonType,
    failedCourseCount,
    completedCreditHours,
    hasRestrictedCoursePair,
  );

  if (!eligible) {
    throw new Error("The student does not meet the eligibility rules for this removal reason.");
  }

  // The pending request and its Coordinator notifications commit together.
  const request = await mongoose.connection.transaction(async (session) => {
    const existingRequest = await MandatoryCourseRemovalRequest.findOne({
      studentUserId,
      courseCode: normalizedCourseCode,
      status: "pending",
    }).session(session);

    if (existingRequest) {
      throw new Error("A pending removal request already exists for this course.");
    }

    const [created] = await MandatoryCourseRemovalRequest.create(
      [
        {
          studentUserId,
          advisorUserId: advisorUserId ?? null,
          courseCode: normalizedCourseCode,
          reason: normalizedReason,
          status: "pending",
        },
      ],
      { session },
    );
    await notifyCoordinatorsOfMandatoryRemovalRequest(created!, session);
    return created!;
  });

  return {
    id: request._id.toString(),
    studentUserId: request.studentUserId,
    courseCode: request.courseCode,
    reason: request.reason,
    status: request.status,
  };
}

// Coordinator views pending mandatory-course removal requests.
export async function getPendingMandatoryCourseRemovalRequests() {
  const requests = await MandatoryCourseRemovalRequest.find({
    status: "pending",
  })
    .sort({ createdAt: -1 })
    .lean();

  return requests.map((request) => ({
    id: request._id.toString(),
    studentUserId: request.studentUserId,
    courseCode: request.courseCode,
    reason: request.reason,
    status: request.status,
  }));
}

export type MandatoryCourseRemovalRequestFilters = {
  q?: string;
  advisorUserId?: string;
  status?: "pending" | "approved" | "rejected";
  submittedFrom?: string;
  submittedTo?: string;
};

export type MandatoryCourseRemovalStudent = { fullName: string; studentId: string | null };

/**
 * Readable student names and student IDs for removal requests, loaded in one batch.
 * Students without a recorded name or profile get neutral labels instead of raw IDs.
 */
async function findRemovalStudents(studentUserIds: string[]) {
  const ids = [...new Set(studentUserIds)];
  const objectIds = ids.filter((id) => mongoose.isValidObjectId(id));
  const [identities, profiles] = await Promise.all([
    AccountIdentity.find({ _id: { $in: objectIds } })
      .select("_id name")
      .lean(),
    StudentProfile.find({ userId: { $in: ids } })
      .select("userId studentId")
      .lean(),
  ]);
  const names = new Map(identities.map((identity) => [identity._id.toString(), identity.name]));
  const studentIds = new Map(
    profiles.map((profile) => [profile.userId, profile.studentId ?? null]),
  );
  return (studentUserId: string): MandatoryCourseRemovalStudent => ({
    fullName: names.get(studentUserId) || "Student name not available",
    studentId: studentIds.get(studentUserId) ?? null,
  });
}

// Search and filter mandatory-course removal requests.
export async function searchMandatoryCourseRemovalRequests(
  filters: MandatoryCourseRemovalRequestFilters = {},
) {
  const { q, advisorUserId, status, submittedFrom, submittedTo } = filters;

  const query: {
    advisorUserId?: string;
    status?: "pending" | "approved" | "rejected";
    createdAt?: {
      $gte?: Date;
      $lte?: Date;
    };
  } = {};

  if (advisorUserId) {
    query.advisorUserId = advisorUserId;
  }

  if (status) {
    query.status = status;
  }

  if (submittedFrom || submittedTo) {
    query.createdAt = {};

    if (submittedFrom) {
      query.createdAt.$gte = new Date(submittedFrom);
    }

    if (submittedTo) {
      const endDate = new Date(submittedTo);
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdAt.$lte = endDate;
    }
  }

  const [requests, advisors] = await Promise.all([
    MandatoryCourseRemovalRequest.find(query).sort({ createdAt: -1 }).lean(),
    listActiveAdvisors(),
  ]);

  const advisorMap = new Map(advisors.map((advisor) => [advisor.id, advisor]));
  const studentFor = await findRemovalStudents(requests.map((request) => request.studentUserId));

  const search = q?.trim().toLowerCase();

  return requests
    .map((request) => {
      const advisor = request.advisorUserId ? advisorMap.get(request.advisorUserId) : undefined;

      return {
        id: request._id.toString(),
        studentUserId: request.studentUserId,
        student: studentFor(request.studentUserId),
        advisorUserId: request.advisorUserId ?? null,
        advisorName: advisor?.fullName ?? null,
        advisorEmail: advisor?.email ?? null,
        courseCode: request.courseCode,
        reason: request.reason,
        status: request.status,
        submittedAt: request.createdAt,
        responseNote: request.responseNote,
        decidedAt: request.decidedAt,
        decidedBy: request.decidedBy ?? null,
      };
    })
    .filter((request) => {
      if (!search) return true;

      return [
        request.studentUserId,
        request.student.studentId,
        request.student.fullName,
        request.courseCode,
        request.advisorName,
        request.advisorEmail,
      ].some((value) => value?.toLowerCase().includes(search));
    });
}

/**
 * Retrieve the details of a mandatory-course removal request.
 */
export async function getMandatoryCourseRemovalRequestDetails(requestId: string) {
  if (!mongoose.isValidObjectId(requestId)) {
    return null;
  }

  const request = await MandatoryCourseRemovalRequest.findById(requestId).lean();

  if (!request) {
    return null;
  }

  const [advisors, studentFor] = await Promise.all([
    listActiveAdvisors(),
    findRemovalStudents([request.studentUserId]),
  ]);

  const advisor = advisors.find((advisor) => advisor.id === request.advisorUserId);

  return {
    id: request._id.toString(),
    studentUserId: request.studentUserId,
    student: studentFor(request.studentUserId),
    advisorUserId: request.advisorUserId ?? null,
    advisorName: advisor?.fullName ?? null,
    advisorEmail: advisor?.email ?? null,
    courseCode: request.courseCode,
    reason: request.reason,
    status: request.status,
    submittedAt: request.createdAt,
    responseNote: request.responseNote,
    decidedAt: request.decidedAt,
    decidedBy: request.decidedBy ?? null,
  };
}

export class MandatoryCourseRemovalDecisionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
    this.name = "MandatoryCourseRemovalDecisionError";
  }
}

export async function decideMandatoryCourseRemovalRequest(
  requestId: string,
  decision: "approved" | "rejected",
  responseNote: string,
  coordinatorUserId: string,
) {
  if (!mongoose.isValidObjectId(requestId)) {
    throw new MandatoryCourseRemovalDecisionError("Invalid request ID.", 400);
  }

  const note = responseNote.trim();

  if (!note) {
    throw new MandatoryCourseRemovalDecisionError("A response note is required.", 400);
  }

  const reference = await MandatoryCourseRemovalRequest.findById(requestId).lean();

  if (!reference) {
    throw new MandatoryCourseRemovalDecisionError("Removal request not found.", 404);
  }

  if (reference.status !== "pending") {
    throw new MandatoryCourseRemovalDecisionError(
      "This removal request has already been decided.",
      409,
    );
  }

  const decideInSession = async (session: mongoose.ClientSession) => {
    const request = await MandatoryCourseRemovalRequest.findById(requestId).session(session).lean();

    if (!request) {
      throw new MandatoryCourseRemovalDecisionError("Removal request not found.", 404);
    }

    if (request.status !== "pending") {
      throw new MandatoryCourseRemovalDecisionError(
        "This removal request has already been decided.",
        409,
      );
    }

    if (decision === "approved") {
      const schedules = await StudentSchedule.find({
        studentUserId: request.studentUserId,
        kind: "advising",
      }).session(session);

      for (const schedule of schedules) {
        const workflow = await ScheduleWorkflow.findOne({
          studentUserId: request.studentUserId,
          academicTermId: schedule.academicTermId,
        })
          .session(session)
          .lean();

        const stage = scheduleStage(
          schedule.kind,
          schedule._id.toString(),
          schedule.revision,
          workflow?.actions ?? [],
        );

        if (stage !== "draft") {
          continue;
        }

        const target = normalizeCourseCode(request.courseCode);

        const nextAssignments = schedule.assignments
          .filter((assignment) => normalizeCourseCode(assignment.courseCode) !== target)
          .map((assignment) => ({
            courseCode: assignment.courseCode,
            offeringRevision: assignment.offeringRevision,
            slotIds: [...assignment.slotIds],
          }));

        const nextRequired = schedule.requiredCourseCodes.filter(
          (courseCode) => normalizeCourseCode(courseCode) !== target,
        );

        const changed =
          nextAssignments.length !== schedule.assignments.length ||
          nextRequired.length !== schedule.requiredCourseCodes.length;

        if (!changed) {
          continue;
        }

        await moveScheduleGroupSeats({
          academicTermId: schedule.academicTermId,
          from: schedule.assignments,
          to: nextAssignments,
          session,
        });

        const updated = await StudentSchedule.findOneAndUpdate(
          { _id: schedule._id, revision: schedule.revision },
          {
            $set: {
              assignments: nextAssignments,
              requiredCourseCodes: nextRequired,
            },
            $inc: { revision: 1 },
          },
          { session, runValidators: true, returnDocument: "after" },
        );

        if (!updated) {
          throw new MandatoryCourseRemovalDecisionError(
            "The student's draft schedule changed. Please try again.",
            409,
          );
        }
      }
    }

    const updatedRequest = await MandatoryCourseRemovalRequest.findOneAndUpdate(
      { _id: request._id, status: "pending" },
      {
        $set: {
          status: decision,
          responseNote: note,
          decidedAt: new Date(),
          decidedBy: coordinatorUserId,
        },
      },
      { session, runValidators: true, returnDocument: "after" },
    );

    if (!updatedRequest) {
      throw new MandatoryCourseRemovalDecisionError(
        "This removal request has already been decided.",
        409,
      );
    }

    return {
      id: updatedRequest._id.toString(),
      studentUserId: updatedRequest.studentUserId,
      courseCode: updatedRequest.courseCode,
      status: updatedRequest.status,
      responseNote: updatedRequest.responseNote,
      decidedAt: updatedRequest.decidedAt,
      decidedBy: updatedRequest.decidedBy,
    };
  };

  if (decision === "rejected") {
    return mongoose.connection.transaction(decideInSession);
  }

  const student = await getStudentProfile(reference.studentUserId);

  if (!student) {
    throw new MandatoryCourseRemovalDecisionError("Student not found.", 404);
  }

  const schedules = await StudentSchedule.find({
    studentUserId: reference.studentUserId,
    kind: "advising",
  })
    .select("academicTermId")
    .lean();

  if (schedules.length === 0) {
    return mongoose.connection.transaction(decideInSession);
  }

  // The term mutation lock must be acquired before modifying schedule seats.
  // This implementation handles one academic term at a time.
  const termIds = [...new Set(schedules.map((schedule) => schedule.academicTermId))];

  if (termIds.length !== 1) {
    throw new MandatoryCourseRemovalDecisionError(
      "Multiple schedule terms require coordinated processing.",
      409,
    );
  }

  return withOfferingMutation(termIds[0]!, decideInSession);
}
