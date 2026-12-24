import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountIdentity, AdvisorNotificationOutbox, StudentProfile } from "./model.js";
import { addAdvisor, removeAdvisor } from "./advisor-service.js";
import { assignAdvisorToAdvisingStudent } from "./advisor-assignment-service.js";
import { setAccountStatus } from "./account-status-service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "advisor membership transactions with MongoDB",
  { timeout: 30_000 },
  () => {
    const databaseName = `chronos_advisor_test_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5_000,
      });
      await Promise.all([
        AccountIdentity.init(),
        StudentProfile.init(),
        AdvisorNotificationOutbox.init(),
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_advisor_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("rolls back advisor membership when its durable notification cannot be queued", async () => {
      const coordinatorEmail = "coordinator@chronos.example";
      const coordinator = await AccountIdentity.create({
        name: "Coordinator",
        email: coordinatorEmail,
        role: "coordinator",
        active: true,
      });
      const createOutbox = vi
        .spyOn(AdvisorNotificationOutbox, "create")
        .mockRejectedValueOnce(new Error("Outbox unavailable"));

      await expect(addAdvisor({} as never, coordinatorEmail)).rejects.toThrow("Outbox unavailable");

      const unchanged = await AccountIdentity.findById(coordinator._id).lean();
      expect(unchanged).toMatchObject({ role: "coordinator", active: true });
      expect(unchanged?.advisorMembershipActive).not.toBe(true);
      expect(await AdvisorNotificationOutbox.countDocuments()).toBe(0);
      createOutbox.mockRestore();
    });

    it("rechecks eligibility after concurrent administrator deactivation wins the race", async () => {
      const student = await AccountIdentity.create({
        name: "Advising Student",
        email: "student@student.chronos.example",
        role: "advising-student",
        active: true,
      });
      const advisor = await AccountIdentity.create({
        name: "Advisor",
        email: "advisor@chronos.example",
        role: "advisor",
        active: true,
        advisorMembershipActive: true,
      });
      await StudentProfile.create({
        userId: student._id.toString(),
        studentId: "64-10001",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "good-academic-standing",
        assignedAdvisorId: null,
      });

      const originalFindOne = AccountIdentity.findOne.bind(AccountIdentity);
      let releaseRead!: () => void;
      let reportRead!: () => void;
      let delayed = false;
      const release = new Promise<void>((resolve) => (releaseRead = resolve));
      const readStarted = new Promise<void>((resolve) => (reportRead = resolve));
      vi.spyOn(AccountIdentity, "findOne").mockImplementation(((
        filter: Record<string, unknown>,
      ) => {
        const query = originalFindOne(filter as never);
        if (filter.role !== "advising-student" || delayed) return query;
        delayed = true;
        return {
          session() {
            return this;
          },
          select() {
            return this;
          },
          async lean() {
            const result = await originalFindOne(filter as never).lean();
            reportRead();
            await release;
            return result;
          },
        } as never;
      }) as typeof AccountIdentity.findOne);

      const assignment = assignAdvisorToAdvisingStudent(
        student._id.toString(),
        advisor._id.toString(),
      );
      await readStarted;
      await setAccountStatus(advisor._id.toString(), { active: false });
      releaseRead();
      await expect(assignment).rejects.toMatchObject({ statusCode: 404 });

      const unchangedStudent = await StudentProfile.findOne({
        userId: student._id.toString(),
      }).lean();
      expect(unchangedStudent?.assignedAdvisorId).toBeNull();
      const inactiveAdvisor = await AccountIdentity.findById(advisor._id).lean();
      expect(inactiveAdvisor?.active).toBe(false);
      vi.restoreAllMocks();
    });

    it("keeps account activity independent while removing and restoring advisor membership", async () => {
      const coordinatorEmail = "coord-advisor@chronos.example";
      const coordinator = await AccountIdentity.create({
        name: "Coordinator Advisor",
        email: coordinatorEmail,
        role: "coordinator",
        active: true,
      });

      await addAdvisor({} as never, coordinatorEmail, async () => {});
      expect(await AccountIdentity.findById(coordinator._id).lean()).toMatchObject({
        role: "advisor",
        advisorMembershipActive: true,
        active: true,
      });
      await removeAdvisor({} as never, coordinatorEmail, async () => {});
      expect(await AccountIdentity.findById(coordinator._id).lean()).toMatchObject({
        role: "coordinator",
        advisorMembershipActive: false,
        active: true,
      });
      await addAdvisor({} as never, coordinatorEmail, async () => {});
      expect(await AccountIdentity.findById(coordinator._id).lean()).toMatchObject({
        role: "advisor",
        advisorMembershipActive: true,
        active: true,
      });
      expect(await AdvisorNotificationOutbox.countDocuments({ status: "sent" })).toBe(3);
    });

    it("preserves legacy advisor accounts whose membership marker was never stored", async () => {
      const legacyEmail = "legacy-advisor@chronos.example";
      const legacyAdvisor = await AccountIdentity.create({
        name: "Legacy Advisor",
        email: legacyEmail,
        role: "advisor",
        active: true,
      });
      expect(
        (await AccountIdentity.findById(legacyAdvisor._id).lean())?.advisorMembershipActive,
      ).toBeUndefined();

      await removeAdvisor({} as never, legacyEmail, async () => {});
      expect(await AccountIdentity.findById(legacyAdvisor._id).lean()).toMatchObject({
        role: "advisor",
        advisorMembershipActive: false,
        active: true,
      });
      await addAdvisor({} as never, legacyEmail, async () => {});
      expect(await AccountIdentity.findById(legacyAdvisor._id).lean()).toMatchObject({
        role: "advisor",
        advisorMembershipActive: true,
        active: true,
      });
    });
  },
);
