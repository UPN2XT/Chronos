import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth, type Auth } from "./auth.js";
import { provisionDemoSystem } from "./demo-system.js";
import { getTaggedDemoUsers } from "./demo-users.js";
import { StudentProfile } from "../domains/accounts/model.js";
import { assignAdvisorToAdvisingStudent } from "../domains/accounts/service.js";
import type { CurrentAccount } from "../domains/accounts/service.js";
import { extraCreditHoursService } from "../domains/finance/extra-credit-hours.js";
import { ExitExamRequest } from "../domains/graduation/model.js";
import { graduationPlanService } from "../domains/graduation/service.js";
import { Notification } from "../domains/notifications/model.js";
import { requestsService } from "../domains/requests/service.js";
import { slotChangeReviewService } from "../domains/requests/slot-change-review-service.js";
import { calendarService } from "../domains/schedules/calendar-service.js";

/**
 * Together: each step of a multi-role workflow must notify
 * exactly the expected role (student, assigned advisor or coordinators) and no one
 * else. Per-requirement suites cover each producer in isolation.
 */
describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "notifications across roles",
  { timeout: 60000 },
  () => {
    const databaseName = `chronos_demo_test_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;
    const accounts = new Map<string, CurrentAccount>();
    const account = (key: string) => {
      const found = accounts.get(key);
      if (!found) throw new Error(`Missing demo account ${key}`);
      return found;
    };

    /** Runs `action` and returns the notification types each recipient gained, by demo key. */
    async function gained(action: () => Promise<unknown>) {
      const before = new Set(
        (await Notification.find().select("_id").lean()).map((notice) => notice._id.toString()),
      );
      await action();
      const keyById = new Map([...accounts].map(([key, value]) => [value.id, key]));
      const added = (await Notification.find().sort({ createdAt: 1, _id: 1 }).lean()).filter(
        (notice) => !before.has(notice._id.toString()),
      );
      const byRecipient: Record<string, string[]> = {};
      for (const notice of added) {
        const key = keyById.get(notice.recipientUserId) ?? `unknown:${notice.recipientUserId}`;
        (byRecipient[key] ??= []).push(notice.type);
      }
      return byRecipient;
    }

    async function advisorKeyOf(studentKey: string) {
      const profile = await StudentProfile.findOne({ userId: account(studentKey).id }).lean();
      const key = [...accounts].find(([, value]) => value.id === profile?.assignedAdvisorId)?.[0];
      if (!key) throw new Error(`${studentKey} has no demo advisor`);
      return key;
    }

    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv("BETTER_AUTH_SECRET", "cross-role-notification-test-secret-at-least-32-chars");
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      auth = createAuth(mongoose.connection, async () => {});
      await Notification.init();
      await provisionDemoSystem(auth, "create", "CrossRoleTestOnly123!");
      for (const { fixture, user } of await getTaggedDemoUsers(auth))
        accounts.set(fixture.key, {
          id: user.id,
          name: user.name,
          email: user.email,
          role: fixture.role,
        });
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
      }
    });

    it("slot change: submission reaches the assigned advisor, the decision reaches the student", async () => {
      const studentKey = "advising-student-9";
      const student = account(studentKey);
      const advisorKey = await advisorKeyOf(studentKey);
      const weekly = await calendarService.getWeeklySchedule(student, student.id);
      const lab = weekly.schedule!.sessions.find((session) => session.component === "lab")!;
      let requestId = "";

      expect(
        await gained(async () => {
          requestId = (
            await requestsService.createSlotChangeRequest(student, {
              courseCode: lab.courseCode,
              componentType: "lab",
              currentSlotId: lab.id,
              preferenceNote: "Cross-role test.",
            })
          ).id;
        }),
      ).toEqual({ [advisorKey]: ["requests.slot-change-submitted"] });

      const details = await slotChangeReviewService.getDetails(account(advisorKey), requestId);
      const alternative = details.alternatives.find((item) => !item.blockingIssues.length);
      expect(alternative).toBeDefined();
      expect(
        await gained(() =>
          slotChangeReviewService.review(account(advisorKey), requestId, {
            decision: "Approved",
            replacementSlotId: alternative!.slotId,
            responseNote: "Moved to the open lab group.",
          }),
        ),
      ).toEqual({ [studentKey]: ["requests.slot-change-decided"] });
    });

    it("reassignment: the new advisor is told, and later requests go to them, not the old advisor", async () => {
      const studentKey = "advising-student-9";
      const oldAdvisorKey = await advisorKeyOf(studentKey);
      const newAdvisorKey = [...accounts].find(
        ([key, value]) => value.role === "advisor" && key !== oldAdvisorKey,
      )![0];
      const student = account(studentKey);

      expect(
        await gained(() => assignAdvisorToAdvisingStudent(student.id, account(newAdvisorKey).id)),
      ).toEqual({ [newAdvisorKey]: ["advising.student-assigned"] });

      const weekly = await calendarService.getWeeklySchedule(student, student.id);
      const tutorial = weekly.schedule!.sessions.find(
        (session) => session.component === "tutorial",
      )!;
      let requestId = "";
      expect(
        await gained(async () => {
          requestId = (
            await requestsService.createSlotChangeRequest(student, {
              courseCode: tutorial.courseCode,
              componentType: "tutorial",
              currentSlotId: tutorial.id,
            })
          ).id;
        }),
      ).toEqual({ [newAdvisorKey]: ["requests.slot-change-submitted"] });
      expect(
        await gained(() => requestsService.withdrawSlotChangeRequest(student, requestId)),
      ).toEqual({ [newAdvisorKey]: ["requests.slot-change-withdrawn"] });
    });

    it("extra hours: the request reaches the coordinator, the decision reaches the student", async () => {
      const studentKey = "advising-student-6";
      const advisorKey = await advisorKeyOf(studentKey);
      const advisor = account(advisorKey);
      const context = await extraCreditHoursService.getContext(advisor, account(studentKey).id);
      const room = (context.maximumTotalHours ?? 0) - context.currentCreditHours;
      const course = context.courses
        .filter((candidate) => candidate.creditHours <= room)
        .sort((left, right) => right.creditHours - left.creditHours)[0];
      expect(course).toBeDefined();
      let requestId = "";

      expect(
        await gained(async () => {
          requestId = (
            await extraCreditHoursService.createRequest(advisor, {
              studentId: account(studentKey).id,
              courseCodes: [course!.courseCode],
              requestedHours: course!.creditHours,
            })
          ).id;
        }),
      ).toEqual({ coordinator: ["finance.extra-hours-requested"] });

      expect(
        await gained(() =>
          extraCreditHoursService.decideRequest(account("coordinator"), requestId, {
            decision: "approved",
            responseNote: "Approved for the final year.",
          }),
        ),
      ).toEqual({ [studentKey]: ["finance.extra-hours-decided"] });
    });

    it("exit exam: the coordinator's decision on the seeded request reaches only the student", async () => {
      const studentKey = "advising-student-8";
      const request = await ExitExamRequest.findOne({
        studentUserId: account(studentKey).id,
        status: "pending",
      }).lean();
      expect(request).not.toBeNull();
      expect(
        await gained(() =>
          graduationPlanService.decideExitExam(
            account("coordinator").id,
            account(studentKey).id,
            request!._id.toString(),
            { decision: "approved", responseNote: "Approved." },
          ),
        ),
      ).toEqual({ [studentKey]: ["graduation.exit-exam-decided"] });
    });

    it("rerunning demo initialization adds no notifications", async () => {
      expect(
        await gained(() => provisionDemoSystem(auth, "create", "CrossRoleTestOnly123!")),
      ).toEqual({});
    });
  },
);
