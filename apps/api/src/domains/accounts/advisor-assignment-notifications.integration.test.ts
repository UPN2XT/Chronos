import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { assignAdvisorToAdvisingStudent } from "./advisor-assignment-service.js";
import { AccountIdentity, StudentProfile } from "./model.js";

const databasePattern = /^chronos_it119_assignment_test_[a-f\d]{32}$/;

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Advisor assignment notifications with MongoDB",
  { timeout: 30_000 },
  () => {
    const databaseName = `chronos_it119_assignment_test_${randomUUID().replaceAll("-", "")}`;
    let sequence = 0;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5_000,
      });
      await Promise.all([AccountIdentity.init(), StudentProfile.init(), Notification.init()]);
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

    async function createAdvisor(name: string) {
      const advisor = await AccountIdentity.create({
        name,
        email: `advisor-${++sequence}@chronos.example`,
        role: "advisor",
        active: true,
        advisorMembershipActive: true,
      });
      return advisor._id.toString();
    }

    async function createStudent(assignedAdvisorId: string | null = null) {
      const student = await AccountIdentity.create({
        name: "Mohamed Salah",
        email: `student-${++sequence}@student.chronos.example`,
        role: "advising-student",
        active: true,
      });
      await StudentProfile.create({
        userId: student._id.toString(),
        studentId: `64-${30000 + sequence}`,
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        assignedAdvisorId,
      });
      return student._id.toString();
    }

    const inbox = (recipientUserId: string) =>
      Notification.find({ recipientUserId }).sort({ createdAt: 1 }).lean();

    it("notifies the new advisor once per assignment and never the previous advisor", async () => {
      const first = await createAdvisor("Dr. First");
      const second = await createAdvisor("Dr. Second");
      const bystander = await createAdvisor("Dr. Bystander");
      const studentId = await createStudent();

      await assignAdvisorToAdvisingStudent(studentId, first);
      await assignAdvisorToAdvisingStudent(studentId, first);
      expect(await inbox(first)).toHaveLength(1);
      expect((await inbox(first))[0]).toMatchObject({
        eventId: `accounts:advisor-assignment:${studentId}:${first}:0`,
        type: "advising.student-assigned",
        title: "New advising student assigned",
        actionUrl: "/advising",
        source: { area: "accounts", entityId: studentId },
        readAt: null,
      });
      expect((await inbox(first))[0]!.body).toMatch(
        /^You are now the assigned advisor for Mohamed Salah \(64-\d+\)\.$/,
      );

      await assignAdvisorToAdvisingStudent(studentId, second);
      expect(await inbox(first)).toHaveLength(1);
      expect((await inbox(second)).map((n) => n.eventId)).toEqual([
        `accounts:advisor-assignment:${studentId}:${second}:1`,
      ]);

      // Returning to an earlier advisor is a new assignment event.
      await assignAdvisorToAdvisingStudent(studentId, first);
      expect((await inbox(first)).map((n) => n.eventId)).toEqual([
        `accounts:advisor-assignment:${studentId}:${first}:0`,
        `accounts:advisor-assignment:${studentId}:${first}:2`,
      ]);
      expect(await inbox(second)).toHaveLength(1);
      expect(await inbox(bystander)).toHaveLength(0);
      expect(await inbox(studentId)).toHaveLength(0);
    });

    it("sends nothing when the assignment is rejected", async () => {
      const advisor = await createAdvisor("Dr. First");
      const studentId = await createStudent();
      await AccountIdentity.updateOne(
        { _id: advisor },
        { $set: { advisorMembershipActive: false } },
      );

      await expect(assignAdvisorToAdvisingStudent(studentId, advisor)).rejects.toMatchObject({
        statusCode: 404,
      });
      await expect(assignAdvisorToAdvisingStudent(advisor, advisor)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("sends one notice when concurrent assignments race for the same student", async () => {
      const first = await createAdvisor("Dr. First");
      const second = await createAdvisor("Dr. Second");
      const studentId = await createStudent();

      const results = await Promise.allSettled([
        assignAdvisorToAdvisingStudent(studentId, first),
        assignAdvisorToAdvisingStudent(studentId, second),
      ]);

      const profile = await StudentProfile.findOne({ userId: studentId }).lean();
      const notices = await Notification.find().lean();
      // Each committed assignment notifies its own advisor exactly once; rejected ones send nothing.
      const committed = results.filter((result) => result.status === "fulfilled").length;
      expect(notices).toHaveLength(committed);
      expect(notices.map((n) => n.recipientUserId)).toContain(profile!.assignedAdvisorId);
      expect(new Set(notices.map((n) => n.eventId)).size).toBe(notices.length);
      for (const result of results) {
        if (result.status === "rejected") expect(result.reason).toMatchObject({ statusCode: 409 });
      }
    });

    it("rolls back the assignment when the notification cannot be published", async () => {
      const previous = await createAdvisor("Dr. Previous");
      const next = await createAdvisor("Dr. Next");
      const studentId = await createStudent(previous);
      vi.spyOn(notifications, "publish").mockRejectedValueOnce(new Error("Inbox unavailable"));

      await expect(assignAdvisorToAdvisingStudent(studentId, next)).rejects.toThrow(
        "Inbox unavailable",
      );

      const profile = await StudentProfile.findOne({ userId: studentId }).lean();
      expect(profile?.assignedAdvisorId).toBe(previous);
      expect(profile?.advisorHistory).toEqual([]);
      expect(await Notification.countDocuments()).toBe(0);
    });
  },
);
