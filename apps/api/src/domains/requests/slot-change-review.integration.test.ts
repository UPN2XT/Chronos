import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import type { CurrentAccount } from "../accounts/service.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { ScheduleWorkflow, StudentSchedule } from "../schedules/model.js";
import { inspectAssignments } from "../schedules/validation.js";
import { scheduleStage } from "../schedules/visibility.js";
import { SlotChangeRequest } from "./model.js";
import { createSlotChangeReviewService } from "./slot-change-review-service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Atomic slot-change decisions",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it48_test_${randomUUID().replaceAll("-", "")}`;
    const service = createSlotChangeReviewService();
    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        AccountIdentity.init(),
        StudentProfile.init(),
        Course.init(),
        CourseOffering.init(),
        StudentSchedule.init(),
        ScheduleWorkflow.init(),
        SlotChangeRequest.init(),
      ]);
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it48_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    let sequence = 0;
    async function fixture(component: "lecture" | "tutorial" | "lab" = "lecture") {
      const index = ++sequence;
      const term = `test-term-${index}`;
      const code = `TEST48-${index}`;
      const advisor: CurrentAccount = {
        id: new mongoose.Types.ObjectId().toString(),
        name: "Review Advisor",
        email: "review@chronos.example",
        role: "advisor",
      };
      const coordinator: CurrentAccount = {
        ...advisor,
        id: new mongoose.Types.ObjectId().toString(),
        role: "coordinator",
      };
      const course = await Course.create({
        code,
        name: "Review course",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
        requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
      });
      const slots = [
        {
          id: "lecture-1",
          component: "lecture",
          groupNumber: "1",
          day: 1,
          startTime: "08:30",
          endTime: "10:00",
        },
        {
          id: "tutorial-1",
          component: "tutorial",
          groupNumber: "1",
          day: 1,
          startTime: "10:30",
          endTime: "12:00",
        },
        {
          id: "lab-1",
          component: "lab",
          groupNumber: "1",
          day: 2,
          startTime: "08:30",
          endTime: "10:00",
        },
        {
          id: "lecture-2",
          component: "lecture",
          groupNumber: "2",
          day: 3,
          startTime: "08:30",
          endTime: "10:00",
        },
        {
          id: "tutorial-2",
          component: "tutorial",
          groupNumber: "2",
          day: 3,
          startTime: "10:30",
          endTime: "12:00",
        },
        {
          id: "lab-2",
          component: "lab",
          groupNumber: "2",
          day: 4,
          startTime: "08:30",
          endTime: "10:00",
        },
        {
          id: "lecture-clash",
          component: "lecture",
          groupNumber: "3",
          day: 1,
          startTime: "10:30",
          endTime: "12:00",
        },
      ].map((slot) => ({
        ...slot,
        sessionNumber: 1,
        room: `R-${slot.id}`,
        instructor: "Dr. Fiction",
        maximumCapacity: slot.id.endsWith("-1") ? 5 : 1,
        assignedStudentCount: slot.id.endsWith("-1") ? 2 : 0,
      }));
      const offering = await CourseOffering.create({
        academicTermId: term,
        courseCode: code,
        revision: 1,
        published: true,
        eligibleGroups: [{ major: "CS", semester: 5 }],
        slots,
      });
      const assignments = [
        { courseCode: code, offeringRevision: 1, slotIds: ["lecture-1", "tutorial-1", "lab-1"] },
      ];
      const students = [];
      for (let studentNumber = 0; studentNumber < 2; studentNumber++) {
        const identity = await AccountIdentity.create({
          name: `Fictional student ${index}-${studentNumber}`,
          email: `test-${index}-${studentNumber}@student.chronos.example`,
          role: "advising-student",
          active: true,
        });
        const profile = await StudentProfile.create({
          userId: identity._id.toString(),
          studentId: `64-${20000 + index * 2 + studentNumber}`,
          faculty: "MET",
          major: "CS",
          currentSemester: 5,
          academicStanding: "probation",
          assignedAdvisorId: advisor.id,
          currentAcademicTermId: term,
          completedCourses: [{ courseCode: "OLD-101", grade: "B" }],
        });
        const schedule = await StudentSchedule.create({
          studentUserId: profile.userId,
          academicTermId: term,
          kind: "advising",
          revision: 1,
          requiredCourseCodes: [code],
          assignments,
          validation: {
            revision: 1,
            checkedAt: new Date(),
            checkedBy: advisor.id,
            blockingIssues: [],
          },
        });
        const workflow = await ScheduleWorkflow.create({
          studentUserId: profile.userId,
          academicTermId: term,
          actions: [
            {
              action: "ready-for-student-review",
              sourceId: schedule._id.toString(),
              revision: 1,
              occurredAt: new Date(),
              actorUserId: advisor.id,
              actorRole: "advisor",
            },
          ],
        });
        const currentSlot = inspectAssignments(
          term,
          [code],
          assignments,
          [course.toObject()],
          [offering.toObject()],
        ).sessions.find((slot) => slot.component === component)!;
        const request = await SlotChangeRequest.create({
          requester: profile._id,
          academicTermId: term,
          scheduleId: schedule._id.toString(),
          scheduleRevision: 1,
          courseCode: code,
          componentType: component,
          currentSlot,
          preferenceNote: "Prefer a later day.",
        });
        students.push({ identity, profile, schedule, workflow, request });
      }
      return {
        advisor,
        coordinator,
        code,
        term,
        offering,
        students,
        first: students[0]!,
        second: students[1]!,
      };
    }

    it.each(["lecture", "tutorial", "lab"] as const)(
      "changes exactly one %s and both seat counters while preserving courses and review readiness",
      async (component) => {
        const f = await fixture(component);
        const result = await service.review(f.advisor, f.first.request.id, {
          decision: "Approved",
          replacementSlotId: `${component}-2`,
          responseNote: "  Approved the later day.  ",
        });
        expect(result).toMatchObject({
          status: "Approved",
          responseNote: "Approved the later day.",
          scheduleRevision: 2,
          replacementSlot: { id: `${f.code}:${component}-2`, component },
        });
        const schedule = await StudentSchedule.findById(f.first.schedule._id).lean();
        expect(schedule!.assignments[0]!.slotIds).toEqual(
          f.first.schedule.assignments[0]!.slotIds.map((id) =>
            id === `${component}-1` ? `${component}-2` : id,
          ),
        );
        expect(schedule!.requiredCourseCodes).toEqual([f.code]);
        const workflow = await ScheduleWorkflow.findById(f.first.workflow._id).lean();
        expect(
          scheduleStage(
            "advising",
            schedule!._id.toString(),
            schedule!.revision,
            workflow!.actions,
          ),
        ).toBe("review-ready");
        const offering = await CourseOffering.findById(f.offering._id).lean();
        expect(
          offering!.slots.find((slot) => slot.id === `${component}-1`)!.assignedStudentCount,
        ).toBe(1);
        expect(
          offering!.slots.find((slot) => slot.id === `${component}-2`)!.assignedStudentCount,
        ).toBe(1);
        const request = await SlotChangeRequest.findById(f.first.request._id).lean();
        expect(request!.currentSlot.id).toBe(`${f.code}:${component}-1`);
        expect(request!.reviewedBy).toBe(f.advisor.id);
        expect(
          (await StudentProfile.findById(f.first.profile._id).lean())!.completedCourses,
        ).toMatchObject([{ courseCode: "OLD-101", grade: "B" }]);
      },
    );

    it("keeps independent pending requests actionable across revisions and never processes after the last decision", async () => {
      const f = await fixture();
      const tutorialSlot = inspectAssignments(
        f.term,
        [f.code],
        f.first.schedule.assignments,
        [(await Course.findOne({ code: f.code }).lean()) as never],
        [f.offering.toObject()],
      ).sessions.find((slot) => slot.component === "tutorial")!;
      const other = await SlotChangeRequest.create({
        requester: f.first.profile._id,
        academicTermId: f.term,
        scheduleId: f.first.schedule.id,
        scheduleRevision: 1,
        courseCode: f.code,
        componentType: "tutorial",
        currentSlot: tutorialSlot,
      });
      await service.review(f.advisor, f.first.request.id, {
        decision: "Approved",
        replacementSlotId: "lecture-2",
      });
      expect((await SlotChangeRequest.findById(other._id).lean())!.status).toBe("Pending");
      await service.review(f.advisor, other.id, {
        decision: "Approved",
        replacementSlotId: "tutorial-2",
      });
      const schedule = await StudentSchedule.findById(f.first.schedule._id).lean();
      const workflow = await ScheduleWorkflow.findById(f.first.workflow._id).lean();
      expect(schedule!.revision).toBe(3);
      expect(scheduleStage("advising", schedule!._id.toString(), 3, workflow!.actions)).toBe(
        "review-ready",
      );
    });

    it("rejects without changing the schedule or seat counters, and rejects repeated decisions", async () => {
      const f = await fixture();
      const result = await service.review(f.coordinator, f.first.request.id, {
        decision: "Rejected",
        responseNote: "The current slot is retained.",
      });
      expect(result).toMatchObject({
        status: "Rejected",
        replacementSlot: null,
        scheduleRevision: null,
        responseNote: "The current slot is retained.",
      });
      expect((await StudentSchedule.findById(f.first.schedule._id).lean())!.revision).toBe(1);
      expect(
        (await CourseOffering.findById(f.offering._id).lean())!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual(f.offering.slots.map((slot) => slot.assignedStudentCount));
      await expect(
        service.review(f.coordinator, f.first.request.id, { decision: "Rejected" }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("allows only one student to claim the final seat under simultaneous approvals", async () => {
      const f = await fixture();
      const results = await Promise.allSettled(
        f.students.map((student) =>
          service.review(f.coordinator, student.request.id, {
            decision: "Approved",
            replacementSlotId: "lecture-2",
          }),
        ),
      );
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.find((result) => result.status === "rejected")).toMatchObject({
        reason: { status: 409 },
      });
      const offering = await CourseOffering.findById(f.offering._id).lean();
      expect(offering!.slots.find((slot) => slot.id === "lecture-2")!.assignedStudentCount).toBe(1);
      expect(offering!.slots.find((slot) => slot.id === "lecture-1")!.assignedStudentCount).toBe(1);
      expect(
        await SlotChangeRequest.countDocuments({ academicTermId: f.term, status: "Approved" }),
      ).toBe(1);
      expect(
        await SlotChangeRequest.countDocuments({ academicTermId: f.term, status: "Pending" }),
      ).toBe(1);
    });

    it("rolls back seats, timetable and workflow if the final request write fails", async () => {
      const f = await fixture();
      const failing = createSlotChangeReviewService({ decide: async () => null });
      await expect(
        failing.review(f.coordinator, f.first.request.id, {
          decision: "Approved",
          replacementSlotId: "lecture-2",
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await StudentSchedule.findById(f.first.schedule._id).lean())!.revision).toBe(1);
      expect((await ScheduleWorkflow.findById(f.first.workflow._id).lean())!.actions).toHaveLength(
        1,
      );
      expect(
        (await CourseOffering.findById(f.offering._id).lean())!.slots.map(
          (slot) => slot.assignedStudentCount,
        ),
      ).toEqual(f.offering.slots.map((slot) => slot.assignedStudentCount));
      expect((await SlotChangeRequest.findById(f.first.request._id).lean())!.status).toBe(
        "Pending",
      );
    });

    it("rejects clashes, wrong components, unassigned Advisors and processed schedules", async () => {
      const f = await fixture();
      await expect(
        service.review(f.coordinator, f.first.request.id, {
          decision: "Approved",
          replacementSlotId: "lecture-clash",
        }),
      ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("clash") });
      await expect(
        service.review(f.coordinator, f.first.request.id, {
          decision: "Approved",
          replacementSlotId: "tutorial-2",
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.review(
          { ...f.advisor, id: new mongoose.Types.ObjectId().toString() },
          f.first.request.id,
          { decision: "Rejected" },
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.getDetails(
          { ...f.advisor, id: new mongoose.Types.ObjectId().toString() },
          f.first.request.id,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await ScheduleWorkflow.updateOne(
        { _id: f.first.workflow._id },
        {
          $push: {
            actions: {
              action: "processed",
              sourceId: f.first.schedule.id,
              revision: 1,
              actorUserId: f.advisor.id,
              actorRole: "advisor",
              occurredAt: new Date(),
            },
          },
        },
      );
      await expect(
        service.review(f.coordinator, f.first.request.id, {
          decision: "Approved",
          replacementSlotId: "lecture-2",
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await StudentSchedule.findById(f.first.schedule._id).lean())!.revision).toBe(1);
    });

    it("rejects terminal decisions and stale duplicate requests without changing the new assignment", async () => {
      const f = await fixture();
      const duplicate = await SlotChangeRequest.create({
        requester: f.first.profile._id,
        academicTermId: f.term,
        scheduleId: f.first.schedule.id,
        scheduleRevision: 1,
        courseCode: f.code,
        componentType: "lecture",
        currentSlot: f.first.request.currentSlot,
      });
      await service.review(f.coordinator, f.first.request.id, {
        decision: "Approved",
        replacementSlotId: "lecture-2",
      });
      await expect(
        service.review(f.coordinator, duplicate.id, {
          decision: "Approved",
          replacementSlotId: "lecture-clash",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.review(f.coordinator, f.first.request.id, { decision: "Rejected" }),
      ).rejects.toMatchObject({ status: 409 });
      await SlotChangeRequest.updateOne({ _id: duplicate._id }, { $set: { status: "Withdrawn" } });
      await expect(
        service.review(f.coordinator, duplicate.id, { decision: "Rejected" }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await StudentSchedule.findById(f.first.schedule._id).lean())!.revision).toBe(2);
      expect((await SlotChangeRequest.findById(f.first.request._id).lean())!.status).toBe(
        "Approved",
      );
    });

    it("returns exact replacement choices with current clash and seat information", async () => {
      const f = await fixture();
      const details = await service.getDetails(f.coordinator, f.first.request.id);
      expect(details.student.fullName).toBe(f.first.identity.name);
      expect(
        details.alternatives.find((alternative) => alternative.slotId === "lecture-2"),
      ).toMatchObject({ remainingCapacity: 1, blockingIssues: [] });
      expect(
        details.alternatives
          .find((alternative) => alternative.slotId === "lecture-clash")!
          .blockingIssues.join(" "),
      ).toContain("clash");
      expect(
        details.alternatives.some((alternative) => alternative.slot.component !== "lecture"),
      ).toBe(false);
    });
  },
);
