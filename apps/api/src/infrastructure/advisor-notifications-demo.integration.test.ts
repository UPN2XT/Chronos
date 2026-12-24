import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth, type Auth } from "./auth.js";
import { getTaggedDemoUsers } from "./demo-users.js";
import { provisionDemoSystem } from "./demo-system.js";
import { AccountIdentity, StudentProfile } from "../domains/accounts/model.js";
import { assignAdvisorToAdvisingStudent } from "../domains/accounts/service.js";
import { Notification } from "../domains/notifications/model.js";
import {
  demoAdvisorNoticeNotificationTypes,
  demoAdvisorNoticeWithdrawnExample,
} from "../domains/notifications/demo-advisor-notifications.js";
import { createNotificationService, notifications } from "../domains/notifications/service.js";
import { SlotChangeRequest } from "../domains/requests/model.js";
import { requestsService } from "../domains/requests/service.js";
import { calendarService } from "../domains/schedules/calendar-service.js";

const types = [...demoAdvisorNoticeNotificationTypes];

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Demo advisor notifications",
  { timeout: 60_000 },
  () => {
    const dbName = `chronos_demo_test_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;
    let entries: Awaited<ReturnType<typeof getTaggedDemoUsers>>;
    const user = (key: string) => entries.find((entry) => entry.fixture.key === key)!.user;
    const advisorNoticeInbox = (recipientUserId: string) =>
      Notification.find({ recipientUserId, type: { $in: types } })
        .sort({ createdAt: 1, _id: 1 })
        .lean();

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "isolated-advisor-notice-demo-secret-at-least-32-characters",
      );
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName,
        serverSelectionTimeoutMS: 5_000,
      });
      auth = createAuth(mongoose.connection, async () => {});
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      entries = await getTaggedDemoUsers(auth);
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== dbName ||
            !/^chronos_demo_test_[a-f\d]{32}$/.test(dbName)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
      }
    });

    it("seeds live-format examples in the demo advisors' inboxes", async () => {
      const students = entries.filter((entry) => entry.fixture.role === "advising-student");
      for (const student of students) {
        const profile = await StudentProfile.findOne({ userId: student.user.id }).lean();
        const notices = await Notification.find({
          type: "advising.student-assigned",
          "source.entityId": student.user.id,
        }).lean();
        expect(notices.map((notice) => notice.recipientUserId)).toEqual([
          profile!.assignedAdvisorId,
        ]);
        expect(notices[0]).toMatchObject({
          eventId: `accounts:advisor-assignment:${student.user.id}:${profile!.assignedAdvisorId}:0`,
          body: `You are now the assigned advisor for ${student.user.name} (${profile!.studentId}).`,
          actionUrl: "/advising",
          readAt: null,
        });
      }

      const nadia = user("advisor").id;
      const slotNotices = (await advisorNoticeInbox(nadia)).filter(
        (notice) => notice.type !== "advising.student-assigned",
      );
      expect(slotNotices.map((notice) => [notice.type, notice.title])).toEqual([
        ["requests.slot-change-submitted", "Slot-change request submitted for CSEN 501"],
        ["requests.slot-change-submitted", "Slot-change request submitted for CSEN 501"],
        ["requests.slot-change-submitted", expect.stringMatching(/^Slot-change request submitted/)],
        ["requests.slot-change-withdrawn", expect.stringMatching(/^Slot-change request withdrawn/)],
      ]);
      expect(
        slotNotices.every((notice) =>
          notice.actionUrl?.startsWith("/slot-change-requests?request="),
        ),
      ).toBe(true);
      expect(slotNotices[3]!.body).toContain("Salma Nasser (64-10012) withdrew");
      expect(
        await Notification.countDocuments({
          type: { $in: types.slice(1) },
          recipientUserId: { $ne: nadia },
        }),
      ).toBe(0);
      const example = await SlotChangeRequest.find({
        preferenceNote: demoAdvisorNoticeWithdrawnExample.preferenceNote,
      }).lean();
      expect(example.map((request) => request.status)).toEqual(["Withdrawn"]);
    });

    it("supports each trigger live with the demo accounts", async () => {
      const nadia = user("advisor").id;
      const others = entries
        .filter((entry) => entry.fixture.role === "advisor" && entry.user.id !== nadia)
        .map((entry) => entry.user.id);
      const otherCounts = await Promise.all(
        others.map(async (id) => (await advisorNoticeInbox(id)).length),
      );
      const before = (await advisorNoticeInbox(nadia)).length;

      // Coordinator reassigns Youssef Ali (advising-student-3) to Dr. Nadia Hassan.
      const youssef = user("advising-student-3").id;
      await assignAdvisorToAdvisingStudent(youssef, nadia);

      // Salma Nasser submits, then withdraws a tutorial slot-change request.
      const salma = { ...user("advising-student-11"), role: "advising-student" as const };
      const weekly = await calendarService.getWeeklySchedule(salma, salma.id);
      expect(weekly.schedule).toMatchObject({
        stage: "review-ready",
        workflow: { status: "ready-for-student-review" },
        blockingIssues: [],
      });
      const tutorial = weekly.schedule!.sessions.find(
        (session) => session.courseCode === "CSEN 501" && session.component === "tutorial",
      )!;
      const request = await requestsService.createSlotChangeRequest(salma, {
        courseCode: tutorial.courseCode,
        componentType: "tutorial",
        currentSlotId: tutorial.id,
        preferenceNote: "Any later tutorial group works for me.",
      });
      await requestsService.withdrawSlotChangeRequest(salma, request.id);

      const received = (await advisorNoticeInbox(nadia)).slice(before);
      expect(received.map((notice) => notice.type)).toEqual([
        "advising.student-assigned",
        "requests.slot-change-submitted",
        "requests.slot-change-withdrawn",
      ]);
      expect(received[0]!.body).toContain("Youssef Ali (64-10004)");
      expect(received[0]!.eventId).toMatch(/:1$/);
      expect(received[1]!.eventId).toBe(`requests:slot-change:${request.id}:submitted`);
      expect(received[2]!.eventId).toBe(`requests:slot-change:${request.id}:withdrawn`);
      // Previous and unrelated advisors receive nothing.
      expect(
        await Promise.all(others.map(async (id) => (await advisorNoticeInbox(id)).length)),
      ).toEqual(otherCounts);
      const page = await createNotificationService().listOwn(nadia, {
        filter: "unread",
        limit: 50,
      });
      expect(page.items.map((item) => item.type)).toEqual(
        expect.arrayContaining(["advising.student-assigned", "requests.slot-change-withdrawn"]),
      );
    });

    it("reruns without duplicating notices, requests or read state", async () => {
      const nadia = user("advisor").id;
      const [first] = await advisorNoticeInbox(nadia);
      await createNotificationService().markOwnRead(nadia, first!._id.toString());
      const snapshot = JSON.stringify(
        await Notification.find({ type: { $in: types } })
          .sort({ _id: 1 })
          .lean(),
      );
      const requests = JSON.stringify(await SlotChangeRequest.find().sort({ _id: 1 }).lean());

      await provisionDemoSystem(auth, "create", "DifferentUnusedPassword123!");

      expect(
        JSON.stringify(
          await Notification.find({ type: { $in: types } })
            .sort({ _id: 1 })
            .lean(),
        ),
      ).toBe(snapshot);
      expect(JSON.stringify(await SlotChangeRequest.find().sort({ _id: 1 }).lean())).toBe(requests);
    });

    it("removes demo notices and the example request without touching other users", async () => {
      const outsider = await AccountIdentity.create({
        name: "Untagged Advisor",
        email: "untagged.advisor@chronos.example",
        role: "advisor",
        active: true,
        advisorMembershipActive: true,
      });
      await notifications.publish({
        eventId: "unrelated-advisor-notice-event",
        recipientUserId: outsider._id.toString(),
        type: "advising.student-assigned",
        title: "Keep me",
        body: "An unrelated assignment notice.",
        occurredAt: new Date().toISOString(),
      });

      await provisionDemoSystem(auth, "delete");

      expect(await Notification.countDocuments({ type: { $in: types } })).toBe(1);
      expect((await Notification.findOne({ type: { $in: types } }))?.eventId).toBe(
        "unrelated-advisor-notice-event",
      );
      expect(
        await SlotChangeRequest.countDocuments({
          preferenceNote: demoAdvisorNoticeWithdrawnExample.preferenceNote,
        }),
      ).toBe(0);
      expect(await getTaggedDemoUsers(auth)).toHaveLength(0);
    });
  },
);
