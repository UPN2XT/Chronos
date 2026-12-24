import { describe, expect, it } from "vitest";
import { describeNoticeStudent } from "../accounts/coordinator-recipients.js";
import { buildMandatoryRemovalRequestedNotifications } from "../advising/coordinator-notifications.js";
import { buildExtraHoursRequestedNotifications } from "../finance/coordinator-notifications.js";
import {
  buildExitExamRequestedNotifications,
  buildGraduationPlanSubmittedNotifications,
  graduationPlanSubmittedEventId,
} from "../graduation/coordinator-notifications.js";
import { notificationEventSchema } from "./contract.js";

const parties = {
  student: { fullName: "Ahmed Tarek", studentId: "64-10007" },
  advisorName: "Dr. Nadia Hassan",
};
const recipients = ["coordinator-a", "coordinator-b"];
const at = new Date("2026-11-14T08:00:00.000Z");
const studentUserId = "6a0000000000000000000001";

const built = {
  plan: buildGraduationPlanSubmittedNotifications(
    {
      planId: "plan-1",
      studentUserId,
      submittedAt: at,
      termCount: 2,
      totalCreditHours: 40,
      exitExamCourseCode: "CSEN 603",
      parties,
    },
    recipients,
  ),
  exitExam: buildExitExamRequestedNotifications(
    { requestId: "exit-1", studentUserId, courseCode: "CSEN 603", requestedAt: at, parties },
    recipients,
  ),
  removal: buildMandatoryRemovalRequestedNotifications(
    {
      requestId: "removal-1",
      courseCode: "CSEN 401",
      reason: "credit-hours-deferral",
      requestedAt: at,
      parties,
    },
    recipients,
  ),
  extraHours: buildExtraHoursRequestedNotifications(
    {
      requestId: "extra-1",
      courseCodes: ["AS 102"],
      requestedHours: 1,
      totalCost: 800,
      requestedAt: at,
      parties: { student: { fullName: "Hana Khaled", studentId: null }, advisorName: null },
    },
    recipients,
  ),
};

describe("Coordinator notification builders", () => {
  it("builds one valid in-app event per coordinator with a namespaced type and local action link", () => {
    for (const events of Object.values(built)) {
      expect(events.map((event) => event.recipientUserId)).toEqual(recipients);
      expect(new Set(events.map((event) => event.eventId)).size).toBe(1);
      for (const event of events) {
        const parsed = notificationEventSchema.parse(event);
        expect(parsed.actionUrl).toMatch(/^\/[a-z-]+/);
        expect(parsed.occurredAt).toBe(at.toISOString());
      }
    }
    expect(built.plan[0]!.type).toBe("graduation.plan-submitted");
    expect(built.exitExam[0]!.type).toBe("graduation.exit-exam-requested");
    expect(built.removal[0]!.type).toBe("advising.mandatory-removal-requested");
    expect(built.extraHours[0]!.type).toBe("finance.extra-hours-requested");
  });

  it("uses occurrence-stable event IDs", () => {
    expect(built.plan[0]!.eventId).toBe(`graduation:plan:plan-1:submitted:${at.getTime()}`);
    expect(graduationPlanSubmittedEventId("plan-1", new Date(at.getTime() + 1))).not.toBe(
      built.plan[0]!.eventId,
    );
    expect(built.exitExam[0]!.eventId).toBe("graduation:exit-exam:exit-1:submitted");
    expect(built.removal[0]!.eventId).toBe("advising:mandatory-removal:removal-1:submitted");
    expect(built.extraHours[0]!.eventId).toBe("finance:extra-hours:extra-1:submitted");
  });

  it("names the student, advisor and courses in plain text", () => {
    expect(built.plan[0]!.body).toBe(
      "Dr. Nadia Hassan submitted a graduation plan for Ahmed Tarek (64-10007): 2 terms, 40 credit hours, with CSEN 603 covered by an approved exit exam. Accept or reject the plan.",
    );
    expect(built.plan[0]!.actionUrl).toBe(`/graduation-plan?student=${studentUserId}`);
    expect(built.exitExam[0]!.body).toContain(
      "requested an exit exam for CSEN 603 for Ahmed Tarek",
    );
    expect(built.removal[0]!.body).toContain(
      "Reason: deferral after more than 157 completed hours.",
    );
    // Free-text reasons from older records keep a single full stop.
    expect(
      buildMandatoryRemovalRequestedNotifications(
        {
          requestId: "removal-2",
          courseCode: "CSEN 401",
          reason: "Awaiting review.",
          requestedAt: at,
          parties,
        },
        recipients,
      )[0]!.body,
    ).toContain("Reason: Awaiting review. Approve");
    expect(built.extraHours[0]!.body).toBe(
      "An advisor requested 1 extra credit hour for Hana Khaled: AS 102 (EGP 800). Approve or reject the request.",
    );
  });

  it("builds nothing when there is no active coordinator", () => {
    expect(
      buildExitExamRequestedNotifications(
        { requestId: "exit-1", studentUserId, courseCode: "CSEN 603", requestedAt: at, parties },
        [],
      ),
    ).toEqual([]);
    expect(describeNoticeStudent({ fullName: "Dina Hossam", studentId: "64-10011" })).toBe(
      "Dina Hossam (64-10011)",
    );
  });
});
