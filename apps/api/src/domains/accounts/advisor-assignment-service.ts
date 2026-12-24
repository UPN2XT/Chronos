import { Types } from "mongoose";
import { AccountIdentity, StudentProfile } from "./model.js";
import { notifyAdvisorOfAssignment } from "./advisor-notifications.js";

export class AdvisorAssignmentError extends Error {
  constructor(
    message: string,
    readonly statusCode: 404 | 409,
  ) {
    super(message);
  }
}

type AdvisorAssignmentResponse = {
  studentId: string;
  assignedAdvisor: { id: string; fullName: string; email: string };
  advisorHistory: { advisorId: string; changedAt: string }[];
};

export async function listActiveAdvisors() {
  const advisors = await AccountIdentity.find({
    role: "advisor",
    active: true,
    advisorMembershipActive: { $ne: false },
  })
    .select("_id name email")
    .sort({ name: 1 })
    .lean();

  return advisors
    .filter((advisor) => advisor.name && advisor.email)
    .map((advisor) => ({
      id: advisor._id.toString(),
      fullName: advisor.name!,
      email: advisor.email!,
    }));
}

export async function assignAdvisorToAdvisingStudent(
  studentId: string,
  advisorId: string,
): Promise<AdvisorAssignmentResponse> {
  if (!Types.ObjectId.isValid(studentId) || !Types.ObjectId.isValid(advisorId)) {
    throw new AdvisorAssignmentError("Advising student not found.", 404);
  }
  const normalizedStudentId = studentId.toLowerCase();
  const normalizedAdvisorId = advisorId.toLowerCase();

  const session = await AccountIdentity.db.startSession();
  try {
    let result: AdvisorAssignmentResponse;
    await session.withTransaction(async () => {
      const student = await AccountIdentity.findOne({
        _id: normalizedStudentId,
        role: "advising-student",
      })
        .session(session)
        .select("_id name")
        .lean();
      if (!student) throw new AdvisorAssignmentError("Advising student not found.", 404);

      // Touch the advisor identity in the same transaction. Removal and administrator
      // deactivation update this document, so MongoDB serializes those races with assignment.
      const advisor = await AccountIdentity.findOneAndUpdate(
        {
          _id: normalizedAdvisorId,
          role: "advisor",
          active: true,
          advisorMembershipActive: { $ne: false },
        },
        { $inc: { advisorEligibilityVersion: 1 } },
        { returnDocument: "after", session },
      )
        .select("_id name email")
        .lean();
      if (!advisor?.name || !advisor.email) {
        throw new AdvisorAssignmentError("Active advisor not found.", 404);
      }

      const profile = await StudentProfile.findOne({ userId: normalizedStudentId })
        .session(session)
        .select("assignedAdvisorId advisorHistory")
        .lean();
      if (!profile) throw new AdvisorAssignmentError("Advising student profile not found.", 404);

      const previousAdvisorId = profile.assignedAdvisorId ?? null;
      if (previousAdvisorId === normalizedAdvisorId) {
        result = {
          studentId: normalizedStudentId,
          assignedAdvisor: {
            id: advisor._id.toString(),
            fullName: advisor.name,
            email: advisor.email,
          },
          advisorHistory: (profile.advisorHistory ?? []).map((entry) => ({
            advisorId: entry.advisorId,
            changedAt: entry.changedAt.toISOString(),
          })),
        };
        return;
      }

      const changedAt = new Date();
      const update: {
        $set: { assignedAdvisorId: string };
        $push?: { advisorHistory: { advisorId: string; changedAt: Date } };
      } = { $set: { assignedAdvisorId: normalizedAdvisorId } };
      if (previousAdvisorId)
        update.$push = { advisorHistory: { advisorId: previousAdvisorId, changedAt } };

      const updatedProfile = await StudentProfile.findOneAndUpdate(
        { userId: normalizedStudentId, assignedAdvisorId: previousAdvisorId },
        update,
        { returnDocument: "after", runValidators: true, session },
      ).lean();
      if (!updatedProfile) {
        throw new AdvisorAssignmentError(
          "The advisor assignment changed while you were editing it. Refresh and try again.",
          409,
        );
      }
      // The new advisor's notice commits or rolls back with the assignment.
      await notifyAdvisorOfAssignment(
        {
          studentUserId: normalizedStudentId,
          advisorUserId: normalizedAdvisorId,
          historyLength: updatedProfile.advisorHistory?.length ?? 0,
          student: { fullName: student.name ?? null, studentId: updatedProfile.studentId ?? null },
          occurredAt: changedAt,
        },
        session,
      );
      result = {
        studentId: normalizedStudentId,
        assignedAdvisor: {
          id: advisor._id.toString(),
          fullName: advisor.name,
          email: advisor.email,
        },
        advisorHistory: (updatedProfile.advisorHistory ?? []).map((entry) => ({
          advisorId: entry.advisorId,
          changedAt: entry.changedAt.toISOString(),
        })),
      };
    });
    return result!;
  } finally {
    await session.endSession();
  }
}
