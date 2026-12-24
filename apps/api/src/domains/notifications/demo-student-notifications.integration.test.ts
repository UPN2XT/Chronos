import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// `pnpm demo:init` enables the second normal student used by the live swap fixture.
vi.hoisted(() => {
  process.env.CHRONOS_DEMO_SWAP_FIXTURES = "true";
});

import { createAuth, type Auth } from "../../infrastructure/auth.js";
import { demoSeedTag, demoUsers } from "../../infrastructure/demo-fixtures.js";
import { provisionDemoSystem } from "../../infrastructure/demo-system.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { StudentProfile } from "../accounts/model.js";
import { ExtraHoursRequest, WalletAccount } from "../finance/model.js";
import { ExitExamRequest, GraduationPlan } from "../graduation/model.js";
import { SlotChangeRequest, SwapRequest } from "../requests/model.js";
import {
  studentNoticeDemoExampleCount,
  studentNoticeDemoExamplePrefix,
  studentNoticeDemoExampleRecipients,
} from "./demo-student-notifications.js";
import { Notification } from "./model.js";
import { studentNoticeNotificationTypes } from "./student-notifications.js";
import { createNotificationService, notifications } from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Demo initialization and cleanup",
  { timeout: 60000 },
  () => {
    const databaseName = `chronos_demo_test_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;
    let ids: Map<string, string>;
    const id = (key: string) => ids.get(key)!;
    const studentNotices = (filter: Record<string, unknown> = {}) =>
      Notification.find({ type: { $in: [...studentNoticeNotificationTypes] }, ...filter }).lean();

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "student-notice-demo-integration-test-secret-at-least-32-chars",
      );
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      auth = createAuth(mongoose.connection, async () => {});
      await Notification.init();
      await provisionDemoSystem(auth, "create", "StudentNoticeDemo123!");
      await provisionDemoSystem(auth, "create", "StudentNoticeDemo123!");
      ids = new Map(
        (await getTaggedDemoUsers(auth)).map(({ fixture, user }) => [fixture.key, user.id]),
      );
    }, 120_000);
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_demo_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        delete process.env.CHRONOS_DEMO_SWAP_FIXTURES;
      }
    });

    it("seeds one example per implemented event type in type-appropriate inboxes", async () => {
      expect(demoUsers.some((fixture) => fixture.key === "normal-student-2")).toBe(true);
      const examples = await Notification.find({
        eventId: { $regex: `^${studentNoticeDemoExamplePrefix}` },
      }).lean();
      expect(examples).toHaveLength(studentNoticeDemoExampleCount());
      expect(new Set(examples.map((event) => event.type))).toEqual(
        new Set([
          "requests.swap-opened",
          "requests.swap-completed",
          "requests.slot-change-decided",
          "finance.extra-hours-decided",
          "finance.payment-failed",
          "finance.payment-succeeded",
          "finance.deferred-charge-created",
          "graduation.plan-accepted",
          "graduation.exit-exam-decided",
        ]),
      );
      for (const event of examples) {
        const swap = event.type.startsWith("requests.swap-");
        expect(event.recipientUserId).toBe(
          id(
            swap
              ? studentNoticeDemoExampleRecipients.normal
              : studentNoticeDemoExampleRecipients.advising,
          ),
        );
        expect(event.body).not.toMatch(/demo|example notification/i);
        expect(event.actionUrl).toMatch(/^\/(requests|schedule|wallet|my-graduation-plan)$/);
      }
    });

    it("provisions each live trigger exactly once across reruns", async () => {
      const omarProfile = await StudentProfile.findOne({ userId: id("normal-student") }).lean();
      const swaps = await SwapRequest.find({ requester: omarProfile!._id }).lean();
      expect(swaps).toHaveLength(1);
      expect(swaps[0]).toMatchObject({ status: "Open", currentGroup: "1", desiredGroups: ["2"] });
      // The open request was created through the live service, so the requester got a real notification.
      const opened = await studentNotices({ recipientUserId: id("normal-student") });
      expect(opened).toHaveLength(1);
      expect(opened[0]!.eventId).toBe(`requests:swap:${swaps[0]!._id.toString()}:opened`);

      expect(
        await SlotChangeRequest.countDocuments({
          requester: (await StudentProfile.findOne({ userId: id("advising-student-11") }))!._id,
          status: "Pending",
        }),
      ).toBe(2);
      const pendingExtraHours = await ExtraHoursRequest.find({
        studentUserId: id("advising-student-9"),
        demoKey: "student-notice-pending-decision",
      }).lean();
      expect(pendingExtraHours).toHaveLength(1);
      expect(pendingExtraHours[0]).toMatchObject({ status: "pending", seedTag: demoSeedTag });

      const payable = await ExtraHoursRequest.findOne({
        studentUserId: id("advising-student"),
        status: "awaiting-payment-choice",
      }).lean();
      const wallet = await WalletAccount.findOne({ userId: id("advising-student") }).lean();
      expect(wallet!.balance).toBeGreaterThanOrEqual(payable!.totalCost);

      const plans = await GraduationPlan.find({ studentUserId: id("advising-student-9") }).lean();
      expect(plans).toHaveLength(1);
      expect(plans[0]).toMatchObject({ status: "submitted", seedTag: demoSeedTag });
      expect(plans[0]!.terms.every((term) => term.courseCodes.length > 0)).toBe(true);

      // Seeded by the demo and reused for the live exit-exam decision.
      const exitExams = await ExitExamRequest.find({ studentUserId: id("advising-student-8") });
      expect(exitExams).toHaveLength(1);
      expect(exitExams[0]).toMatchObject({
        status: "pending",
        courseCode: "CSEN 603",
        seedTag: demoSeedTag,
      });
    });

    it("keeps normal and advising events apart and preserves read state on rerun", async () => {
      const advisingIds = new Set(
        demoUsers.filter((f) => f.role === "advising-student").map((f) => id(f.key)),
      );
      const normalIds = new Set(
        demoUsers.filter((f) => f.role === "normal-student").map((f) => id(f.key)),
      );
      for (const event of await studentNotices()) {
        if (event.type.startsWith("requests.swap-"))
          expect(normalIds.has(event.recipientUserId)).toBe(true);
        else expect(advisingIds.has(event.recipientUserId)).toBe(true);
      }
      const recipient = id(studentNoticeDemoExampleRecipients.advising);
      const example = (await Notification.findOne({
        recipientUserId: recipient,
        eventId: { $regex: `^${studentNoticeDemoExamplePrefix}` },
      }))!;
      await createNotificationService().markOwnRead(recipient, example.id);
      const readAt = (await Notification.findById(example.id).lean())!.readAt;
      const before = await Notification.countDocuments();

      await provisionDemoSystem(auth, "create", "StudentNoticeDemo123!");

      expect(await Notification.countDocuments()).toBe(before);
      expect((await Notification.findById(example.id).lean())!.readAt).toEqual(readAt);
    });

    it("removes exactly the demo records and keeps unrelated users' notifications", async () => {
      const outsider = new mongoose.Types.ObjectId().toString();
      await notifications.publish({
        eventId: "finance:extra-hours:outsider:decided",
        recipientUserId: outsider,
        type: "finance.extra-hours-decided",
        title: "Unrelated decision",
        body: "Keep this notification.",
        occurredAt: new Date().toISOString(),
      });

      await provisionDemoSystem(auth, "delete");
      await provisionDemoSystem(auth, "delete");

      expect(await studentNotices()).toEqual([
        expect.objectContaining({
          recipientUserId: outsider,
          eventId: "finance:extra-hours:outsider:decided",
        }),
      ]);
      expect(
        await Notification.countDocuments({
          eventId: { $regex: `^${studentNoticeDemoExamplePrefix}` },
        }),
      ).toBe(0);
      expect(await SwapRequest.countDocuments()).toBe(0);
      expect(await GraduationPlan.countDocuments()).toBe(0);
      expect(await ExitExamRequest.countDocuments()).toBe(0);
      expect(await ExtraHoursRequest.countDocuments()).toBe(0);
      expect(await StudentProfile.countDocuments()).toBe(0);
    });
  },
);
