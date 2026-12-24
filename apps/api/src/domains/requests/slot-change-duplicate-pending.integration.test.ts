import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";
import { ScheduleWorkflow, StudentSchedule } from "../schedules/model.js";
import type { WeeklySchedule } from "../schedules/calendar-contract.js";
import { SlotChangeRequest } from "./model.js";
import { createRequestsService } from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "slot-change Pending duplicate protection",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_slot_duplicate_test_${randomUUID().replaceAll("-", "")}`;
    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        SlotChangeRequest.init(),
        StudentSchedule.init(),
        ScheduleWorkflow.init(),
      ]);
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_slot_duplicate_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          ) {
            throw new Error("Refusing to remove a non-test database.");
          }
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function fixture(termId = new Types.ObjectId().toString()) {
      const profileId = new Types.ObjectId();
      const caller: CurrentAccount = {
        id: new Types.ObjectId().toString(),
        name: "Fictional Student",
        email: "slot-test@student.chronos.example",
        role: "advising-student",
      };
      const slots = (["lecture", "tutorial", "lab"] as const).map((component, index) => ({
        id: `CSEN 501:${component}-1`,
        courseCode: "CSEN 501",
        courseName: "Database Systems",
        component,
        groupNumber: "1",
        sessionNumber: 1,
        day: index,
        startTime: "08:30",
        endTime: "10:00",
        room: "Fictional room",
        instructor: "Fictional instructor",
      }));
      const now = new Date("2026-11-13T12:00:00.000Z");
      const scheduleId = new Types.ObjectId().toString();
      await StudentSchedule.create({
        _id: scheduleId,
        studentUserId: caller.id,
        academicTermId: termId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: ["CSEN 501"],
        assignments: [],
        validation: {
          revision: 1,
          checkedAt: now,
          checkedBy: "coordinator-fixture",
          blockingIssues: [],
        },
      });
      await ScheduleWorkflow.create({
        studentUserId: caller.id,
        academicTermId: termId,
        actions: [
          {
            action: "ready-for-student-review",
            occurredAt: now,
            actorUserId: "coordinator-fixture",
            actorRole: "coordinator",
            sourceId: scheduleId,
            revision: 1,
          },
        ],
      });
      const weekly: WeeklySchedule = {
        student: {
          id: caller.id,
          fullName: caller.name,
          studentId: "64-93099",
          studentType: "advising-student",
        },
        availability: "available",
        schedule: {
          id: scheduleId,
          revision: 1,
          kind: "advising",
          stage: "review-ready",
          workflow: {
            status: "ready-for-student-review",
            blockingStep: null,
            updatedAt: now.toISOString(),
          },
          groupNumber: null,
          term: {
            id: termId,
            name: "Fictional Winter",
            academicYear: "2026/2027",
            season: "winter",
            timezone: "Africa/Cairo",
          },
          sessions: slots,
          daysOff: [],
          blockingIssues: [],
          updatedAt: now.toISOString(),
        },
      };
      const student: ScheduleStudent = {
        id: caller.id,
        fullName: caller.name,
        studentId: "64-93099",
        studentType: "advising-student",
        currentAcademicTermId: termId,
        major: "CS",
        currentSemester: 5,
      };
      const service = createRequestsService({
        getStudent: async () => student,
        getStudentProfile: async () => ({ _id: profileId }) as never,
        getWeeklySchedule: async () => weekly,
        getTerm: async () => ({ advisingDeadline: new Date("2027-01-31T00:00:00.000Z") }) as never,
        now: () => now,
      });
      const input = {
        courseCode: slots[0]!.courseCode,
        componentType: slots[0]!.component,
        currentSlotId: slots[0]!.id,
      };
      return { service, caller, profileId, weekly, slots, input };
    }

    it("rejects the same Pending slot even when the note and schedule revision change", async () => {
      const f = await fixture();
      const scheduleBefore = structuredClone(f.weekly.schedule);
      await f.service.createSlotChangeRequest(f.caller, f.input);
      expect(f.weekly.schedule).toEqual(scheduleBefore);
      f.weekly.schedule!.revision += 1;
      const schedule = await StudentSchedule.findById(f.weekly.schedule!.id);
      const workflow = await ScheduleWorkflow.findOne({
        studentUserId: f.caller.id,
        academicTermId: f.weekly.schedule!.term.id,
      });
      if (!schedule || !workflow) throw new Error("Could not load the slot-change test schedule.");
      if (!schedule.validation) throw new Error("Test schedule validation evidence is missing.");
      schedule.revision = f.weekly.schedule!.revision;
      schedule.validation.revision = f.weekly.schedule!.revision;
      await schedule.save();
      const release = workflow.actions.find(
        (action) => action.action === "ready-for-student-review",
      );
      if (!release) throw new Error("Could not load the test schedule's review-ready action.");
      release.revision = f.weekly.schedule!.revision;
      await workflow.save();
      await expect(
        f.service.createSlotChangeRequest(f.caller, {
          ...f.input,
          preferenceNote: "A different preference must not bypass the rule.",
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("pending change request for this slot"),
      });
      expect(await SlotChangeRequest.countDocuments({ requester: f.profileId })).toBe(1);
    });

    it("creates exactly one Pending request under simultaneous submissions", async () => {
      const f = await fixture();
      const results = await Promise.allSettled([
        f.service.createSlotChangeRequest(f.caller, f.input),
        f.service.createSlotChangeRequest(f.caller, f.input),
        f.service.createSlotChangeRequest(f.caller, f.input),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      for (const result of results) {
        if (result.status === "rejected") expect(result.reason).toMatchObject({ status: 409 });
      }
      expect(
        await SlotChangeRequest.countDocuments({ requester: f.profileId, status: "Pending" }),
      ).toBe(1);
    });

    it("allows independent requests for different assigned components", async () => {
      const f = await fixture();
      for (const slot of f.slots) {
        await f.service.createSlotChangeRequest(f.caller, {
          courseCode: slot.courseCode,
          componentType: slot.component,
          currentSlotId: slot.id,
        });
      }
      expect(
        await SlotChangeRequest.countDocuments({ requester: f.profileId, status: "Pending" }),
      ).toBe(3);
    });

    it("allows different students to request the same slot", async () => {
      const first = await fixture();
      const second = await fixture(first.weekly.schedule!.term.id);
      await first.service.createSlotChangeRequest(first.caller, first.input);
      await second.service.createSlotChangeRequest(second.caller, second.input);
      expect(
        await SlotChangeRequest.countDocuments({
          "currentSlot.id": first.input.currentSlotId,
          requester: { $in: [first.profileId, second.profileId] },
        }),
      ).toBe(2);
    });

    it.each(["Approved", "Rejected", "Withdrawn"] as const)(
      "allows a new request after the existing request is %s",
      async (status) => {
        const f = await fixture();
        const previous = await f.service.createSlotChangeRequest(f.caller, f.input);
        await SlotChangeRequest.updateOne(
          { _id: previous.id },
          {
            $set: {
              status,
              ...(status === "Approved"
                ? { replacementSlot: { ...f.slots[0], id: "CSEN 501:lecture-2" } }
                : {}),
            },
          },
        );
        const next = await f.service.createSlotChangeRequest(f.caller, f.input);
        expect(next.id).not.toBe(previous.id);
        expect(
          await SlotChangeRequest.countDocuments({ requester: f.profileId, status: "Pending" }),
        ).toBe(1);
      },
    );

    it("blocks further duplicates when legacy Pending duplicates already exist", async () => {
      const f = await fixture();
      const first = await f.service.createSlotChangeRequest(f.caller, f.input);
      const record = await SlotChangeRequest.findById(first.id).lean();
      await SlotChangeRequest.create({ ...record, _id: new Types.ObjectId() });
      await expect(f.service.createSlotChangeRequest(f.caller, f.input)).rejects.toMatchObject({
        status: 409,
      });
      expect(await SlotChangeRequest.countDocuments({ requester: f.profileId })).toBe(2);
    });

    it("returns a clear HTTP 409 when a student repeats a submission", async () => {
      const f = await fixture();
      const auth = {
        api: { getSession: async () => ({ user: { ...f.caller, active: true } }) },
      } as unknown as Auth;
      const server: Server = createApp(auth, { requests: f.service }).listen(0, "127.0.0.1");
      try {
        await new Promise<void>((resolve) => server.once("listening", resolve));
        const port = (server.address() as { port: number }).port;
        const submit = () =>
          fetch(`http://127.0.0.1:${port}/api/requests/slot-change-requests`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(f.input),
          });
        expect((await submit()).status).toBe(201);
        const duplicate = await submit();
        expect(duplicate.status).toBe(409);
        expect(await duplicate.json()).toEqual({
          message:
            "You already have a pending change request for this slot. Withdraw it before submitting another.",
        });
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });
  },
);
