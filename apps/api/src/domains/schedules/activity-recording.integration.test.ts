import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ScheduleWorkflow } from "./model.js";
import { recordScheduleActivity } from "./activity-recording.js";
describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "schedule activity transactions",
  { timeout: 30000 },
  () => {
    const db = `chronos_activity_${randomUUID().replaceAll("-", "")}`;
    beforeAll(async () => {
      const uri = new URL(process.env.MONGODB_TEST_URI!);
      uri.pathname = `/${db}`;
      await mongoose.connect(uri.toString());
      await ScheduleWorkflow.init();
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (mongoose.connection.name !== db || !/^chronos_activity_[a-f\d]{32}$/.test(db))
            throw new Error("Unsafe database");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });
    it("rolls back aborted recording and stores an identical retried action once", async () => {
      const input = {
        studentUserId: "student",
        academicTermId: "term",
        action: "reopened" as const,
        occurredAt: new Date("2026-10-28T00:00:00Z"),
        actorUserId: "actor",
        actorRole: "coordinator" as const,
        actorName: "Sara",
        actorEmail: "sara@chronos.example",
        sourceId: "schedule",
        revision: 2,
        reason: "Correction",
      };
      const session = await mongoose.startSession();
      try {
        await expect(
          session.withTransaction(async () => {
            await recordScheduleActivity(input, session);
            throw new Error("abort");
          }),
        ).rejects.toThrow("abort");
        expect(await ScheduleWorkflow.countDocuments()).toBe(0);
        await session.withTransaction(async () => {
          await recordScheduleActivity(input, session);
          await recordScheduleActivity(input, session);
        });
        const workflow = await ScheduleWorkflow.findOne({ studentUserId: "student" }).lean();
        expect(workflow?.actions).toHaveLength(1);
        expect(workflow?.actions[0]).toMatchObject({
          actorName: "Sara",
          reason: "Correction",
          revision: 2,
        });
      } finally {
        await session.endSession();
      }
    });
  },
);
