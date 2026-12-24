import type { ClientSession } from "mongoose";
import {
  publishStudentNotifications,
  responseNoteSentence,
  type StudentNotification,
} from "../notifications/student-notifications.js";

// An advising student reads a released schedule on the registered schedule page.
const schedulePath = "/schedule";

/**
 * The schedule record whose workflow changed. Only advising schedules have review,
 * processing and reopening transitions; a standard schedule is skipped.
 */
export type ReleasedSchedule = {
  id: string;
  studentUserId: string;
  kind: string;
  revision: number;
};

function base(schedule: ReleasedSchedule, occurredAt: Date) {
  return {
    recipientUserId: schedule.studentUserId,
    occurredAt: occurredAt.toISOString(),
    actionUrl: schedulePath,
    source: { area: "schedules", entityId: schedule.id },
  };
}

export function scheduleReadyForReviewNotification(
  schedule: ReleasedSchedule,
  occurredAt: Date,
): StudentNotification | null {
  if (schedule.kind !== "advising") return null;
  return {
    ...base(schedule, occurredAt),
    eventId: `schedules:${schedule.id}:ready-for-review:${schedule.revision}`,
    type: "schedules.ready-for-review",
    title: "Your schedule is ready for review",
    body: "Your Advisor completed your advising schedule. You can now review it and request a change to a lecture, tutorial or lab slot before the advising deadline.",
  };
}

export function scheduleProcessedNotification(
  schedule: ReleasedSchedule,
  occurredAt: Date,
): StudentNotification | null {
  if (schedule.kind !== "advising") return null;
  return {
    ...base(schedule, occurredAt),
    eventId: `schedules:${schedule.id}:processed:${schedule.revision}`,
    type: "schedules.processed",
    title: "Your schedule was processed",
    body: "Your advising schedule is now final. You can view and download it; new slot-change requests are closed.",
  };
}

export function scheduleReopenedNotification(
  schedule: ReleasedSchedule,
  reason: string,
  occurredAt: Date,
): StudentNotification | null {
  if (schedule.kind !== "advising") return null;
  if (!reason.trim()) throw new Error("A reopening reason is required.");
  return {
    ...base(schedule, occurredAt),
    eventId: `schedules:${schedule.id}:reopened:${schedule.revision}`,
    type: "schedules.reopened",
    title: "Your schedule was reopened",
    body: `Your processed advising schedule was reopened and returned to draft. It is hidden until it is marked Ready for Student Review again.${responseNoteSentence(reason, "Reason")}`,
  };
}

/** Publish the release notice with the workflow transition in its transaction. */
export async function notifyScheduleReadyForReview(
  schedule: ReleasedSchedule,
  occurredAt: Date,
  session: ClientSession,
) {
  const event = scheduleReadyForReviewNotification(schedule, occurredAt);
  if (event) await publishStudentNotifications([event], session);
}

/** Call this in the processing transaction. */
export async function notifyScheduleProcessed(
  schedule: ReleasedSchedule,
  occurredAt: Date,
  session: ClientSession,
) {
  const event = scheduleProcessedNotification(schedule, occurredAt);
  if (event) await publishStudentNotifications([event], session);
}

/** Call this in the reopening transaction, with its reason. */
export async function notifyScheduleReopened(
  schedule: ReleasedSchedule,
  reason: string,
  occurredAt: Date,
  session: ClientSession,
) {
  const event = scheduleReopenedNotification(schedule, reason, occurredAt);
  if (event) await publishStudentNotifications([event], session);
}
