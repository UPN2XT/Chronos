import type { ClientSession } from "mongoose";
import {
  formatCairoDate,
  formatCourseCodes,
  formatEgp,
  publishStudentNotifications,
  responseNoteSentence,
  type StudentNotification,
} from "../notifications/student-notifications.js";

// Advising students settle and review extra hours on their wallet page.
const walletPath = "/wallet";

type ExtraHoursRecord = {
  id: string;
  studentUserId: string;
  courses: readonly { courseCode: string; creditHours: number }[];
  totalCost: number;
};

function summary(request: ExtraHoursRecord) {
  const hours = request.courses.reduce((total, course) => total + course.creditHours, 0);
  return `${formatCourseCodes(request.courses.map((course) => course.courseCode))} (${hours} credit hour${hours === 1 ? "" : "s"}, ${formatEgp(request.totalCost)})`;
}

function base(request: ExtraHoursRecord, occurredAt: Date) {
  return {
    recipientUserId: request.studentUserId,
    occurredAt: occurredAt.toISOString(),
    actionUrl: walletPath,
    source: { area: "finance", entityId: request.id },
  };
}

export function extraHoursDecidedNotification(input: {
  request: ExtraHoursRecord;
  decision: "approved" | "rejected";
  responseNote: string;
  decidedAt: Date;
}): StudentNotification {
  const approved = input.decision === "approved";
  return {
    ...base(input.request, input.decidedAt),
    eventId: `finance:extra-hours:${input.request.id}:decided`,
    type: "finance.extra-hours-decided",
    title: approved ? "Extra-hours request approved" : "Extra-hours request rejected",
    body: approved
      ? `The Coordinator approved extra hours for ${summary(input.request)}. Choose to pay now or add the amount to your next installment; the hours and courses activate only after you settle.${responseNoteSentence(input.responseNote)}`
      : `The Coordinator rejected the extra-hours request for ${summary(input.request)}. Nothing will be charged.${responseNoteSentence(input.responseNote)}`,
  };
}

export function extraHoursPaidNotification(input: {
  request: ExtraHoursRecord;
  method: "wallet" | "gateway";
  /** Wallet transaction ID or the gateway's provider reference. */
  paymentReference: string;
  paidAt: Date;
}): StudentNotification {
  const via = input.method === "wallet" ? "from your wallet" : "through the payment gateway";
  return {
    ...base(input.request, input.paidAt),
    eventId: `finance:extra-hours:${input.request.id}:paid:${input.paymentReference}`,
    type: "finance.payment-succeeded",
    title: "Extra-hours payment received",
    body: `You paid ${formatEgp(input.request.totalCost)} ${via} for ${formatCourseCodes(input.request.courses.map((course) => course.courseCode))}. Reference: ${input.paymentReference}. The approved hours and courses are now active, and your receipt is available.`,
  };
}

export function gatewayPaymentFailedNotification(input: {
  request: ExtraHoursRecord;
  status: "failed" | "cancelled";
  attempt: number;
  occurredAt: Date;
}): StudentNotification {
  const cancelled = input.status === "cancelled";
  return {
    ...base(input.request, input.occurredAt),
    eventId: `finance:extra-hours:${input.request.id}:payment-${input.status}:${input.attempt}`,
    type: "finance.payment-failed",
    title: cancelled ? "Gateway payment cancelled" : "Gateway payment failed",
    body: `Your gateway payment of ${formatEgp(input.request.totalCost)} for ${formatCourseCodes(input.request.courses.map((course) => course.courseCode))} was ${cancelled ? "cancelled" : "not completed"}. Nothing was charged. The request is still awaiting your payment choice, so you can retry.`,
  };
}

export function extraHoursDeferredNotification(input: {
  request: ExtraHoursRecord;
  chargeId: string;
  installmentDueAt: Date;
  confirmedAt: Date;
}): StudentNotification {
  return {
    ...base(input.request, input.confirmedAt),
    eventId: `finance:extra-hours:${input.request.id}:deferred`,
    type: "finance.deferred-charge-created",
    title: "Extra-hours charge added to your next installment",
    body: `${formatEgp(input.request.totalCost)} for ${formatCourseCodes(input.request.courses.map((course) => course.courseCode))} will be added to your installment due ${formatCairoDate(input.installmentDueAt)}. The approved hours and courses are now active; your deferred-payment confirmation is available.`,
  };
}

/**
 * Called by the reversal transaction once a paid amount is credited back to the
 * student's wallet.
 */
export function extraHoursRefundedNotification(input: {
  request: ExtraHoursRecord;
  /** The refund-credit wallet transaction that records the reversal. */
  refundTransactionId: string;
  amount: number;
  refundedAt: Date;
}): StudentNotification {
  return {
    ...base(input.request, input.refundedAt),
    eventId: `finance:extra-hours:${input.request.id}:refunded:${input.refundTransactionId}`,
    type: "finance.refund-issued",
    title: "Extra-hours payment refunded",
    body: `${formatEgp(input.amount)} was refunded to your wallet for the cancelled extra-hours request for ${formatCourseCodes(input.request.courses.map((course) => course.courseCode))}. The related extra hours and courses were removed.`,
  };
}

/** Called by the reversal that removes an unpaid deferred charge. */
export function deferredChargeCancelledNotification(input: {
  request: ExtraHoursRecord;
  chargeId: string;
  cancelledAt: Date;
}): StudentNotification {
  return {
    ...base(input.request, input.cancelledAt),
    eventId: `finance:extra-hours:${input.request.id}:deferred-charge-cancelled:${input.chargeId}`,
    type: "finance.deferred-charge-cancelled",
    title: "Deferred extra-hours charge cancelled",
    body: `The deferred charge of ${formatEgp(input.request.totalCost)} for ${formatCourseCodes(input.request.courses.map((course) => course.courseCode))} was removed from your next installment. No wallet credit was issued, and the related extra hours and courses were removed.`,
  };
}

export async function notifyExtraHoursDecided(
  input: Parameters<typeof extraHoursDecidedNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([extraHoursDecidedNotification(input)], session);
}

export async function notifyExtraHoursPaid(
  input: Parameters<typeof extraHoursPaidNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([extraHoursPaidNotification(input)], session);
}

export async function notifyGatewayPaymentFailed(
  input: Parameters<typeof gatewayPaymentFailedNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([gatewayPaymentFailedNotification(input)], session);
}

export async function notifyExtraHoursDeferred(
  input: Parameters<typeof extraHoursDeferredNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([extraHoursDeferredNotification(input)], session);
}

/** Publish in the same transaction as the wallet refund credit. */
export async function notifyExtraHoursRefunded(
  input: Parameters<typeof extraHoursRefundedNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([extraHoursRefundedNotification(input)], session);
}

/** Publish in the same transaction that cancels the deferred charge. */
export async function notifyDeferredChargeCancelled(
  input: Parameters<typeof deferredChargeCancelledNotification>[0],
  session: ClientSession,
) {
  await publishStudentNotifications([deferredChargeCancelledNotification(input)], session);
}
