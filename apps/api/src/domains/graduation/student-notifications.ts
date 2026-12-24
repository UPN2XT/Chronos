import type { ClientSession } from "mongoose";
import {
  publishStudentNotifications,
  responseNoteSentence,
  type StudentNotification,
} from "../notifications/student-notifications.js";

// The advising student's accepted plan and exit-exam requests share one page.
const myGraduationPlanPath = "/my-graduation-plan";

type DecidedPlan = {
  _id?: unknown;
  studentUserId: string;
  status: string;
  terms?: readonly unknown[];
  totalCreditHours?: number;
  exitExamCourseCode?: string | null;
  responseNote?: string | null;
  decidedAt?: Date | string | null;
};

type DecidedExitExamRequest = {
  _id?: unknown;
  studentUserId: string;
  courseCode: string;
  status: string;
  responseNote?: string | null;
  decidedAt?: Date | string | null;
};

function timestamp(value: Date | string | null | undefined) {
  return (value ? new Date(value) : new Date()).toISOString();
}

/**
 * Makes a plan visible to the student only after acceptance, so a rejected plan
 * (returned privately to its Advisor) produces no student notification.
 */
export function graduationPlanAcceptedNotification(plan: DecidedPlan): StudentNotification | null {
  if (plan.status !== "accepted" || !plan._id) return null;
  const planId = String(plan._id);
  const termCount = plan.terms?.length ?? 0;
  const details = [
    termCount ? `${termCount} term${termCount === 1 ? "" : "s"}` : null,
    plan.totalCreditHours != null ? `${plan.totalCreditHours} credit hours` : null,
    plan.exitExamCourseCode ? `exit exam for ${plan.exitExamCourseCode}` : null,
  ].filter(Boolean);
  return {
    eventId: `graduation:plan:${planId}:accepted`,
    recipientUserId: plan.studentUserId,
    type: "graduation.plan-accepted",
    title: "Your graduation plan was accepted",
    body: `The Coordinator accepted your graduation plan${details.length ? ` (${details.join(", ")})` : ""}. It confirms you can complete your remaining graduation requirements within one year.${responseNoteSentence(plan.responseNote)}`,
    occurredAt: timestamp(plan.decidedAt),
    actionUrl: myGraduationPlanPath,
    source: { area: "graduation", entityId: planId },
  };
}

export function exitExamDecidedNotification(
  request: DecidedExitExamRequest,
): StudentNotification | null {
  if ((request.status !== "approved" && request.status !== "rejected") || !request._id) return null;
  const requestId = String(request._id);
  const approved = request.status === "approved";
  return {
    eventId: `graduation:exit-exam:${requestId}:decided`,
    recipientUserId: request.studentUserId,
    type: "graduation.exit-exam-decided",
    title: approved ? "Exit-exam request approved" : "Exit-exam request rejected",
    body: approved
      ? `The Coordinator approved the exit-exam request for ${request.courseCode}. The course can be represented by an exit exam in your graduation plan.${responseNoteSentence(request.responseNote)}`
      : `The Coordinator rejected the exit-exam request for ${request.courseCode}. Your Advisor will place the course in a valid term in your graduation plan.${responseNoteSentence(request.responseNote)}`,
    occurredAt: timestamp(request.decidedAt),
    actionUrl: myGraduationPlanPath,
    source: { area: "graduation", entityId: requestId },
  };
}

/** Call inside the decision transaction; a rejection publishes nothing to the student. */
export async function notifyGraduationPlanDecided(plan: DecidedPlan, session: ClientSession) {
  const event = graduationPlanAcceptedNotification(plan);
  if (event) await publishStudentNotifications([event], session);
}

export async function notifyExitExamDecided(
  request: DecidedExitExamRequest,
  session: ClientSession,
) {
  const event = exitExamDecidedNotification(request);
  if (event) await publishStudentNotifications([event], session);
}
