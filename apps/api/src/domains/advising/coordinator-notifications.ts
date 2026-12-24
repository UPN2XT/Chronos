import type { ClientSession } from "mongoose";
import {
  describeNoticeStudent,
  findActiveCoordinatorUserIds,
  findCoordinatorNoticeParties,
  type CoordinatorNoticeParties,
} from "../accounts/coordinator-recipients.js";
import { notifications } from "../notifications/service.js";

// Coordinators are notified when a mandatory-course removal request
// needs their decision. Publishing shares the transaction that
// stores the request.

type NotificationInput = Parameters<typeof notifications.publish>[0];

export const mandatoryRemovalRequestedType = "advising.mandatory-removal-requested";

export function mandatoryRemovalRequestedEventId(requestId: string) {
  return `advising:mandatory-removal:${requestId}:submitted`;
}

/** The Coordinator's decision page; `?request=` opens one removal request. */
export const mandatoryRemovalRequestsPagePath = "/mandatory-course-removal-requests";

export function mandatoryRemovalActionUrl(requestId: string) {
  return `${mandatoryRemovalRequestsPagePath}?${new URLSearchParams({ request: requestId }).toString()}`;
}

const reasonLabels: Record<string, string> = {
  "first-makeup": "first-makeup eligibility",
  "second-makeup": "second-makeup eligibility",
  "credit-hours-deferral": "deferral after more than 157 completed hours",
  "restricted-course-pair": "restricted CS, Math or Physics course pair",
};

export function buildMandatoryRemovalRequestedNotifications(
  input: {
    requestId: string;
    courseCode: string;
    reason: string;
    requestedAt: Date;
    parties: CoordinatorNoticeParties;
  },
  recipientUserIds: readonly string[],
): NotificationInput[] {
  const advisor = input.parties.advisorName ?? "An advisor";
  const reason = reasonLabels[input.reason] ?? input.reason.trim().replace(/\.+$/, "");
  return recipientUserIds.map((recipientUserId) => ({
    eventId: mandatoryRemovalRequestedEventId(input.requestId),
    recipientUserId,
    type: mandatoryRemovalRequestedType,
    title: "Mandatory-course removal needs a decision",
    body: `${advisor} requested removing ${input.courseCode} from the mandatory courses of ${describeNoticeStudent(input.parties.student)}. Reason: ${reason}. Approve or reject the request.`,
    occurredAt: input.requestedAt.toISOString(),
    // Opens the Coordinator decision page with this request selected.
    actionUrl: mandatoryRemovalActionUrl(input.requestId),
    source: { area: "advising", entityId: input.requestId },
  }));
}

/** Publishes the notice for a newly stored request, inside its transaction. */
export async function notifyCoordinatorsOfMandatoryRemovalRequest(
  request: {
    _id: { toString(): string };
    studentUserId: string;
    advisorUserId?: string | null;
    courseCode: string;
    reason?: string | null;
    createdAt?: Date | null;
  },
  session: ClientSession,
) {
  const recipients = await findActiveCoordinatorUserIds(session);
  if (recipients.length === 0) return;
  const parties = await findCoordinatorNoticeParties(
    { studentUserId: request.studentUserId, advisorUserId: request.advisorUserId ?? null },
    session,
  );
  const events = buildMandatoryRemovalRequestedNotifications(
    {
      requestId: request._id.toString(),
      courseCode: request.courseCode,
      reason: request.reason ?? "",
      requestedAt: request.createdAt ?? new Date(),
      parties,
    },
    recipients,
  );
  // Sequential: operations in one transaction session must not run concurrently.
  for (const event of events) await notifications.publish(event, { session });
}
