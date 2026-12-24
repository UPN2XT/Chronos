import type { z } from "zod";
import { AccountIdentity, StudentProfile } from "./model.js";
import { getScheduleSummary } from "../schedules/service.js";
import { getAccountIdentity } from "./identity-service.js";
import { studentAcademicFields, advisorView } from "./student-mappers.js";
import { Types } from "mongoose";
import {
  calculateCreditHourAllowance,
  calculateAcademicStanding,
  calculateBachelorProjectEligibility,
} from "./academic-policy.js";
import type { AdvisingReason } from "./contract.js";

export type RosterStudent = z.infer<typeof import("./contract.js").rosterStudentSchema>;

export type RosterFilter = {
  search?: string | undefined;
  userIds?: string[] | undefined;
  studentType?: "normal-student" | "advising-student" | undefined;
  assignedAdvisor?: string | undefined;
  major?: string | undefined;
  currentSemester?: number | undefined;
  academicStanding?: "good-academic-standing" | "probation" | undefined;
  workflowStatus?: string | undefined;
  blockingStep?: string | undefined;
  accountStatus?: "active" | "inactive" | undefined;
};

export async function getAllStudents(filter?: RosterFilter): Promise<RosterStudent[]> {
  const userQuery: Record<string, unknown> = {
    role: filter?.studentType
      ? filter.studentType
      : { $in: ["normal-student", "advising-student"] },
  };
  if (filter?.userIds) userQuery._id = { $in: filter.userIds };

  const users = await AccountIdentity.find(userQuery).lean();
  const profiles = await StudentProfile.find({
    userId: { $in: users.map((u) => u._id.toString()) },
  }).lean();

  // Cache advisors to avoid N+1 queries
  const advisorIds = Array.from(new Set(profiles.map((p) => p.assignedAdvisorId).filter(Boolean)));
  const advisors = await AccountIdentity.find({ _id: { $in: advisorIds } }).lean();
  const advisorMap = new Map(advisors.map((a) => [a._id.toString(), a]));

  const profileMap = new Map(profiles.map((profile) => [profile.userId, profile]));
  const result: RosterStudent[] = [];
  for (const user of users) {
    if (!user.name || !user.email) continue;
    const profile = profileMap.get(user._id.toString());
    const advisor = profile?.assignedAdvisorId ? advisorMap.get(profile.assignedAdvisorId) : null;
    const isInactive = user.active === false;

    result.push({
      id: user._id.toString(),
      fullName: user.name,
      email: user.email,
      studentType: user.role as "normal-student" | "advising-student",
      ...studentAcademicFields(profile),
      assignedAdvisor: advisorView(
        advisor
          ? {
              id: advisor._id.toString(),
              fullName: advisor.name,
              email: advisor.email,
              role: advisor.role,
            }
          : null,
      ),
      accountStatus: isInactive ? "inactive" : "active",
      schedule: await getScheduleSummary(
        user._id.toString(),
        user.role as "normal-student" | "advising-student",
        profile?.currentAcademicTermId ?? null,
      ),
    });
  }

  if (!filter) return result;

  const term = filter.search?.trim().toLowerCase();
  const alphanumericTerm = term ? term.replace(/[^a-z0-9]/g, "") : "";

  return result.filter((student) => {
    if (term) {
      const nameMatch = student.fullName.toLowerCase().includes(term);
      const emailMatch = student.email.toLowerCase().includes(term);
      const studentId = student.studentId?.toLowerCase();
      const idMatch =
        studentId !== undefined &&
        (studentId.includes(term) ||
          (alphanumericTerm.length > 0 &&
            studentId.replace(/[^a-z0-9]/g, "").includes(alphanumericTerm)));
      if (!nameMatch && !emailMatch && !idMatch) return false;
    }

    if (filter.studentType && (filter.studentType as string) !== "all") {
      if (student.studentType !== filter.studentType) return false;
    }

    if (filter.assignedAdvisor && filter.assignedAdvisor !== "all") {
      const adv = filter.assignedAdvisor.trim().toLowerCase();
      if (adv === "unassigned" || adv === "none") {
        if (student.assignedAdvisor !== null) return false;
      } else if (adv === "assigned") {
        if (student.assignedAdvisor === null) return false;
      } else {
        if (!student.assignedAdvisor) return false;
        const matchesId = student.assignedAdvisor.id.toLowerCase() === adv;
        const matchesName = student.assignedAdvisor.fullName.toLowerCase().includes(adv);
        const matchesEmail = student.assignedAdvisor.email.toLowerCase().includes(adv);
        if (!matchesId && !matchesName && !matchesEmail) return false;
      }
    }

    if (filter.major && filter.major !== "all") {
      const majorFilter = filter.major.trim().toLowerCase();
      if (!student.major || student.major.trim().toLowerCase() !== majorFilter) return false;
    }

    if (filter.currentSemester !== undefined && filter.currentSemester !== null) {
      if ((filter.currentSemester as unknown as string) !== "all") {
        if (student.currentSemester !== Number(filter.currentSemester)) return false;
      }
    }

    if (filter.academicStanding && (filter.academicStanding as string) !== "all") {
      if (student.academicStanding !== filter.academicStanding) return false;
    }

    if (filter.workflowStatus && filter.workflowStatus !== "all") {
      const statusFilter = filter.workflowStatus.trim().toLowerCase();
      if (student.schedule.status.toLowerCase() !== statusFilter) return false;
    }

    if (filter.blockingStep && filter.blockingStep !== "all") {
      const blockFilter = filter.blockingStep.trim().toLowerCase();
      if (blockFilter === "none" || blockFilter === "no-blocking-step") {
        if (student.schedule.blockingStep) return false;
      } else if (blockFilter === "blocked" || blockFilter === "has-blocking-step") {
        if (!student.schedule.blockingStep) return false;
      } else {
        if (
          !student.schedule.blockingStep ||
          !student.schedule.blockingStep.toLowerCase().includes(blockFilter)
        ) {
          return false;
        }
      }
    }

    if (filter.accountStatus && (filter.accountStatus as string) !== "all") {
      if (student.accountStatus !== filter.accountStatus) return false;
    }

    return true;
  });
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function searchAdvisingStudents(query: string): Promise<RosterStudent[]> {
  const term = query.trim();
  if (!term) return getAllStudents({ studentType: "advising-student" });

  if (/^\d{2}-/.test(term)) {
    if (!/^\d{2}-\d{4,5}$/.test(term)) return [];
    const profiles = await StudentProfile.find({ studentId: term }).select("userId").lean();
    return getAllStudents({
      studentType: "advising-student",
      userIds: profiles.map((profile) => profile.userId),
    });
  }

  const match = new RegExp(escapeRegex(term), "i");
  const users = await AccountIdentity.find({
    role: "advising-student",
    $or: [{ name: match }, { email: match }],
  })
    .select("_id")
    .lean();

  return getAllStudents({
    studentType: "advising-student",
    userIds: users.map((user) => user._id.toString()),
  });
}

/** Batch advising-student identity for Finance list DTOs; never returns credentials. */
export async function findAdvisingStudentsByUserIds(
  userIds: readonly string[],
): Promise<{ id: string; fullName: string; studentId: string }[]> {
  const validIds = [...new Set(userIds.filter((id) => Types.ObjectId.isValid(id)))];
  if (validIds.length === 0) return [];

  const [users, profiles] = await Promise.all([
    AccountIdentity.find({ _id: { $in: validIds }, role: "advising-student" })
      .select("_id name")
      .lean(),
    StudentProfile.find({ userId: { $in: validIds } })
      .select("userId studentId")
      .lean(),
  ]);
  const studentIdByUser = new Map(
    profiles.flatMap((profile) =>
      profile.studentId ? [[profile.userId, profile.studentId] as const] : [],
    ),
  );
  return users.flatMap((user) => {
    const id = user._id.toString();
    const studentId = studentIdByUser.get(id);
    return user.name && studentId ? [{ id, fullName: user.name, studentId }] : [];
  });
}

/** Exact student ID lookup. Returns advising students only. */
export async function findAdvisingStudentsByStudentId(
  studentId: string,
): Promise<{ id: string; fullName: string; studentId: string }[]> {
  const term = studentId.trim();
  if (!/^\d{2}-\d{4,5}$/.test(term)) return [];

  const profiles = await StudentProfile.find({ studentId: term }).select("userId").lean();
  const userIds = profiles
    .map((profile) => profile.userId)
    .filter((userId) => Types.ObjectId.isValid(userId));
  if (userIds.length === 0) return [];

  const users = await AccountIdentity.find({ _id: { $in: userIds }, role: "advising-student" })
    .select("name")
    .lean();
  return users.flatMap((user) =>
    user.name ? [{ id: user._id.toString(), fullName: user.name, studentId: term }] : [],
  );
}

export type StudentProfileFilter = {
  assignedAdvisorId?: string | undefined;
  major?: string | undefined;
  advisingReason?: AdvisingReason | undefined;
};

/** User ids of student profiles matching every given profile field; callers restrict by role. */
export async function findStudentUserIdsByProfile(filter: StudentProfileFilter): Promise<string[]> {
  const query: Record<string, unknown> = {};
  if (filter.assignedAdvisorId) query.assignedAdvisorId = filter.assignedAdvisorId;
  if (filter.major) query.major = new RegExp(`^${escapeRegex(filter.major.trim())}$`, "i");
  if (filter.advisingReason) query.advisingReasons = filter.advisingReason;
  const profiles = await StudentProfile.find(query).select("userId").lean();
  return profiles.map((profile) => profile.userId);
}

/**
 * Whether an Advisor account is the assigned advisor for an advising student.
 * Used by other domains (for example Finance) without reading StudentProfile directly.
 */
export async function isAdvisorAssignedToAdvisingStudent(
  advisorUserId: string,
  studentUserId: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(advisorUserId) || !Types.ObjectId.isValid(studentUserId)) {
    return false;
  }
  const [advisor, student, profile] = await Promise.all([
    AccountIdentity.findOne({ _id: advisorUserId, role: "advisor" }).select("_id").lean(),
    AccountIdentity.findOne({ _id: studentUserId, role: "advising-student" }).select("_id").lean(),
    StudentProfile.findOne({ userId: studentUserId, assignedAdvisorId: advisorUserId })
      .select("_id")
      .lean(),
  ]);
  return Boolean(advisor && student && profile);
}

/** Profile ObjectIds for advising students assigned to one Advisor account. */
export async function findAssignedAdvisingStudentProfileIds(
  advisorUserId: string,
): Promise<Types.ObjectId[]> {
  const profiles = await StudentProfile.find({ assignedAdvisorId: advisorUserId })
    .select("_id userId")
    .lean();
  if (profiles.length === 0) return [];

  const profilesWithValidUserIds = profiles.filter((profile) =>
    Types.ObjectId.isValid(profile.userId),
  );
  if (profilesWithValidUserIds.length === 0) return [];

  const advisingStudentUserIds = new Set(
    (
      await AccountIdentity.find({
        _id: { $in: profilesWithValidUserIds.map((profile) => profile.userId) },
        role: "advising-student",
      })
        .select("_id")
        .lean()
    ).map((user) => user._id.toString()),
  );

  return profilesWithValidUserIds
    .filter((profile) => advisingStudentUserIds.has(profile.userId))
    .map((profile) => profile._id);
}

/** Profile ObjectIds for advising students matching a request-list search term. */
export async function findAdvisingStudentProfileIdsBySearch(
  search: string,
): Promise<Types.ObjectId[]> {
  const term = search.trim();
  if (!term) return [];

  const match = new RegExp(escapeRegex(term), "i");
  const [profiles, identities] = await Promise.all([
    StudentProfile.find({ studentId: match }).select("_id userId").lean(),
    AccountIdentity.find({ role: "advising-student", name: match }).select("_id").lean(),
  ]);
  const matchedUserIds = new Set(
    [
      ...profiles.map((profile) => profile.userId),
      ...identities.map((identity) => identity._id.toString()),
    ]
      .filter((userId) => /^[a-f\d]{24}$/i.test(userId))
      .map((userId) => userId.toString()),
  );

  const advisingUserIds = new Set(
    matchedUserIds.size
      ? (
          await AccountIdentity.find({
            _id: { $in: [...matchedUserIds] },
            role: "advising-student",
          })
            .select("_id")
            .lean()
        ).map((identity) => identity._id.toString())
      : [],
  );

  const profilesByMatchedUser = advisingUserIds.size
    ? await StudentProfile.find({ userId: { $in: [...advisingUserIds] } })
        .select("_id userId")
        .lean()
    : [];

  const matchedProfiles = [...profiles, ...profilesByMatchedUser];
  const profileIds = new Map<string, Types.ObjectId>();
  for (const profile of matchedProfiles) {
    if (!advisingUserIds.has(profile.userId)) continue;
    profileIds.set(profile._id.toString(), profile._id);
  }
  return [...profileIds.values()];
}

export async function listAdvisingStudentMajors(): Promise<string[]> {
  const users = await AccountIdentity.find({ role: "advising-student" }).select("_id").lean();
  const majors: (string | null)[] = await StudentProfile.distinct("major", {
    userId: { $in: users.map((user) => user._id.toString()) },
  });
  return Array.from(new Set(majors.filter((major): major is string => Boolean(major)))).sort(
    (a, b) => a.localeCompare(b),
  );
}

export type StudentDetails = z.infer<typeof import("./contract.js").studentDetailsSchema>;

export async function getStudentDetails(identifier: string): Promise<StudentDetails | null> {
  let user = Types.ObjectId.isValid(identifier)
    ? await AccountIdentity.findById(identifier).lean()
    : null;

  let profile = null;
  if (user) {
    profile = await StudentProfile.findOne({ userId: user._id.toString() }).lean();
  } else {
    profile = await StudentProfile.findOne({ studentId: identifier }).lean();
    if (profile) {
      user = await AccountIdentity.findById(profile.userId).lean();
    }
  }

  if (!user?.name || !user.email) return null;
  if (user.role !== "normal-student" && user.role !== "advising-student") return null;

  const advisor = profile?.assignedAdvisorId
    ? await getAccountIdentity(profile.assignedAdvisorId)
    : null;

  return {
    id: user._id.toString(),
    fullName: user.name,
    email: user.email,
    studentType: user.role,
    ...studentAcademicFields(profile),
    accountStatus: user.active === false ? "inactive" : "active",
    faculty: profile?.faculty ?? null,
    creditHourAllowance: calculateCreditHourAllowance(
      profile?.currentSemester,
      profile?.gpa == null ? profile?.academicStanding : calculateAcademicStanding(profile.gpa),
    ),
    bachelorProjectEligibility: calculateBachelorProjectEligibility(
      profile?.major,
      profile?.completedCourses ?? [],
    ),
    gpa: profile?.gpa ?? null,
    studyGroup: profile?.studyGroup ?? null,
    enrollmentStatus: (profile?.enrollmentStatus as "active" | "inactive") ?? null,
    assignedAdvisor: advisorView(advisor),
    advisingReasons: profile?.advisingReasons ?? [],
    schedule: await getScheduleSummary(
      user._id.toString(),
      user.role,
      profile?.currentAcademicTermId ?? null,
    ),
  };
}
