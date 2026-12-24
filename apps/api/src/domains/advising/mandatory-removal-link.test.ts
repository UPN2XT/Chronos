import { describe, expect, it } from "vitest";
import {
  buildMandatoryRemovalRequestedNotifications,
  mandatoryRemovalActionUrl,
  mandatoryRemovalRequestedEventId,
  mandatoryRemovalRequestedType,
} from "./coordinator-notifications.js";

const requestId = "65f0c0ffee0000000000abcd";
const parties = {
  student: { fullName: "Nour Hassan", studentId: "64-20011" },
  advisorName: "Youssef Adel",
};

function build(
  overrides: Partial<Parameters<typeof buildMandatoryRemovalRequestedNotifications>[0]> = {},
  recipients = ["coordinator-1", "coordinator-2"],
) {
  return buildMandatoryRemovalRequestedNotifications(
    {
      requestId,
      courseCode: "CSEN 401",
      reason: "first-makeup",
      requestedAt: new Date("2026-11-20T08:00:00.000Z"),
      parties,
      ...overrides,
    },
    recipients,
  );
}

describe("Decision link on mandatory-course removal notices", () => {
  it("opens the Coordinator decision page with the request selected", () => {
    expect(mandatoryRemovalActionUrl(requestId)).toBe(
      `/mandatory-course-removal-requests?request=${requestId}`,
    );
  });

  it("links each Coordinator's notice to that page and no longer to pending work", () => {
    const events = build();

    expect(events.map((event) => event.recipientUserId)).toEqual([
      "coordinator-1",
      "coordinator-2",
    ]);
    for (const event of events) {
      expect(event).toMatchObject({
        eventId: mandatoryRemovalRequestedEventId(requestId),
        type: mandatoryRemovalRequestedType,
        actionUrl: `/mandatory-course-removal-requests?request=${requestId}`,
        source: { area: "advising", entityId: requestId },
      });
      expect(event.actionUrl).not.toBe("/pending-work");
    }
  });

  it("names the Advisor, student, course and reason in the body", () => {
    const [event] = build({}, ["coordinator-1"]);

    expect(event!.title).toBe("Mandatory-course removal needs a decision");
    expect(event!.body).toBe(
      "Youssef Adel requested removing CSEN 401 from the mandatory courses of Nour Hassan (64-20011). Reason: first-makeup eligibility. Approve or reject the request.",
    );
  });

  it("falls back to neutral labels without changing the link", () => {
    const [event] = build(
      {
        parties: { student: { fullName: "A student", studentId: null }, advisorName: null },
      },
      ["coordinator-1"],
    );

    expect(event!.body).toBe(
      "An advisor requested removing CSEN 401 from the mandatory courses of A student. Reason: first-makeup eligibility. Approve or reject the request.",
    );
    expect(event!.actionUrl).toBe(`/mandatory-course-removal-requests?request=${requestId}`);
  });

  it("publishes nothing when there are no active Coordinators", () => {
    expect(build({}, [])).toEqual([]);
  });
});
