import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { createAuth, type Auth } from "../../infrastructure/auth.js";
import { provisionDemoSystem } from "../../infrastructure/demo-system.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { StudentProfile } from "../accounts/model.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "../advising/model.js";
import { ExtraHoursRequest } from "../finance/model.js";
import { ExitExamRequest, GraduationPlan } from "../graduation/model.js";
import { studentNoticeDemoCoordinatorNoticeCount } from "./demo-student-notifications.js";
import {
  coordinatorNoticeDemoEventIds,
  coordinatorNoticeNotificationTypes,
} from "./demo-coordinator-notifications.js";
import { Notification } from "./model.js";
import { notifications } from "./service.js";

// Demo acceptance: `pnpm demo:init` seeds one example per event type for
// the demo Coordinator, and every trigger can be performed live with demo accounts.
describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Demo coordinator notifications",
  { timeout: 60_000 },
  () => {
    const databaseName = `chronos_demo_test_${randomUUID().replaceAll("-", "")}`;
    let realAuth: Auth;
    let server: Server;
    let base = "";
    let users = new Map<string, { id: string } & Record<string, unknown>>();

    async function call(key: string, path: string, init: RequestInit = {}) {
      const response = await fetch(`${base}/api${path}`, {
        ...init,
        headers: { "content-type": "application/json", "x-demo-user": key, ...init.headers },
      });
      return { status: response.status, body: await response.json() };
    }
    const id = (key: string) => users.get(key)!.id;
    const coordinatorNoticeInbox = (recipientUserId: string) =>
      Notification.find({ recipientUserId, type: { $in: coordinatorNoticeNotificationTypes } })
        .sort({ createdAt: 1 })
        .lean();
    // Examples plus the live notice from the pending extra-hours fixture.
    const seededTotal =
      Object.keys(coordinatorNoticeDemoEventIds).length + studentNoticeDemoCoordinatorNoticeCount;
    const coordinatorNoticeTotal = () =>
      Notification.countDocuments({ type: { $in: coordinatorNoticeNotificationTypes } });

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "coordinator-notice-demo-integration-secret-at-least-32-characters",
      );
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      realAuth = createAuth(mongoose.connection, async () => {});
      await Notification.init();
      await provisionDemoSystem(realAuth, "create", "CoordinatorNoticeDemo123!");
      users = new Map(
        (await getTaggedDemoUsers(realAuth)).map(({ fixture, user }) => [
          fixture.key,
          user as unknown as { id: string } & Record<string, unknown>,
        ]),
      );
      // Route-level permissions run as the selected demo account.
      const stubAuth = {
        api: {
          getSession: async ({ headers }: { headers: Headers }) => {
            const user = users.get(headers.get("x-demo-user") ?? "");
            return user ? { user, session: { id: "coordinator-notice-demo" } } : null;
          },
        },
      } as unknown as Auth;
      server = createApp(stubAuth).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    }, 120_000);

    afterAll(async () => {
      try {
        if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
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
      }
    });

    it("seeds one example per event type for the demo Coordinator, describing real pending records", async () => {
      const coordinatorId = id("coordinator");
      const inbox = await coordinatorNoticeInbox(coordinatorId);
      expect(
        inbox
          .map((item) => item.eventId)
          .filter((eventId) => eventId.startsWith("chronos-demo-coordinator-notice-"))
          .sort(),
      ).toEqual(Object.values(coordinatorNoticeDemoEventIds).sort());
      // The pending extra-hours fixture goes through the live service, so it adds one live notice.
      expect(
        inbox.filter(
          (item) =>
            item.type === "finance.extra-hours-requested" &&
            !item.eventId.startsWith("chronos-demo-"),
        ),
      ).toHaveLength(studentNoticeDemoCoordinatorNoticeCount);
      expect(await coordinatorNoticeTotal()).toBe(seededTotal);
      const byType = new Map(inbox.map((item) => [item.type, item]));

      const plan = await GraduationPlan.findById(
        byType.get("graduation.plan-submitted")!.source!.entityId,
      ).lean();
      expect(plan).toMatchObject({ studentUserId: id("advising-student-6"), status: "submitted" });
      const acceptedPlan = await GraduationPlan.findOne({
        studentUserId: id("advising-student-2"),
        seedTag: { $ne: null },
      }).lean();
      expect(acceptedPlan).toMatchObject({
        status: "accepted",
        decidedBy: coordinatorId,
      });
      expect(
        await Notification.countDocuments({
          recipientUserId: id("advising-student-2"),
          eventId: `graduation:plan:${acceptedPlan!._id}:accepted`,
        }),
      ).toBe(1);
      expect(byType.get("graduation.plan-submitted")!.actionUrl).toBe(
        `/graduation-plan?student=${id("advising-student-6")}`,
      );
      expect(byType.get("graduation.plan-submitted")!.body).toContain("Ahmed Tarek (64-10007)");

      const exitExam = await ExitExamRequest.findById(
        byType.get("graduation.exit-exam-requested")!.source!.entityId,
      ).lean();
      expect(exitExam).toMatchObject({
        studentUserId: id("advising-student-8"),
        courseCode: "CSEN 603",
        status: "pending",
      });

      const removal = await MandatoryCourseRemovalRequest.findById(
        byType.get("advising.mandatory-removal-requested")!.source!.entityId,
      ).lean();
      expect(removal).toMatchObject({ studentUserId: id("advising-student"), status: "pending" });
      expect(byType.get("advising.mandatory-removal-requested")!.actionUrl).toBe(
        `/mandatory-course-removal-requests?request=${removal!._id}`,
      );

      const extraHours = await ExtraHoursRequest.findById(
        byType.get("finance.extra-hours-requested")!.source!.entityId,
      ).lean();
      expect(extraHours).toMatchObject({
        studentUserId: id("advising-student-8"),
        status: "pending",
      });
      expect(byType.get("finance.extra-hours-requested")!.actionUrl).toBe("/extra-hours");

      // The seeded plan is a complete plan the Coordinator can decide.
      const context = await call(
        "coordinator",
        `/graduation/students/${id("advising-student-6")}/plan-context`,
      );
      expect(context.status).toBe(200);
      expect(context.body.existingPlan.status).toBe("submitted");
    });

    it("reruns without duplicating examples, demo records or read state", async () => {
      const coordinatorId = id("coordinator");
      const first = (await coordinatorNoticeInbox(coordinatorId))[0]!;
      await Notification.updateOne({ _id: first._id }, { $set: { readAt: new Date() } });
      const before = {
        plans: await GraduationPlan.countDocuments(),
        exitExams: await ExitExamRequest.countDocuments(),
        extraHours: await ExtraHoursRequest.countDocuments(),
        records: await AcademicCourseRecord.countDocuments(),
      };

      await provisionDemoSystem(realAuth, "create", "CoordinatorNoticeDemo123!");

      expect(await coordinatorNoticeTotal()).toBe(seededTotal);
      expect((await Notification.findById(first._id).lean())!.readAt).not.toBeNull();
      expect({
        plans: await GraduationPlan.countDocuments(),
        exitExams: await ExitExamRequest.countDocuments(),
        extraHours: await ExtraHoursRequest.countDocuments(),
        records: await AcademicCourseRecord.countDocuments(),
      }).toEqual(before);
    });

    it("lets demo advisors perform every trigger live, notifying only the Coordinator", async () => {
      const coordinatorId = id("coordinator");
      const expectOnlyCoordinatorGained = async (type: string, total: number) => {
        expect(await coordinatorNoticeTotal()).toBe(total);
        const latest = (await coordinatorNoticeInbox(coordinatorId)).filter(
          (item) => item.type === type,
        );
        expect(latest.some((item) => !item.eventId.startsWith("chronos-demo-"))).toBe(true);
      };

      // The main demo Advisor submits Salma's seeded complete draft.
      const salma = id("advising-student-11");
      const draft = await GraduationPlan.findOne({ studentUserId: salma }).lean();
      expect(draft).toMatchObject({ status: "draft", advisorUserId: id("advisor") });
      const submitted = await call("advisor", `/graduation/plans/${draft!._id}/submit`, {
        method: "POST",
      });
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
      await expectOnlyCoordinatorGained("graduation.plan-submitted", seededTotal + 1);
      // A second submission is rejected and publishes nothing.
      expect(
        (await call("advisor", `/graduation/plans/${draft!._id}/submit`, { method: "POST" }))
          .status,
      ).toBe(400);
      expect(await coordinatorNoticeTotal()).toBe(seededTotal + 1);

      // Dina's Advisor removes Spring from the plan window and requests an exit exam.
      const dina = id("advising-student-10");
      const dinaProfile = await StudentProfile.findOne({ userId: dina }).lean();
      const dinaAdvisorKey = [...users].find(
        ([, user]) => user.id === dinaProfile!.assignedAdvisorId,
      )![0];
      const exitExam = await call(
        dinaAdvisorKey,
        `/graduation/students/${dina}/exit-exam-requests`,
        {
          method: "POST",
          body: JSON.stringify({
            courseCode: "CSEN 603",
            reason: "CSEN 603 is offered only in Spring and no Spring term remains in the plan.",
            planTerms: [
              { season: "winter", academicYear: "2026/2027" },
              { season: "summer", academicYear: "2026/2027" },
            ],
          }),
        },
      );
      expect(exitExam.status, JSON.stringify(exitExam.body)).toBe(201);
      await expectOnlyCoordinatorGained("graduation.exit-exam-requested", seededTotal + 2);

      // The same Advisor requests removal of Dina's mandatory CSEN 603.
      const removal = await call(
        dinaAdvisorKey,
        `/advising/students/${dina}/mandatory-course-removal-requests`,
        {
          method: "POST",
          body: JSON.stringify({ courseCode: "CSEN 603", reason: "first-makeup" }),
        },
      );
      expect(removal.status, JSON.stringify(removal.body)).toBe(201);
      await expectOnlyCoordinatorGained("advising.mandatory-removal-requested", seededTotal + 3);

      // The main demo Advisor requests extra hours for Ahmed Tarek (good standing).
      const ahmed = id("advising-student-6");
      const context = await call("advisor", `/finance/extra-hours/context?studentId=${ahmed}`);
      expect(context.status).toBe(200);
      expect(context.body.blockedReason).toBeNull();
      const room = context.body.maximumTotalHours - context.body.currentCreditHours;
      const course = context.body.courses.find(
        (option: { creditHours: number }) => option.creditHours <= room,
      );
      const extraHours = await call("advisor", "/finance/extra-hours", {
        method: "POST",
        body: JSON.stringify({
          studentId: ahmed,
          courseCodes: [course.courseCode],
          requestedHours: course.creditHours,
        }),
      });
      expect(extraHours.status, JSON.stringify(extraHours.body)).toBe(201);
      await expectOnlyCoordinatorGained("finance.extra-hours-requested", seededTotal + 4);

      // The Coordinator's inbox endpoint shows the live notices, newest first.
      const page = await call("coordinator", "/notifications?filter=unread&limit=50");
      expect(page.status).toBe(200);
      expect(page.body.items.slice(0, 4).map((item: { type: string }) => item.type)).toEqual([
        "finance.extra-hours-requested",
        "advising.mandatory-removal-requested",
        "graduation.exit-exam-requested",
        "graduation.plan-submitted",
      ]);
      for (const [key, user] of users)
        if (key !== "coordinator")
          expect(
            await Notification.countDocuments({
              recipientUserId: user.id,
              type: { $in: coordinatorNoticeNotificationTypes },
            }),
          ).toBe(0);
    });

    it("cleans up exactly the demo records and inbox items", async () => {
      const stranger = new mongoose.Types.ObjectId().toString();
      await notifications.publish({
        eventId: "unrelated-coordinator-notice-event",
        recipientUserId: stranger,
        type: "graduation.plan-submitted",
        title: "Unrelated",
        body: "Keep this notification.",
        occurredAt: new Date().toISOString(),
      });

      await provisionDemoSystem(realAuth, "delete");

      expect(
        await Notification.find({ type: { $in: coordinatorNoticeNotificationTypes } }).lean(),
      ).toEqual([
        expect.objectContaining({
          eventId: "unrelated-coordinator-notice-event",
          recipientUserId: stranger,
        }),
      ]);
      expect(await GraduationPlan.countDocuments({ seedTag: { $ne: null } })).toBe(0);
      expect(
        await Notification.countDocuments({
          eventId: { $regex: /^graduation:plan:.+:accepted$/ },
          recipientUserId: id("advising-student-2"),
        }),
      ).toBe(0);
      expect(await ExitExamRequest.countDocuments({ seedTag: { $ne: null } })).toBe(0);
      expect(await ExtraHoursRequest.countDocuments({ seedTag: { $ne: null } })).toBe(0);
      expect(await AcademicCourseRecord.countDocuments({ seedTag: { $ne: null } })).toBe(0);
    });
  },
);
