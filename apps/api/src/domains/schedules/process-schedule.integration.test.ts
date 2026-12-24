import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { ExtraHoursRequest } from "../finance/model.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { SlotChangeRequest } from "../requests/model.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "./model.js";
import { scheduleStage } from "./visibility.js";
import { deriveScheduleStatus } from "./workflow.js";
import { recordScheduleActivity } from "./activity-recording.js";
import { processAdvisingSchedule } from "./process-advising-schedule.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Process valid advising schedule",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it81_test_${randomUUID().replaceAll("-", "")}`;
    const academicTermId = `term-${randomUUID()}`;
    const advisorId = `advisor-${randomUUID()}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        Course.init(),
        CourseOffering.init(),
        ExtraHoursRequest.init(),
        Notification.init(),
        SlotChangeRequest.init(),
        ScheduleWorkflow.init(),
        StandardScheduleTemplate.init(),
        StudentSchedule.init(),
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it81_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function createSchedule() {
      const studentId = new Types.ObjectId().toString();
      const schedule = await StudentSchedule.create({
        studentUserId: studentId,
        academicTermId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: [],
        assignments: [],
      });
      await ScheduleWorkflow.create({
        studentUserId: studentId,
        academicTermId,
        actions: [
          {
            action: "draft",
            occurredAt: new Date("2026-01-01T00:00:00Z"),
            actorUserId: advisorId,
            actorRole: "advisor",
            sourceId: schedule._id.toString(),
            revision: 1,
          },
          {
            action: "ready-for-student-review",
            occurredAt: new Date("2026-01-02T00:00:00Z"),
            actorUserId: advisorId,
            actorRole: "advisor",
            sourceId: schedule._id.toString(),
            revision: 1,
          },
        ],
      });

      const readSchedule = async (_actor: unknown, _studentId: string) => {
        const workflow = await ScheduleWorkflow.findOne({
          studentUserId: studentId,
          academicTermId,
        }).lean();
        const stage = scheduleStage(
          "advising",
          schedule._id.toString(),
          1,
          workflow?.actions ?? [],
        );
        return {
          student: {
            id: studentId,
            fullName: "Fictional Student",
            studentId: "64-81001",
            studentType: "advising-student" as const,
          },
          availability: "available" as const,
          schedule: {
            id: schedule._id.toString(),
            revision: 1,
            kind: "advising" as const,
            stage,
            workflow: deriveScheduleStatus("advising-student", workflow?.actions ?? []),
            groupNumber: null,
            term: {
              id: academicTermId,
              name: "Winter Term",
              academicYear: "2900/2901",
              season: "winter",
              timezone: "Africa/Cairo" as const,
            },
            sessions: [],
            daysOff: [],
            blockingIssues: [],
            updatedAt: new Date("2026-01-02T00:00:00Z").toISOString(),
          },
        };
      };

      const actor = {
        id: advisorId,
        name: "Fictional Advisor",
        email: "test-advisor@chronos.example",
        role: "advisor" as const,
      };
      const getStudent = async () => ({
        id: studentId,
        fullName: "Fictional Student",
        studentId: "64-81001",
        studentType: "advising-student" as const,
        currentAcademicTermId: academicTermId,
        major: "CS",
        currentSemester: 5,
      });
      return {
        studentId,
        scheduleId: schedule._id.toString(),
        actor,
        getStudent,
        readSchedule,
      };
    }

    async function createPendingSlotChange(scheduleId: string) {
      await SlotChangeRequest.create({
        requester: new Types.ObjectId(),
        academicTermId,
        scheduleId,
        scheduleRevision: 1,
        courseCode: "TEST81",
        componentType: "lecture",
        currentSlot: {
          id: "lecture-1",
          courseCode: "TEST81",
          courseName: "Processing Integration Course",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 0,
          startTime: "08:30",
          endTime: "10:00",
          room: "C1.101",
        },
        status: "Pending",
      });
    }

    async function createExtraHoursRequest(
      studentId: string,
      status: "pending" | "awaiting-payment-choice" | "deferred" | "paid",
    ) {
      await ExtraHoursRequest.create({
        studentUserId: studentId,
        academicTermId,
        status,
        courses: [],
        totalCost: 0,
        ...(status === "pending" ? {} : { approvedAt: new Date() }),
      });
    }

    it("finalizes a valid reviewed schedule and records a single processing action", async () => {
      const fixture = await createSchedule();
      const result = await processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
        getStudent: fixture.getStudent,
        readSchedule: fixture.readSchedule,
      });

      expect(result.schedule?.stage).toBe("processed");
      const workflow = await ScheduleWorkflow.findOne({
        studentUserId: fixture.studentId,
        academicTermId,
      }).lean();
      const processedActions = workflow?.actions.filter((action) => action.action === "processed");
      expect(processedActions).toHaveLength(1);
      expect(processedActions?.[0]).toMatchObject({
        actorUserId: advisorId,
        actorRole: "advisor",
        actorName: fixture.actor.name,
        actorEmail: fixture.actor.email,
        sourceId: fixture.scheduleId,
        revision: 1,
      });
      expect(
        await Notification.find({
          recipientUserId: fixture.studentId,
          type: "schedules.processed",
          eventId: `schedules:${fixture.scheduleId}:processed:1`,
        }).countDocuments(),
      ).toBe(1);
      await expect(
        processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
          getStudent: fixture.getStudent,
          readSchedule: fixture.readSchedule,
        }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("does not process a schedule with a Pending slot-change request", async () => {
      const fixture = await createSchedule();
      await createPendingSlotChange(fixture.scheduleId);

      await expect(
        processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
          getStudent: fixture.getStudent,
          readSchedule: fixture.readSchedule,
        }),
      ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("slot-change") });
      expect(
        (await ScheduleWorkflow.findOne({ studentUserId: fixture.studentId }).lean())?.actions,
      ).toHaveLength(2);
    });

    it("rolls back workflow history when the student notification cannot be published", async () => {
      const fixture = await createSchedule();
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(
        new Error("Test notification storage failure."),
      );
      await expect(
        processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
          getStudent: fixture.getStudent,
          readSchedule: fixture.readSchedule,
        }),
      ).rejects.toThrow("Test notification storage failure.");
      expect(
        (await ScheduleWorkflow.findOne({ studentUserId: fixture.studentId }).lean())?.actions,
      ).toHaveLength(2);
      expect(
        await Notification.countDocuments({
          recipientUserId: fixture.studentId,
          type: "schedules.processed",
        }),
      ).toBe(0);
      vi.restoreAllMocks();
    });

    it.each(["pending", "awaiting-payment-choice"] as const)(
      "does not process while extra-hours %s remains unresolved",
      async (status) => {
        const fixture = await createSchedule();
        await createExtraHoursRequest(fixture.studentId, status);

        await expect(
          processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
            getStudent: fixture.getStudent,
            readSchedule: fixture.readSchedule,
          }),
        ).rejects.toMatchObject({
          status: 409,
          message: expect.stringContaining(status === "pending" ? "approval" : "payment choice"),
        });
        expect(
          (await ScheduleWorkflow.findOne({ studentUserId: fixture.studentId }).lean())?.actions,
        ).toHaveLength(2);
      },
    );

    it.each(["deferred", "paid"] as const)(
      "allows processing after the extra-hours %s choice is resolved",
      async (status) => {
        const fixture = await createSchedule();
        await createExtraHoursRequest(fixture.studentId, status);
        const result = await processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
          getStudent: fixture.getStudent,
          readSchedule: fixture.readSchedule,
        });

        expect(result.schedule?.stage).toBe("processed");
      },
    );

    it("rolls back the processing event when the transaction fails", async () => {
      const fixture = await createSchedule();
      await expect(
        processAdvisingSchedule(fixture.actor, fixture.studentId, 1, {
          getStudent: fixture.getStudent,
          readSchedule: fixture.readSchedule,
          recordActivity: async (input, session) => {
            await recordScheduleActivity(input, session);
            throw new Error("Test processing failure.");
          },
        }),
      ).rejects.toThrow("Test processing failure.");

      expect(
        (await ScheduleWorkflow.findOne({ studentUserId: fixture.studentId }).lean())?.actions,
      ).toHaveLength(2);
    });
  },
);
