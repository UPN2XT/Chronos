import mongoose from "mongoose";
import {
  describeNoticeStudent,
  findActiveCoordinatorUserIds,
  findCoordinatorNoticeParties,
  type CoordinatorNoticeParties,
} from "../accounts/coordinator-recipients.js";
import { notifications } from "../notifications/service.js";
import { ExtraHoursRequest } from "./model.js";

// Coordinators are notified when an extra-hours request needs
// their decision, and when an Advisor asks for an approved paid or
// unpaid-deferred request to be reversed. Publishing shares the
// transaction that stores the request.

type NotificationInput = Parameters<typeof notifications.publish>[0];

export const extraHoursRequestedType = "finance.extra-hours-requested";
export const financialReversalRequestedType = "finance.reversal-requested";
export const financialReversalDeclinedType = "finance.reversal-declined";

export function financialReversalRequestedEventId(requestId: string) {
  // One Advisor request per ExtraHoursRequest: the status leaves paid/deferred once the
  // Coordinator reverses it, and nothing else can re-open the request, so no revision.
  return `finance:reversal:${requestId}:requested`;
}

export function financialReversalDeclinedEventId(requestId: string, declinedAt: Date) {
  // A declined request is cleared and may be requested again, so each decline is keyed by
  // its own instant. The conditional write in the producer ensures one decline per pending request.
  return `finance:reversal:${requestId}:declined:${declinedAt.getTime()}`;
}

export function buildFinancialReversalRequestedNotifications(
  input: {
    requestId: string;
    reversalType: "refund" | "deferred-charge-cancellation";
    courseCodes: readonly string[];
    amount: number;
    requestedAt: Date;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const advisor = input.parties.advisorName ?? "An advisor";
  const cost = `EGP ${input.amount.toLocaleString("en-US")}`;
  const outcome =
    input.reversalType === "refund"
      ? `refund ${cost} to the student's wallet`
      : `remove ${cost} from the student's next installment without a wallet credit`;
  return recipientUserIds.map((recipientUserId) => ({
    eventId: financialReversalRequestedEventId(input.requestId),
    recipientUserId,
    type: financialReversalRequestedType,
    title: "Extra-hours cancellation needs reversal",
    body: `${advisor} requested cancellation of the extra-hours request for ${describeNoticeStudent(input.parties.student)}: ${input.courseCodes.join(", ")}. Reverse it to ${outcome}.`,
    occurredAt: input.requestedAt.toISOString(),
    // The Coordinator reviews and reverses the request on the detail page.
    actionUrl: `/extra-hours/financial-records/${input.requestId}`,
    source: { area: "finance", entityId: input.requestId },
  }));
}

/** Sent to the requesting Advisor only when a Coordinator declines their cancellation request. */
export function buildFinancialReversalDeclinedNotifications(
  input: {
    requestId: string;
    courseCodes: readonly string[];
    amount: number;
    declinedAt: Date;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const cost = `EGP ${input.amount.toLocaleString("en-US")}`;
  return recipientUserIds.map((recipientUserId) => ({
    eventId: financialReversalDeclinedEventId(input.requestId, input.declinedAt),
    recipientUserId,
    type: financialReversalDeclinedType,
    title: "Cancellation request declined",
    body: `The Coordinator declined your cancellation request for the extra-hours request for ${describeNoticeStudent(input.parties.student)}: ${input.courseCodes.join(", ")} (${cost}). The request stays approved.`,
    occurredAt: input.declinedAt.toISOString(),
    actionUrl: "/extra-hours",
    source: { area: "finance", entityId: input.requestId },
  }));
}

export function extraHoursRequestedEventId(requestId: string) {
  return `finance:extra-hours:${requestId}:submitted`;
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function buildExtraHoursRequestedNotifications(
  input: {
    requestId: string;
    courseCodes: readonly string[];
    requestedHours: number;
    totalCost: number;
    requestedAt: Date;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const advisor = input.parties.advisorName ?? "An advisor";
  const cost = `EGP ${input.totalCost.toLocaleString("en-US")}`;
  return recipientUserIds.map((recipientUserId) => ({
    eventId: extraHoursRequestedEventId(input.requestId),
    recipientUserId,
    type: extraHoursRequestedType,
    title: "Extra-hours request needs a decision",
    body: `${advisor} requested ${plural(input.requestedHours, "extra credit hour")} for ${describeNoticeStudent(input.parties.student)}: ${input.courseCodes.join(", ")} (${cost}). Approve or reject the request.`,
    occurredAt: input.requestedAt.toISOString(),
    // The Coordinator finds the request by student ID and decides it there.
    actionUrl: "/extra-hours",
    source: { area: "finance", entityId: input.requestId },
  }));
}

/**
 * Stores a pending extra-hours request and notifies every
 * active Coordinator in the same transaction.
 */
export async function createExtraHoursRequestWithCoordinatorNotice(doc: {
  studentUserId: string;
  advisorUserId: string;
  academicTermId: string;
  status: "pending";
  courses: { courseCode: string }[];
  requestedHours: number;
  totalCost: number;
  eligibilitySnapshot: {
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
}) {
  return mongoose.connection.transaction(async (session) => {
    const [request] = await ExtraHoursRequest.create([doc], { session });
    const id = request!._id.toString();
    const submittedAt = request!.createdAt ?? new Date();
    const recipients = await findActiveCoordinatorUserIds(session);
    if (recipients.length > 0) {
      const parties = await findCoordinatorNoticeParties(
        { studentUserId: doc.studentUserId, advisorUserId: doc.advisorUserId },
        session,
      );
      const events = buildExtraHoursRequestedNotifications(
        {
          requestId: id,
          courseCodes: doc.courses.map((course) => course.courseCode),
          requestedHours: doc.requestedHours,
          totalCost: doc.totalCost,
          requestedAt: submittedAt,
          parties,
        },
        recipients,
      );
      // Sequential: operations in one transaction session must not run concurrently.
      for (const event of events) await notifications.publish(event, { session });
    }
    return { id, submittedAt };
  });
}
