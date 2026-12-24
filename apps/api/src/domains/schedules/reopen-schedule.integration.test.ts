import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { ScheduleWorkflow } from "./model.js";
import { deriveScheduleStatus } from "./workflow.js";
import { scheduleStage } from "./visibility.js";
import { reopenAdvisingSchedule } from "./reopen-advising-schedule.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Reopen processed advising schedule transaction",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it82_test_${randomUUID().replaceAll("-", "")}`;
    const academicTermId = `term-${randomUUID()}`;
    const studentId = "507f1f77bcf86cd799439082";
    const scheduleId = "schedule-test";
    const actor = {
      id: "coordinator-test",
      name: "Fictional Coordinator",
      email: "test-coordinator@chronos.example",
      role: "coordinator" as const,
    };

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([Notification.init(), ScheduleWorkflow.init()]);
    });

    beforeEach(async () => {
      await Promise.all([Notification.deleteMany({}), ScheduleWorkflow.deleteMany({})]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it82_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.restoreAllMocks();
      }
    });

    async function createProcessedWorkflow() {
      await ScheduleWorkflow.create({
        studentUserId: studentId,
        academicTermId,
        actions: [
          {
            action: "draft",
            occurredAt: new Date("2026-01-01T00:00:00Z"),
            actorUserId: actor.id,
            actorRole: "coordinator",
            sourceId: scheduleId,
            revision: 1,
          },
          {
            action: "ready-for-student-review",
            occurredAt: new Date("2026-01-02T00:00:00Z"),
            actorUserId: actor.id,
            actorRole: "coordinator",
            sourceId: scheduleId,
            revision: 1,
          },
          {
            action: "processed",
            occurredAt: new Date("2026-01-03T00:00:00Z"),
            actorUserId: actor.id,
            actorRole: "coordinator",
            sourceId: scheduleId,
            revision: 1,
          },
        ],
      });
    }

    const getStudent = async () => ({
      id: studentId,
      fullName: "Fictional Student",
      studentId: "64-82001",
      studentType: "advising-student" as const,
      major: "CS",
      currentSemester: 5,
      currentAcademicTermId: academicTermId,
    });

    const readSchedule = async () => {
      const workflow = await ScheduleWorkflow.findOne({
        studentUserId: studentId,
        academicTermId,
      }).lean();
      const actions = workflow?.actions ?? [];
      const stage = scheduleStage("advising", scheduleId, 1, actions);
      return {
        student: {
          id: studentId,
          fullName: "Fictional Student",
          studentId: "64-82001",
          studentType: "advising-student" as const,
        },
        availability: "available" as const,
        schedule: {
          id: scheduleId,
          revision: 1,
          kind: "advising" as const,
          stage,
          workflow: deriveScheduleStatus("advising-student", actions),
          groupNumber: null,
          term: {
            id: academicTermId,
            name: "Winter Term",
            academicYear: "2900/2901",
            season: "winter" as const,
            timezone: "Africa/Cairo" as const,
          },
          sessions: [],
          daysOff: [],
          blockingIssues: [],
          updatedAt: new Date("2026-01-03T00:00:00Z").toISOString(),
        },
      };
    };

    it("records the reopening reason and student notification with the draft transition", async () => {
      await createProcessedWorkflow();
      const result = await reopenAdvisingSchedule(
        actor,
        studentId,
        1,
        "Correct the course placement",
        { getStudent, readSchedule },
      );

      expect(result.schedule?.stage).toBe("draft");
      const workflow = await ScheduleWorkflow.findOne({ studentUserId: studentId }).lean();
      expect(workflow?.actions.at(-1)).toMatchObject({
        action: "reopened",
        actorUserId: actor.id,
        actorRole: "coordinator",
        actorName: actor.name,
        actorEmail: actor.email,
        sourceId: scheduleId,
        revision: 1,
        reason: "Correct the course placement",
      });
      expect(
        await Notification.find({
          recipientUserId: studentId,
          type: "schedules.reopened",
          eventId: `schedules:${scheduleId}:reopened:1`,
        }).countDocuments(),
      ).toBe(1);
    });

    it("rolls back the draft transition if its notification cannot be published", async () => {
      await createProcessedWorkflow();
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(
        new Error("Test reopening notification failure."),
      );

      await expect(
        reopenAdvisingSchedule(actor, studentId, 1, "Correct the course placement", {
          getStudent,
          readSchedule,
        }),
      ).rejects.toThrow("Test reopening notification failure.");

      const workflow = await ScheduleWorkflow.findOne({ studentUserId: studentId }).lean();
      expect(workflow?.actions.map((action) => action.action)).toEqual([
        "draft",
        "ready-for-student-review",
        "processed",
      ]);
      expect(
        await Notification.countDocuments({
          recipientUserId: studentId,
          type: "schedules.reopened",
        }),
      ).toBe(0);
      vi.restoreAllMocks();
    });
  },
);
