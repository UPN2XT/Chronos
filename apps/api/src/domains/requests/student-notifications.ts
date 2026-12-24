import type { ClientSession, Types } from "mongoose";
import { StudentProfile } from "../accounts/model.js";
import {
  publishStudentNotifications,
  responseNoteSentence,
  type StudentNotification,
} from "../notifications/student-notifications.js";

// Normal students see their swap requests on /requests; advising students see
// their slot-change requests on their registered schedule page.
const swapRequestsPath = "/requests";
const slotChangeRequestsPath = "/schedule";
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type SlotSnapshot = {
  courseCode: string;
  component: string;
  groupNumber: string;
  day: number;
  startTime: string;
  endTime: string;
};

function describeSlot(slot: SlotSnapshot) {
  return `group ${slot.groupNumber}, ${dayNames[slot.day] ?? "day"} ${slot.startTime}–${slot.endTime}`;
}

function groupList(groups: readonly string[]) {
  const labels = groups.map((group) => `group ${group}`);
  return labels.length > 1
    ? `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`
    : (labels[0] ?? "another group");
}

export function swapOpenedNotification(input: {
  requestId: string;
  requesterUserId: string;
  currentGroup: string;
  desiredGroups: readonly string[];
  occurredAt: Date;
}): StudentNotification {
  return {
    eventId: `requests:swap:${input.requestId}:opened`,
    recipientUserId: input.requesterUserId,
    type: "requests.swap-opened",
    title: "Your schedule swap request is open",
    body: `Your whole-schedule swap request from group ${input.currentGroup} to ${groupList(input.desiredGroups)} is open. An eligible student in a desired group can complete it before the swap deadline.`,
    occurredAt: input.occurredAt.toISOString(),
    actionUrl: swapRequestsPath,
    source: { area: "requests", entityId: input.requestId },
  };
}

/** Both participants receive the completion; the same event ID is unique per recipient. */
export function swapCompletedNotifications(input: {
  requestId: string;
  requesterUserId: string;
  requesterPreviousGroup: string;
  completerUserId: string;
  completerPreviousGroup: string;
  occurredAt: Date;
}): StudentNotification[] {
  const base = {
    eventId: `requests:swap:${input.requestId}:completed`,
    type: "requests.swap-completed" as const,
    occurredAt: input.occurredAt.toISOString(),
    actionUrl: swapRequestsPath,
    source: { area: "requests", entityId: input.requestId },
  };
  const exchanged =
    "Your lecture, tutorial and lab slots were exchanged; your registered courses did not change.";
  return [
    {
      ...base,
      recipientUserId: input.requesterUserId,
      title: "Your schedule swap was completed",
      body: `Another student completed your swap request. You moved from group ${input.requesterPreviousGroup} to group ${input.completerPreviousGroup}. ${exchanged}`,
    },
    {
      ...base,
      recipientUserId: input.completerUserId,
      title: "You completed a schedule swap",
      body: `You completed an open swap request and moved from group ${input.completerPreviousGroup} to group ${input.requesterPreviousGroup}. ${exchanged}`,
    },
  ];
}

export function slotChangeDecidedNotification(input: {
  requestId: string;
  studentUserId: string;
  status: "Approved" | "Rejected";
  courseCode: string;
  componentType: string;
  currentSlot: SlotSnapshot;
  replacementSlot: SlotSnapshot | null;
  responseNote: string | null;
  occurredAt: Date;
}): StudentNotification {
  const approved = input.status === "Approved";
  const subject = `${input.courseCode} ${input.componentType} slot (${describeSlot(input.currentSlot)})`;
  const outcome = approved
    ? `was approved.${input.replacementSlot ? ` Your new slot is ${describeSlot(input.replacementSlot)}.` : ""} Your updated schedule remains ready for your review.`
    : "was rejected. Your current slot is unchanged.";
  return {
    eventId: `requests:slot-change:${input.requestId}:decided`,
    recipientUserId: input.studentUserId,
    type: "requests.slot-change-decided",
    title: approved ? "Slot-change request approved" : "Slot-change request rejected",
    body: `Your request to change the ${subject} ${outcome}${responseNoteSentence(input.responseNote)}`,
    occurredAt: input.occurredAt.toISOString(),
    actionUrl: slotChangeRequestsPath,
    source: { area: "requests", entityId: input.requestId },
  };
}

/** Call inside the transaction that created the Open request. */
export async function notifySwapRequestOpened(
  request: {
    _id: Types.ObjectId;
    requester: Types.ObjectId;
    currentGroup: string;
    desiredGroups: readonly string[];
    createdAt?: Date;
  },
  session: ClientSession,
) {
  // The recipient is the request's own requester, read in the same transaction.
  const requester = await StudentProfile.findById(request.requester)
    .select("userId")
    .session(session)
    .lean();
  if (!requester?.userId) throw new Error("The swap requester's profile was not found.");
  await publishStudentNotifications(
    [
      swapOpenedNotification({
        requestId: request._id.toString(),
        requesterUserId: requester.userId,
        currentGroup: request.currentGroup,
        desiredGroups: request.desiredGroups,
        occurredAt: request.createdAt ?? new Date(),
      }),
    ],
    session,
  );
}

/** Call inside the completion transaction after both schedules were exchanged. */
export async function notifySwapRequestCompleted(
  input: Parameters<typeof swapCompletedNotifications>[0],
  session: ClientSession,
) {
  await publishStudentNotifications(swapCompletedNotifications(input), session);
}

/** Call inside the review transaction after the conditional Pending claim succeeded. */
export async function notifySlotChangeDecided(
  input: Parameters<typeof slotChangeDecidedNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([slotChangeDecidedNotification(input)], session);
}
