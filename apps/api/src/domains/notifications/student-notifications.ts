import type { ClientSession } from "mongoose";
import type { NotificationEvent } from "./contract.js";
import { notifications } from "./service.js";

/**
 * Student notifications. Producers build these events from the domain record
 * they changed and publish them inside the same MongoDB transaction.
 */
export const studentNoticeNotificationTypes = [
  "requests.swap-opened",
  "requests.swap-completed",
  "requests.slot-change-decided",
  "schedules.ready-for-review",
  "schedules.processed",
  "schedules.reopened",
  "finance.extra-hours-decided",
  "finance.payment-succeeded",
  "finance.payment-failed",
  "finance.deferred-charge-created",
  "finance.refund-issued",
  "finance.deferred-charge-cancelled",
  "graduation.plan-accepted",
  "graduation.exit-exam-decided",
] as const;
export type StudentNoticeNotificationType = (typeof studentNoticeNotificationTypes)[number];
export type StudentNotification = NotificationEvent & { type: StudentNoticeNotificationType };

/** Publishes sequentially: one MongoDB session cannot run concurrent operations. */
export async function publishStudentNotifications(
  events: readonly StudentNotification[],
  session: ClientSession,
) {
  for (const event of events) await notifications.publish(event, { session });
}

export function formatEgp(amount: number) {
  return `EGP ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(amount)}`;
}

/** University dates are read in Cairo; the stored event time stays a UTC instant. */
export function formatCairoDate(value: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(value);
}

export function formatCourseCodes(codes: readonly string[]) {
  const unique = [...new Set(codes)];
  return unique.length ? unique.join(", ") : "the requested courses";
}

export function responseNoteSentence(note: string | null | undefined, label = "Response") {
  const trimmed = note?.trim();
  return trimmed ? ` ${label}: ${trimmed}` : "";
}
