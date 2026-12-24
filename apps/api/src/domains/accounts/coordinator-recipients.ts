import { Types, type ClientSession } from "mongoose";
import { AccountIdentity, StudentProfile } from "./model.js";

/**
 * Recipient rule. Coordinators are not assigned to students: the rules
 * has a single Coordinator role that decides every graduation plan, exit-exam,
 * mandatory-course removal, extra-hours and financial-reversal request. Each such
 * event therefore goes to every coordinator account that can currently sign in
 * (`role: "coordinator"` and `active: true`, the same activity rule the auth
 * middleware enforces). Inactive coordinators, advisors, students and
 * administrators receive nothing.
 *
 * Call this inside the producer's transaction so the recipients and the domain
 * write share one snapshot.
 */
export async function findActiveCoordinatorUserIds(session?: ClientSession | null) {
  const coordinators = await AccountIdentity.find({ role: "coordinator", active: true })
    .select("_id")
    .sort({ _id: 1 })
    .session(session ?? null)
    .lean();
  return coordinators.map((coordinator) => coordinator._id.toString());
}

export type CoordinatorNoticeParties = {
  student: { fullName: string; studentId: string | null };
  advisorName: string | null;
};

/**
 * Display names for a notification body. Falls back to neutral labels so
 * a missing name never blocks the domain action that is being reported.
 */
export async function findCoordinatorNoticeParties(
  input: { studentUserId: string; advisorUserId?: string | null },
  session?: ClientSession | null,
): Promise<CoordinatorNoticeParties> {
  const ids = [input.studentUserId, input.advisorUserId].filter(
    (id): id is string => typeof id === "string" && Types.ObjectId.isValid(id),
  );
  // Sequential: operations sharing a transaction session must not run concurrently.
  const identities =
    ids.length === 0
      ? []
      : await AccountIdentity.find({ _id: { $in: ids } })
          .select("_id name")
          .session(session ?? null)
          .lean();
  const profile = await StudentProfile.findOne({ userId: input.studentUserId })
    .select("studentId")
    .session(session ?? null)
    .lean();
  const names = new Map(identities.map((identity) => [identity._id.toString(), identity.name]));
  return {
    student: {
      fullName: names.get(input.studentUserId) || "A student",
      studentId: profile?.studentId ?? null,
    },
    advisorName: (input.advisorUserId && names.get(input.advisorUserId)) || null,
  };
}

/** "Mohamed Salah (64-10002)", or the name alone when no student ID is recorded. */
export function describeNoticeStudent(student: CoordinatorNoticeParties["student"]) {
  return student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName;
}
