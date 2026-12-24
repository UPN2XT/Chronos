import mongoose, { Types, type ClientSession } from "mongoose";
import {
  describeNoticeStudent,
  findActiveCoordinatorUserIds,
  findCoordinatorNoticeParties,
  type CoordinatorNoticeParties,
} from "../accounts/coordinator-recipients.js";
import { notifications } from "../notifications/service.js";
import { ExitExamRequest, GraduationPlan } from "./model.js";

// Coordinators are notified when a graduation plan is submitted and when
// an exit-exam request needs their decision. Publishing shares the transaction of
// the write it reports, so a rolled-back action leaves no notification behind.

type NotificationInput = Parameters<typeof notifications.publish>[0];

export const graduationPlanSubmittedType = "graduation.plan-submitted";
export const exitExamRequestedType = "graduation.exit-exam-requested";

/** One event per submission: a plan resubmitted after rejection is a new occurrence. */
export function graduationPlanSubmittedEventId(planId: string, submittedAt: Date) {
  return `graduation:plan:${planId}:submitted:${submittedAt.getTime()}`;
}

export function exitExamRequestedEventId(requestId: string) {
  return `graduation:exit-exam:${requestId}:submitted`;
}

/** The Coordinator decides plans and exit-exam requests on the student's plan page. */
function graduationPlanPath(studentUserId: string) {
  return `/graduation-plan?student=${encodeURIComponent(studentUserId)}`;
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function buildGraduationPlanSubmittedNotifications(
  input: {
    planId: string;
    studentUserId: string;
    submittedAt: Date;
    termCount: number;
    totalCreditHours: number;
    exitExamCourseCode: string | null;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const advisor = input.parties.advisorName ?? "An advisor";
  const exitExam = input.exitExamCourseCode
    ? `, with ${input.exitExamCourseCode} covered by an approved exit exam`
    : "";
  return recipientUserIds.map((recipientUserId) => ({
    eventId: graduationPlanSubmittedEventId(input.planId, input.submittedAt),
    recipientUserId,
    type: graduationPlanSubmittedType,
    title: "Graduation plan submitted",
    body: `${advisor} submitted a graduation plan for ${describeNoticeStudent(input.parties.student)}: ${plural(input.termCount, "term")}, ${plural(input.totalCreditHours, "credit hour")}${exitExam}. Accept or reject the plan.`,
    occurredAt: input.submittedAt.toISOString(),
    actionUrl: graduationPlanPath(input.studentUserId),
    source: { area: "graduation", entityId: input.planId },
  }));
}

export function buildExitExamRequestedNotifications(
  input: {
    requestId: string;
    studentUserId: string;
    courseCode: string;
    requestedAt: Date;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const advisor = input.parties.advisorName ?? "An advisor";
  return recipientUserIds.map((recipientUserId) => ({
    eventId: exitExamRequestedEventId(input.requestId),
    recipientUserId,
    type: exitExamRequestedType,
    title: "Exit-exam request needs a decision",
    body: `${advisor} requested an exit exam for ${input.courseCode} for ${describeNoticeStudent(input.parties.student)}. Approve or reject the request.`,
    occurredAt: input.requestedAt.toISOString(),
    actionUrl: graduationPlanPath(input.studentUserId),
    source: { area: "graduation", entityId: input.requestId },
  }));
}

async function publishAll(events: readonly NotificationInput[], session: ClientSession) {
  // Sequential: operations in one transaction session must not run concurrently.
  for (const event of events) await notifications.publish(event, { session });
}

/**
 * Submits a plan with a conditional write (only its creating
 * Advisor, only from a submittable status) and notifies every active Coordinator
 * in the same transaction. Returns null when the plan was not in a submittable
 * state, in which case nothing is published.
 */
export async function submitGraduationPlanWithCoordinatorNotice(
  planId: string,
  update: Record<string, unknown>,
  submission: {
    advisorUserId: string;
    fromStatuses: readonly ("draft" | "rejected")[];
    submittedAt: Date;
  },
) {
  return mongoose.connection.transaction(async (session) => {
    const plan = await GraduationPlan.findOneAndUpdate(
      {
        _id: new Types.ObjectId(planId),
        advisorUserId: submission.advisorUserId,
        status: { $in: [...submission.fromStatuses] },
      },
      { $set: { ...update, submittedAt: submission.submittedAt } },
      { returnDocument: "after", session },
    ).lean();
    if (!plan) return null;
    const recipients = await findActiveCoordinatorUserIds(session);
    if (recipients.length > 0) {
      const parties = await findCoordinatorNoticeParties(
        { studentUserId: plan.studentUserId, advisorUserId: plan.advisorUserId },
        session,
      );
      await publishAll(
        buildGraduationPlanSubmittedNotifications(
          {
            planId,
            studentUserId: plan.studentUserId,
            submittedAt: submission.submittedAt,
            termCount: plan.terms.length,
            totalCreditHours: plan.totalCreditHours,
            exitExamCourseCode: plan.exitExamCourseCode ?? null,
            parties,
          },
          recipients,
        ),
        session,
      );
    }
    return plan;
  });
}

/**
 * Stores a pending exit-exam request and notifies every active
 * Coordinator in the same transaction.
 */
export async function createExitExamRequestWithCoordinatorNotice(doc: Record<string, unknown>) {
  return mongoose.connection.transaction(async (session) => {
    const [created] = await ExitExamRequest.create([doc], { session });
    const request = created!.toObject();
    const recipients = await findActiveCoordinatorUserIds(session);
    if (recipients.length > 0) {
      const parties = await findCoordinatorNoticeParties(
        { studentUserId: request.studentUserId, advisorUserId: request.advisorUserId },
        session,
      );
      await publishAll(
        buildExitExamRequestedNotifications(
          {
            requestId: request._id.toString(),
            studentUserId: request.studentUserId,
            courseCode: request.courseCode,
            requestedAt: request.createdAt ?? new Date(),
            parties,
          },
          recipients,
        ),
        session,
      );
    }
    return request;
  });
}
