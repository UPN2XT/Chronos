import type { ClientSession } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deferredChargeCancelledNotification,
  extraHoursDecidedNotification,
  extraHoursDeferredNotification,
  extraHoursPaidNotification,
  extraHoursRefundedNotification,
  gatewayPaymentFailedNotification,
  notifyDeferredChargeCancelled,
  notifyExtraHoursRefunded,
} from "../finance/student-notifications.js";
import {
  exitExamDecidedNotification,
  graduationPlanAcceptedNotification,
  notifyGraduationPlanDecided,
} from "../graduation/student-notifications.js";
import {
  slotChangeDecidedNotification,
  swapCompletedNotifications,
  swapOpenedNotification,
} from "../requests/student-notifications.js";
import {
  notifyScheduleProcessed,
  notifyScheduleReadyForReview,
  notifyScheduleReopened,
  scheduleProcessedNotification,
  scheduleReadyForReviewNotification,
  scheduleReopenedNotification,
} from "../schedules/student-notifications.js";
import { notificationEventSchema } from "./contract.js";
import { studentNoticeNotificationTypes } from "./student-notifications.js";
import { notifications } from "./service.js";

const at = new Date("2026-11-14T10:00:00.000Z");
const session = { id: "transaction-session" } as unknown as ClientSession;
const request = {
  id: "req-1",
  studentUserId: "advising-1",
  courses: [
    { courseCode: "CSEN 501", creditHours: 6 },
    { courseCode: "MATH 501", creditHours: 4 },
  ],
  totalCost: 1000,
};
const advisingSchedule = {
  id: "schedule-1",
  studentUserId: "advising-1",
  kind: "advising",
  revision: 3,
};
const standardSchedule = { ...advisingSchedule, kind: "standard" };

afterEach(() => vi.restoreAllMocks());

function expectValid(event: unknown) {
  const parsed = notificationEventSchema.parse(event);
  expect(studentNoticeNotificationTypes).toContain(parsed.type);
  expect(parsed.actionUrl).toMatch(/^\/[a-z-]+$/);
  return parsed;
}

describe("Notification builders", () => {
  it("builds swap events for the requester and both completion participants", () => {
    const opened = expectValid(
      swapOpenedNotification({
        requestId: "swap-1",
        requesterUserId: "normal-1",
        currentGroup: "1",
        desiredGroups: ["2", "4"],
        occurredAt: at,
      }),
    );
    expect(opened).toMatchObject({
      eventId: "requests:swap:swap-1:opened",
      recipientUserId: "normal-1",
      actionUrl: "/requests",
    });
    expect(opened.body).toContain("group 1 to group 2 or group 4");
    const completed = swapCompletedNotifications({
      requestId: "swap-1",
      requesterUserId: "normal-1",
      requesterPreviousGroup: "1",
      completerUserId: "normal-2",
      completerPreviousGroup: "2",
      occurredAt: at,
    }).map(expectValid);
    expect(completed.map((event) => [event.recipientUserId, event.eventId])).toEqual([
      ["normal-1", "requests:swap:swap-1:completed"],
      ["normal-2", "requests:swap:swap-1:completed"],
    ]);
    expect(completed[0]!.body).toContain("from group 1 to group 2");
    expect(completed[1]!.body).toContain("from group 2 to group 1");
  });

  it("describes slot-change approvals with the replacement and rejections without one", () => {
    const slot = {
      courseCode: "CSEN 501",
      component: "lab",
      groupNumber: "1",
      day: 0,
      startTime: "08:30",
      endTime: "10:00",
    };
    const approved = expectValid(
      slotChangeDecidedNotification({
        requestId: "slot-1",
        studentUserId: "advising-1",
        status: "Approved",
        courseCode: "CSEN 501",
        componentType: "lab",
        currentSlot: slot,
        replacementSlot: {
          ...slot,
          groupNumber: "2",
          day: 2,
          startTime: "10:15",
          endTime: "11:45",
        },
        responseNote: " Fits your day off. ",
        occurredAt: at,
      }),
    );
    expect(approved).toMatchObject({
      eventId: "requests:slot-change:slot-1:decided",
      actionUrl: "/schedule",
    });
    expect(approved.body).toContain("group 1, Sunday 08:30–10:00");
    expect(approved.body).toContain("group 2, Tuesday 10:15–11:45");
    expect(approved.body).toContain("Response: Fits your day off.");
    const rejected = expectValid(
      slotChangeDecidedNotification({
        requestId: "slot-1",
        studentUserId: "advising-1",
        status: "Rejected",
        courseCode: "CSEN 501",
        componentType: "lab",
        currentSlot: slot,
        replacementSlot: null,
        responseNote: null,
        occurredAt: at,
      }),
    );
    expect(rejected.title).toBe("Slot-change request rejected");
    expect(rejected.body).not.toContain("Response:");
  });

  it("builds stable finance events with courses and EGP amounts", () => {
    const decided = expectValid(
      extraHoursDecidedNotification({
        request,
        decision: "approved",
        responseNote: "OK",
        decidedAt: at,
      }),
    );
    expect(decided).toMatchObject({
      eventId: "finance:extra-hours:req-1:decided",
      actionUrl: "/wallet",
    });
    expect(decided.body).toContain("CSEN 501, MATH 501 (10 credit hours, EGP 1,000)");
    expect(
      expectValid(
        extraHoursDecidedNotification({
          request,
          decision: "rejected",
          responseNote: "No",
          decidedAt: at,
        }),
      ).title,
    ).toBe("Extra-hours request rejected");
    expect(
      expectValid(
        extraHoursPaidNotification({
          request,
          method: "gateway",
          paymentReference: "sandbox_1",
          paidAt: at,
        }),
      ).eventId,
    ).toBe("finance:extra-hours:req-1:paid:sandbox_1");
    expect(
      expectValid(
        gatewayPaymentFailedNotification({ request, status: "failed", attempt: 2, occurredAt: at }),
      ).eventId,
    ).toBe("finance:extra-hours:req-1:payment-failed:2");
    const deferred = expectValid(
      extraHoursDeferredNotification({
        request,
        chargeId: "charge-1",
        installmentDueAt: new Date("2026-12-14T22:00:00.000Z"),
        confirmedAt: at,
      }),
    );
    // The installment date is read in Cairo (UTC+2 in December).
    expect(deferred.body).toContain("15 Dec 2026");
  });

  it("notifies a student only of an accepted plan, and of either exit-exam decision", () => {
    const plan = {
      _id: "plan-1",
      studentUserId: "advising-1",
      terms: [{}, {}],
      totalCreditHours: 30,
      decidedAt: at,
    };
    expect(graduationPlanAcceptedNotification({ ...plan, status: "rejected" })).toBeNull();
    expect(graduationPlanAcceptedNotification({ ...plan, status: "submitted" })).toBeNull();
    const accepted = expectValid(
      graduationPlanAcceptedNotification({ ...plan, status: "accepted" }),
    );
    expect(accepted).toMatchObject({
      eventId: "graduation:plan:plan-1:accepted",
      actionUrl: "/my-graduation-plan",
    });
    expect(accepted.body).toContain("2 terms, 30 credit hours");
    const exam = {
      _id: "exam-1",
      studentUserId: "advising-1",
      courseCode: "CSEN 603",
      decidedAt: at,
    };
    expect(exitExamDecidedNotification({ ...exam, status: "pending" })).toBeNull();
    expect(expectValid(exitExamDecidedNotification({ ...exam, status: "approved" })).title).toBe(
      "Exit-exam request approved",
    );
    expect(
      expectValid(exitExamDecidedNotification({ ...exam, status: "rejected" })).body,
    ).toContain("Your Advisor will place the course");
  });

  it("publishes nothing when a graduation plan is rejected", async () => {
    const publish = vi.spyOn(notifications, "publish").mockResolvedValue(undefined);
    await notifyGraduationPlanDecided(
      { _id: "plan-1", studentUserId: "advising-1", status: "rejected" },
      session,
    );
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("Helpers awaiting their producing requirement", () => {
  it("builds schedule review, processing and reopening events only for advising schedules", () => {
    expect(scheduleReadyForReviewNotification(standardSchedule, at)).toBeNull();
    expect(scheduleProcessedNotification(standardSchedule, at)).toBeNull();
    expect(scheduleReopenedNotification(standardSchedule, "Reason", at)).toBeNull();
    expect(expectValid(scheduleReadyForReviewNotification(advisingSchedule, at))).toMatchObject({
      eventId: "schedules:schedule-1:ready-for-review:3",
      type: "schedules.ready-for-review",
      actionUrl: "/schedule",
    });
    expect(expectValid(scheduleProcessedNotification(advisingSchedule, at)).eventId).toBe(
      "schedules:schedule-1:processed:3",
    );
    const reopened = expectValid(
      scheduleReopenedNotification(advisingSchedule, "Capacity change", at),
    );
    expect(reopened.eventId).toBe("schedules:schedule-1:reopened:3");
    expect(reopened.body).toContain("Reason: Capacity change");
    expect(() => scheduleReopenedNotification(advisingSchedule, "  ", at)).toThrow(
      "reason is required",
    );
  });

  it("publishes schedule events in the caller's transaction and skips standard schedules", async () => {
    const publish = vi.spyOn(notifications, "publish").mockResolvedValue(undefined);
    await notifyScheduleReadyForReview(advisingSchedule, at, session);
    await notifyScheduleProcessed(advisingSchedule, at, session);
    await notifyScheduleReopened(advisingSchedule, "Reopened for a seat change", at, session);
    await notifyScheduleProcessed(standardSchedule, at, session);
    expect(
      publish.mock.calls.map(([event, options]) => [event.type, event.recipientUserId, options]),
    ).toEqual([
      ["schedules.ready-for-review", "advising-1", { session }],
      ["schedules.processed", "advising-1", { session }],
      ["schedules.reopened", "advising-1", { session }],
    ]);
  });

  it("builds and publishes refund and deferred-charge cancellation events", async () => {
    const refund = expectValid(
      extraHoursRefundedNotification({
        request,
        refundTransactionId: "tx-1",
        amount: 1000,
        refundedAt: at,
      }),
    );
    expect(refund).toMatchObject({
      eventId: "finance:extra-hours:req-1:refunded:tx-1",
      type: "finance.refund-issued",
      recipientUserId: "advising-1",
    });
    expect(refund.body).toContain("EGP 1,000 was refunded to your wallet");
    const cancelled = expectValid(
      deferredChargeCancelledNotification({ request, chargeId: "charge-1", cancelledAt: at }),
    );
    expect(cancelled.eventId).toBe("finance:extra-hours:req-1:deferred-charge-cancelled:charge-1");
    expect(cancelled.body).toContain("No wallet credit was issued");

    const publish = vi.spyOn(notifications, "publish").mockResolvedValue(undefined);
    await notifyExtraHoursRefunded(
      { request, refundTransactionId: "tx-1", amount: 1000, refundedAt: at },
      session,
    );
    await notifyDeferredChargeCancelled(
      { request, chargeId: "charge-1", cancelledAt: at },
      session,
    );
    expect(publish.mock.calls.map(([event, options]) => [event.type, options])).toEqual([
      ["finance.refund-issued", { session }],
      ["finance.deferred-charge-cancelled", { session }],
    ]);
  });

  it("propagates a publish failure so the caller's transaction aborts", async () => {
    vi.spyOn(notifications, "publish").mockRejectedValue(new Error("store unavailable"));
    await expect(notifyScheduleProcessed(advisingSchedule, at, session)).rejects.toThrow(
      "store unavailable",
    );
  });
});
