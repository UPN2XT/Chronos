import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notificationEventSchema } from "../notifications/contract.js";
import {
  buildSlotChangeAdvisorNotification,
  notifyAssignedAdvisorOfSlotChange,
  slotChangeEventId,
  slotChangeNotificationActionUrl,
} from "./advisor-notifications.js";

const mocks = vi.hoisted(() => ({ findAdvisor: vi.fn(), publish: vi.fn() }));
vi.mock("../accounts/advisor-notifications.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../accounts/advisor-notifications.js")>()),
  findSlotChangeRequesterAdvisor: mocks.findAdvisor,
}));
vi.mock("../notifications/service.js", () => ({ notifications: { publish: mocks.publish } }));

const requestId = "507f1f77bcf86cd799439011";
const requester = new Types.ObjectId("507f1f77bcf86cd799439012");
const session = { id: "session" } as never;
const notice = {
  requestId,
  courseCode: "CSEN 501",
  componentType: "lab",
  currentSlot: { groupNumber: "1", day: 0, startTime: "08:30", endTime: "10:00" },
};
const recipient = {
  advisorUserId: "64a000000000000000000003",
  student: { userId: "64a000000000000000000001", fullName: "Mohamed Salah", studentId: "64-10002" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.publish.mockResolvedValue(undefined);
});

describe("Slot-change advisor notifications", () => {
  it("builds valid submitted and withdrawn notices for the assigned advisor", () => {
    const occurredAt = new Date("2026-11-14T09:00:00.000Z");
    const submitted = buildSlotChangeAdvisorNotification(
      "submitted",
      notice,
      recipient,
      occurredAt,
    );
    const withdrawn = buildSlotChangeAdvisorNotification(
      "withdrawn",
      notice,
      recipient,
      occurredAt,
    );

    expect(submitted).toEqual({
      eventId: `requests:slot-change:${requestId}:submitted`,
      recipientUserId: recipient.advisorUserId,
      type: "requests.slot-change-submitted",
      title: "Slot-change request submitted for CSEN 501",
      body: "Mohamed Salah (64-10002) requested a change to their CSEN 501 lab, group 1, Sunday 08:30–10:00 slot.",
      occurredAt: occurredAt.toISOString(),
      actionUrl: `/slot-change-requests?request=${requestId}`,
      source: { area: "requests", entityId: requestId },
    });
    expect(withdrawn).toMatchObject({
      eventId: slotChangeEventId(requestId, "withdrawn"),
      type: "requests.slot-change-withdrawn",
      title: "Slot-change request withdrawn for CSEN 501",
      body: "Mohamed Salah (64-10002) withdrew their pending change request for the CSEN 501 lab, group 1, Sunday 08:30–10:00 slot.",
    });
    expect(() => notificationEventSchema.parse(submitted)).not.toThrow();
    expect(() => notificationEventSchema.parse(withdrawn)).not.toThrow();
  });

  it("builds a deep link to the staff request page that carries only the request ID", () => {
    const url = new URL(slotChangeNotificationActionUrl(requestId), "https://chronos.test");

    expect(slotChangeNotificationActionUrl(requestId)).toBe(
      `/slot-change-requests?request=${requestId}`,
    );
    expect(url.pathname).toBe("/slot-change-requests");
    expect([...url.searchParams.keys()]).toEqual(["request"]);
    expect(url.searchParams.get("request")).toBe(requestId);
  });

  it("omits slot details that are unavailable and names an unnamed student generically", () => {
    const event = buildSlotChangeAdvisorNotification(
      "submitted",
      { ...notice, currentSlot: {} },
      { ...recipient, student: { ...recipient.student, fullName: null, studentId: null } },
      new Date(),
    );
    expect(event.body).toBe("An advising student requested a change to their CSEN 501 lab slot.");
  });

  it("publishes to the requester's assigned advisor in the caller's session", async () => {
    mocks.findAdvisor.mockResolvedValue(recipient);

    await expect(
      notifyAssignedAdvisorOfSlotChange("withdrawn", requester, notice, session),
    ).resolves.toBe(true);

    expect(mocks.findAdvisor).toHaveBeenCalledWith(requester, session);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: recipient.advisorUserId,
        eventId: `requests:slot-change:${requestId}:withdrawn`,
      }),
      { session },
    );
  });

  it("publishes nothing for a student without an assigned advisor", async () => {
    mocks.findAdvisor.mockResolvedValue(null);

    await expect(
      notifyAssignedAdvisorOfSlotChange("submitted", requester, notice, session),
    ).resolves.toBe(false);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("propagates publishing failures to the owning transaction", async () => {
    mocks.findAdvisor.mockResolvedValue(recipient);
    mocks.publish.mockRejectedValueOnce(new Error("Inbox unavailable"));

    await expect(
      notifyAssignedAdvisorOfSlotChange("submitted", requester, notice, session),
    ).rejects.toThrow("Inbox unavailable");
  });
});
