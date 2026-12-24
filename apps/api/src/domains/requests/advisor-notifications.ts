import type { ClientSession, Types } from "mongoose";
import {
  describeAdvisingStudentSubject,
  findSlotChangeRequesterAdvisor,
  type SlotChangeRequesterAdvisor,
} from "../accounts/advisor-notifications.js";
import { notifications } from "../notifications/service.js";

// Notify the requester's assigned advisor when a slot-change request is
// submitted or withdrawn. Always called inside the request mutation's transaction.

export type SlotChangeAdvisorEvent = "submitted" | "withdrawn";

export const slotChangeNotificationTypes = {
  submitted: "requests.slot-change-submitted",
  withdrawn: "requests.slot-change-withdrawn",
} as const satisfies Record<SlotChangeAdvisorEvent, string>;

// Staff slot-change request page. The link carries only the request ID, which the page
// reads from the `request` query parameter to open that request's details.
export const slotChangeRequestsPagePath = "/slot-change-requests";

export function slotChangeNotificationActionUrl(requestId: string) {
  return `${slotChangeRequestsPagePath}?${new URLSearchParams({ request: requestId }).toString()}`;
}

export type SlotChangeNotice = {
  requestId: string;
  courseCode: string;
  componentType: string;
  currentSlot: {
    groupNumber?: string | null;
    day?: number | null;
    startTime?: string | null;
    endTime?: string | null;
  };
};

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function slotChangeEventId(requestId: string, event: SlotChangeAdvisorEvent) {
  return `requests:slot-change:${requestId}:${event}`;
}

function describeSlot(notice: SlotChangeNotice) {
  const { groupNumber, day, startTime, endTime } = notice.currentSlot;
  const parts = [`${notice.courseCode} ${notice.componentType}`];
  if (groupNumber) parts.push(`group ${groupNumber}`);
  const weekday = typeof day === "number" ? weekdays[day] : undefined;
  if (weekday && startTime && endTime) parts.push(`${weekday} ${startTime}–${endTime}`);
  return parts.join(", ");
}

export function buildSlotChangeAdvisorNotification(
  event: SlotChangeAdvisorEvent,
  notice: SlotChangeNotice,
  recipient: SlotChangeRequesterAdvisor,
  occurredAt: Date,
) {
  const student = describeAdvisingStudentSubject(recipient.student);
  const slot = describeSlot(notice);
  return {
    eventId: slotChangeEventId(notice.requestId, event),
    recipientUserId: recipient.advisorUserId,
    type: slotChangeNotificationTypes[event],
    title:
      event === "submitted"
        ? `Slot-change request submitted for ${notice.courseCode}`
        : `Slot-change request withdrawn for ${notice.courseCode}`,
    body:
      event === "submitted"
        ? `${student} requested a change to their ${slot} slot.`
        : `${student} withdrew their pending change request for the ${slot} slot.`,
    occurredAt: occurredAt.toISOString(),
    actionUrl: slotChangeNotificationActionUrl(notice.requestId),
    source: { area: "requests", entityId: notice.requestId },
  };
}

/**
 * Publish to the requester's currently assigned advisor in the caller's transaction.
 * A student without an eligible assigned advisor produces no notification.
 */
export async function notifyAssignedAdvisorOfSlotChange(
  event: SlotChangeAdvisorEvent,
  requester: Types.ObjectId,
  notice: SlotChangeNotice,
  session: ClientSession,
  occurredAt = new Date(),
) {
  const recipient = await findSlotChangeRequesterAdvisor(requester, session);
  if (!recipient) return false;
  await notifications.publish(
    buildSlotChangeAdvisorNotification(event, notice, recipient, occurredAt),
    { session },
  );
  return true;
}
