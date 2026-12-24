import { Types, type ClientSession } from "mongoose";
import { notifications } from "../notifications/service.js";
import { AccountIdentity, StudentProfile } from "./model.js";

// Advisor notifications produced by the accounts domain.

export const advisorAssignmentNotificationType = "advising.student-assigned";
// Advisors open their assigned-student list; it includes the newly assigned student.
export const advisorAssignmentActionUrl = "/advising";

export type AdvisorAssignmentNotice = {
  studentUserId: string;
  advisorUserId: string;
  /** Advisor-history length after the assignment; distinguishes repeat assignments. */
  historyLength: number;
  student: { fullName: string | null; studentId: string | null };
  occurredAt: Date;
};

export function advisorAssignmentEventId(
  notice: Pick<AdvisorAssignmentNotice, "studentUserId" | "advisorUserId" | "historyLength">,
) {
  return `accounts:advisor-assignment:${notice.studentUserId}:${notice.advisorUserId}:${notice.historyLength}`;
}

export function describeAdvisingStudent(student: {
  fullName: string | null;
  studentId: string | null;
}) {
  const name = student.fullName?.trim() || "an advising student";
  return student.studentId ? `${name} (${student.studentId})` : name;
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Sentence-initial form of {@link describeAdvisingStudent}. */
export function describeAdvisingStudentSubject(student: {
  fullName: string | null;
  studentId: string | null;
}) {
  return capitalize(describeAdvisingStudent(student));
}

export function buildAdvisorAssignmentNotification(notice: AdvisorAssignmentNotice) {
  return {
    eventId: advisorAssignmentEventId(notice),
    recipientUserId: notice.advisorUserId,
    type: advisorAssignmentNotificationType,
    title: "New advising student assigned",
    body: `You are now the assigned advisor for ${describeAdvisingStudent(notice.student)}.`,
    occurredAt: notice.occurredAt.toISOString(),
    actionUrl: advisorAssignmentActionUrl,
    source: { area: "accounts", entityId: notice.studentUserId },
  };
}

/** Publish inside the assignment transaction so the notice commits with the assignment. */
export async function notifyAdvisorOfAssignment(
  notice: AdvisorAssignmentNotice,
  session: ClientSession,
) {
  await notifications.publish(buildAdvisorAssignmentNotification(notice), { session });
}

export type SlotChangeRequesterAdvisor = {
  advisorUserId: string;
  student: { userId: string; fullName: string | null; studentId: string | null };
};

/**
 * Resolve the requester's currently assigned, active advisor within the caller's
 * transaction. Returns null for a student without an eligible assigned advisor.
 */
export async function findSlotChangeRequesterAdvisor(
  requesterProfileId: Types.ObjectId,
  session: ClientSession,
): Promise<SlotChangeRequesterAdvisor | null> {
  const profile = await StudentProfile.findById(requesterProfileId)
    .session(session)
    .select("userId studentId assignedAdvisorId")
    .lean();
  const advisorUserId = profile?.assignedAdvisorId;
  if (!profile || !advisorUserId || !Types.ObjectId.isValid(advisorUserId)) return null;
  // Session operations run sequentially; MongoDB sessions do not allow concurrent use.
  const advisor = await AccountIdentity.findOne({
    _id: advisorUserId,
    role: "advisor",
    active: true,
    advisorMembershipActive: { $ne: false },
  })
    .session(session)
    .select("_id")
    .lean();
  if (!advisor || !Types.ObjectId.isValid(profile.userId)) return null;
  const student = await AccountIdentity.findOne({ _id: profile.userId, role: "advising-student" })
    .session(session)
    .select("name")
    .lean();
  if (!student) return null;
  return {
    advisorUserId: advisor._id.toString(),
    student: {
      userId: profile.userId,
      fullName: student.name ?? null,
      studentId: profile.studentId ?? null,
    },
  };
}
