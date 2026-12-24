import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { ScheduleWorkflow, StudentSchedule } from "../schedules/model.js";
import type { WeeklySchedule } from "../schedules/calendar-contract.js";
import { SlotChangeRequest } from "./model.js";
import { createRequestsService } from "./service.js";

const databasePattern = /^chronos_it119_requests_test_[a-f\d]{32}$/;

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Slot-change advisor notifications with MongoDB",
  { timeout: 60_000 },
  () => {
    const databaseName = `chronos_it119_requests_test_${randomUUID().replaceAll("-", "")}`;
    let sequence = 0;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5_000,
      });
      await Promise.all([
        AccountIdentity.init(),
        StudentProfile.init(),
        ScheduleWorkflow.init(),
        StudentSchedule.init(),
        SlotChangeRequest.init(),
        Notification.init(),
      ]);
    });
    beforeEach(async () => {
      for (const collection of await mongoose.connection.db!.collections()) {
        await collection.deleteMany({});
      }
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (mongoose.connection.name !== databaseName || !databasePattern.test(databaseName))
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    async function createAdvisor(name: string, extras: Record<string, unknown> = {}) {
      return AccountIdentity.create({
        name,
        email: `advisor-${++sequence}@chronos.example`,
        role: "advisor",
        active: true,
        advisorMembershipActive: true,
        ...extras,
      });
    }

    async function fixture({
      advisorId = null as string | null,
      termId = new Types.ObjectId().toString(),
      stage = "review-ready" as "review-ready" | "draft",
      deadline = new Date("2027-01-31T21:59:59.000Z"),
    } = {}) {
      const index = ++sequence;
      const identity = await AccountIdentity.create({
        name: `Fictional Student ${index}`,
        email: `student-${index}@student.chronos.example`,
        role: "advising-student",
        active: true,
      });
      const studentId = `64-${String(20000 + index)}`;
      const profile = await StudentProfile.create({
        userId: identity._id.toString(),
        studentId,
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        assignedAdvisorId: advisorId,
        currentAcademicTermId: termId,
      });
      const caller: CurrentAccount = {
        id: identity._id.toString(),
        name: identity.name!,
        email: identity.email!,
        role: "advising-student",
      };
      const slots = (["lecture", "tutorial", "lab"] as const).map((component, day) => ({
        id: `CSEN 501:${component}-1`,
        courseCode: "CSEN 501",
        courseName: "Database Systems",
        component,
        groupNumber: "1",
        sessionNumber: 1,
        day,
        startTime: "08:30",
        endTime: "10:00",
        room: "Fictional room",
        instructor: "Fictional instructor",
      }));
      const now = new Date("2026-11-14T10:00:00.000Z");
      const scheduleId = new Types.ObjectId().toString();
      await StudentSchedule.create({
        _id: scheduleId,
        studentUserId: caller.id,
        academicTermId: termId,
        kind: "advising",
        revision: 1,
        requiredCourseCodes: ["CSEN 501"],
        assignments: [],
      });
      await ScheduleWorkflow.create({
        studentUserId: caller.id,
        academicTermId: termId,
        actions: [
          {
            action: "ready-for-student-review",
            occurredAt: now,
            actorUserId: advisorId ?? "coordinator-fixture",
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
          studentId,
          studentType: "advising-student",
        },
        availability: "available",
        schedule: {
          id: scheduleId,
          revision: 1,
          kind: "advising",
          stage,
          workflow: {
            status: stage === "review-ready" ? "ready-for-student-review" : "draft",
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
        studentId,
        studentType: "advising-student",
        currentAcademicTermId: termId,
        major: "CS",
        currentSemester: 5,
      };
      const service = createRequestsService({
        getStudent: async () => student,
        getStudentProfile: async () => ({ _id: profile._id }) as never,
        getWeeklySchedule: async () => weekly,
        getTerm: async () => ({ advisingDeadline: deadline }) as never,
        now: () => now,
      });
      const input = (slot = slots[2]!) => ({
        courseCode: slot.courseCode,
        componentType: slot.component,
        currentSlotId: slot.id,
      });
      return { service, caller, profile, studentId, slots, input };
    }

    const inbox = (recipientUserId: string) =>
      Notification.find({ recipientUserId }).sort({ createdAt: 1 }).lean();

    it("notifies only the assigned advisor when an assigned student submits a request", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const other = await createAdvisor("Dr. Other");
      const f = await fixture({ advisorId: advisor.id });

      const request = await f.service.createSlotChangeRequest(f.caller, f.input());

      const received = await inbox(advisor.id);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        eventId: `requests:slot-change:${request.id}:submitted`,
        type: "requests.slot-change-submitted",
        title: "Slot-change request submitted for CSEN 501",
        actionUrl: `/slot-change-requests?request=${request.id}`,
        source: { area: "requests", entityId: request.id },
        readAt: null,
      });
      expect(received[0]!.body).toContain(`${f.caller.name} (${f.studentId})`);
      expect(received[0]!.body).toContain("CSEN 501 lab");
      expect(await inbox(other.id)).toHaveLength(0);
      expect(await inbox(f.caller.id)).toHaveLength(0);
      expect(await Notification.countDocuments()).toBe(1);
    });

    it("notifies only the submitting student's assigned advisor when another advisor is assigned elsewhere", async () => {
      const advisorA = await createAdvisor("Dr. Advisor A");
      const advisorB = await createAdvisor("Dr. Advisor B");
      // An unrelated student stays with Advisor A and never submits a request.
      await fixture({ advisorId: advisorA.id });
      const submitter = await fixture({ advisorId: advisorB.id });

      const request = await submitter.service.createSlotChangeRequest(
        submitter.caller,
        submitter.input(),
      );

      expect(await inbox(advisorA.id)).toHaveLength(0);
      const received = await inbox(advisorB.id);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        eventId: `requests:slot-change:${request.id}:submitted`,
        type: "requests.slot-change-submitted",
        actionUrl: `/slot-change-requests?request=${request.id}`,
        source: { area: "requests", entityId: request.id },
      });
      expect(received[0]!.body).toContain(`${submitter.caller.name} (${submitter.studentId})`);
      expect(await Notification.countDocuments()).toBe(1);
    });

    it("creates the request without a notification when the student has no advisor", async () => {
      const f = await fixture();
      await f.service.createSlotChangeRequest(f.caller, f.input());
      expect(await SlotChangeRequest.countDocuments({ requester: f.profile._id })).toBe(1);
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("does not notify a removed or deactivated assigned advisor", async () => {
      const removed = await createAdvisor("Dr. Removed", { advisorMembershipActive: false });
      const f = await fixture({ advisorId: removed.id });
      await f.service.createSlotChangeRequest(f.caller, f.input());
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("sends nothing for rejected submissions", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const f = await fixture({ advisorId: advisor.id });
      await f.service.createSlotChangeRequest(f.caller, f.input());
      await expect(f.service.createSlotChangeRequest(f.caller, f.input())).rejects.toMatchObject({
        status: 409,
      });

      const late = await fixture({
        advisorId: advisor.id,
        deadline: new Date("2026-11-01T00:00:00.000Z"),
      });
      await expect(
        late.service.createSlotChangeRequest(late.caller, late.input()),
      ).rejects.toMatchObject({ status: 403 });

      const draft = await fixture({ advisorId: advisor.id, stage: "draft" });
      await expect(
        draft.service.createSlotChangeRequest(draft.caller, draft.input()),
      ).rejects.toMatchObject({ status: 409 });

      expect(await inbox(advisor.id)).toHaveLength(1);
      expect(await SlotChangeRequest.countDocuments()).toBe(1);
    });

    it("notifies the assigned advisor once when a Pending request is withdrawn", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const other = await createAdvisor("Dr. Other");
      const f = await fixture({ advisorId: advisor.id });
      const request = await f.service.createSlotChangeRequest(f.caller, f.input());

      await expect(f.service.withdrawSlotChangeRequest(f.caller, request.id)).resolves.toEqual({
        id: request.id,
        status: "Withdrawn",
      });
      await expect(f.service.withdrawSlotChangeRequest(f.caller, request.id)).rejects.toMatchObject(
        { status: 409 },
      );

      const received = await inbox(advisor.id);
      expect(received.map((notification) => notification.type)).toEqual([
        "requests.slot-change-submitted",
        "requests.slot-change-withdrawn",
      ]);
      expect(received[1]).toMatchObject({
        eventId: `requests:slot-change:${request.id}:withdrawn`,
        title: "Slot-change request withdrawn for CSEN 501",
        actionUrl: `/slot-change-requests?request=${request.id}`,
        source: { area: "requests", entityId: request.id },
      });
      expect(await inbox(other.id)).toHaveLength(0);
    });

    it("sends nothing when withdrawing an approved, rejected or foreign request", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const owner = await fixture({ advisorId: advisor.id });
      const intruder = await fixture({ advisorId: advisor.id });
      const request = await owner.service.createSlotChangeRequest(owner.caller, owner.input());

      await expect(
        intruder.service.withdrawSlotChangeRequest(intruder.caller, request.id),
      ).rejects.toMatchObject({ status: 404 });
      for (const status of ["Rejected", "Approved"] as const) {
        await SlotChangeRequest.updateOne(
          { _id: request.id },
          {
            $set: {
              status,
              ...(status === "Approved"
                ? { replacementSlot: { ...owner.slots[2]!, id: "CSEN 501:lab-2" } }
                : {}),
            },
          },
        );
        await expect(
          owner.service.withdrawSlotChangeRequest(owner.caller, request.id),
        ).rejects.toMatchObject({ status: 409 });
      }

      expect(await Notification.countDocuments({ type: "requests.slot-change-withdrawn" })).toBe(0);
    });

    it("sends no withdrawal notice when a review decision wins first", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const f = await fixture({ advisorId: advisor.id });
      const request = await f.service.createSlotChangeRequest(f.caller, f.input());
      // The owner pre-check passes, then a review decision commits before the conditional write.
      const service = createRequestsService({
        getStudentProfile: async () => ({ _id: f.profile._id }) as never,
        findOwnedSlotChangeRequestStatus: async () => {
          await SlotChangeRequest.updateOne(
            { _id: request.id, status: "Pending" },
            { $set: { status: "Rejected", responseNote: "Reviewed first." } },
          );
          return { status: "Pending" };
        },
      });

      await expect(service.withdrawSlotChangeRequest(f.caller, request.id)).rejects.toMatchObject({
        status: 409,
      });
      expect((await SlotChangeRequest.findById(request.id).lean())?.status).toBe("Rejected");
      expect(await Notification.countDocuments({ type: "requests.slot-change-withdrawn" })).toBe(0);
    });

    it("keeps at most one withdrawal notice under concurrent withdrawals and reviews", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      for (let round = 0; round < 4; round++) {
        const f = await fixture({ advisorId: advisor.id });
        const request = await f.service.createSlotChangeRequest(f.caller, f.input());
        const review = () =>
          mongoose.connection.transaction(async (session) =>
            SlotChangeRequest.findOneAndUpdate(
              { _id: request.id, status: "Pending" },
              { $set: { status: "Rejected", responseNote: "Concurrent review." } },
              { session, returnDocument: "after" },
            ).lean(),
          );
        const results = await Promise.allSettled([
          f.service.withdrawSlotChangeRequest(f.caller, request.id),
          review(),
          f.service.withdrawSlotChangeRequest(f.caller, request.id),
        ]);

        const finalStatus = (await SlotChangeRequest.findById(request.id).lean())?.status;
        const withdrawn = await Notification.countDocuments({
          eventId: `requests:slot-change:${request.id}:withdrawn`,
        });
        const successfulWithdrawals = [results[0], results[2]].filter(
          (result) => result!.status === "fulfilled",
        ).length;
        expect(successfulWithdrawals).toBe(finalStatus === "Withdrawn" ? 1 : 0);
        expect(withdrawn).toBe(finalStatus === "Withdrawn" ? 1 : 0);
        for (const result of [results[0], results[2]]) {
          if (result!.status === "rejected") expect(result!.reason).toMatchObject({ status: 409 });
        }
      }
    });

    it("rolls back the submission when the advisor notification cannot be published", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const f = await fixture({ advisorId: advisor.id });
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(new Error("Inbox unavailable"));

      await expect(f.service.createSlotChangeRequest(f.caller, f.input())).rejects.toThrow(
        "Inbox unavailable",
      );
      expect(await SlotChangeRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("rolls back the withdrawal when the advisor notification cannot be published", async () => {
      const advisor = await createAdvisor("Dr. Assigned");
      const f = await fixture({ advisorId: advisor.id });
      const request = await f.service.createSlotChangeRequest(f.caller, f.input());
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(new Error("Inbox unavailable"));

      await expect(f.service.withdrawSlotChangeRequest(f.caller, request.id)).rejects.toThrow(
        "Inbox unavailable",
      );
      expect((await SlotChangeRequest.findById(request.id).lean())?.status).toBe("Pending");
      expect(await Notification.countDocuments({ type: "requests.slot-change-withdrawn" })).toBe(0);

      await f.service.withdrawSlotChangeRequest(f.caller, request.id);
      expect(await Notification.countDocuments({ type: "requests.slot-change-withdrawn" })).toBe(1);
    });
  },
);
