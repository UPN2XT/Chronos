import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth, type Auth } from "./auth.js";
import { demoUsers, demoEmail } from "./demo-fixtures.js";
import { getTaggedDemoUsers } from "./demo-users.js";
import { provisionDemoSystem } from "./demo-system.js";
import {
  prepareSlotComparisonTestFixture,
  slotComparisonDemoStudent,
} from "./slot-comparison-test-support.js";
import { StudentSchedule, ScheduleWorkflow } from "../domains/schedules/model.js";
import { CourseOffering } from "../domains/offerings/model.js";
import { StudentProfile } from "../domains/accounts/model.js";
import { requestsService } from "../domains/requests/service.js";
import { SlotChangeRequest } from "../domains/requests/model.js";
import { calendarService } from "../domains/schedules/calendar-service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("Isolated fixture regression", () => {
  const databaseName = `chronos_it47_demo_test_${randomUUID().replaceAll("-", "")}`;
  const password = "IsolatedComparison123!";
  let auth: Auth;
  let originalSchedules: unknown;
  let originalWorkflows: unknown;
  let initialCounts: number[];
  let originalDefinitions: unknown;
  const definitions = async () =>
    (await CourseOffering.find().sort({ _id: 1 }).lean()).map((o) => ({
      courseCode: o.courseCode,
      revision: o.revision,
      academicTermId: o.academicTermId,
      published: o.published,
      instructors: o.instructors,
      eligibleGroups: o.eligibleGroups,
      slots: o.slots.map(({ assignedStudentCount: _count, ...slot }) => slot),
    }));
  beforeAll(async () => {
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "isolated-slot-comparison-demo-test-secret-at-least-32-characters",
    );
    await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName: databaseName });
    auth = createAuth(mongoose.connection, async () => {});
    await provisionDemoSystem(auth, "create", password);
    const [salma] = await getTaggedDemoUsers(auth, [slotComparisonDemoStudent]);
    const salmaProfile = await StudentProfile.findOne({ userId: salma!.user.id });
    await SlotChangeRequest.deleteMany({ requester: salmaProfile!._id });
    await StudentSchedule.deleteMany({ studentUserId: salma!.user.id });
    await ScheduleWorkflow.deleteMany({ studentUserId: salma!.user.id });
    await StudentProfile.deleteOne({ userId: salma!.user.id });
    await mongoose.connection
      .db!.collection("user")
      .deleteOne({ email: demoEmail(slotComparisonDemoStudent) });
    // Simulate an already edited offering: old demo assignments must remain stale and untouched.
    await CourseOffering.updateOne(
      { courseCode: "CSEN 501", academicTermId: "c31000000000000000000001" },
      { $inc: { revision: 3 } },
    );
    originalSchedules = JSON.stringify(await StudentSchedule.find().sort({ _id: 1 }).lean());
    originalWorkflows = JSON.stringify(await ScheduleWorkflow.find().sort({ _id: 1 }).lean());
    originalDefinitions = await definitions();
    initialCounts = await Promise.all([
      mongoose.connection.db!.collection("user").countDocuments(),
      StudentProfile.countDocuments(),
      StudentSchedule.countDocuments(),
      ScheduleWorkflow.countDocuments(),
    ]);
  }, 60000);
  afterAll(async () => {
    try {
      if (mongoose.connection.readyState === 1) {
        if (
          mongoose.connection.name !== databaseName ||
          !/^chronos_it47_demo_test_[a-f\d]{32}$/.test(databaseName)
        )
          throw new Error("Refusing to drop a non-test database.");
        vi.stubEnv(
          "BETTER_AUTH_SECRET",
          "isolated-slot-comparison-demo-test-secret-at-least-32-characters",
        );
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      vi.unstubAllEnvs();
    }
  });
  it("previews without creating accounts, schedules, workflows, requests or changing definitions", async () => {
    expect((await prepareSlotComparisonTestFixture(auth)).mode).toBe("preview");
    expect(
      await Promise.all([
        mongoose.connection.db!.collection("user").countDocuments(),
        StudentProfile.countDocuments(),
        StudentSchedule.countDocuments(),
        ScheduleWorkflow.countDocuments(),
      ]),
    ).toEqual(initialCounts);
    expect(await definitions()).toEqual(originalDefinitions);
    expect(await SlotChangeRequest.countDocuments()).toBe(0);
  });
  it("provisions a complete validated review-ready student using current revisions while preserving old records", async () => {
    const report = await prepareSlotComparisonTestFixture(auth, true, password);
    expect(report).toMatchObject({
      verified: {
        availability: "available",
        stage: "review-ready",
        workflow: "ready-for-student-review",
        revision: 1,
        sessions: 14,
        blockingIssues: [],
      },
    });
    const [entry] = await getTaggedDemoUsers(auth, [slotComparisonDemoStudent]);
    const added = await StudentSchedule.findOne({ studentUserId: entry!.user.id }).lean();
    expect(added!.assignments.find((a) => a.courseCode === "CSEN 501")!.offeringRevision).toBe(4);
    expect(
      JSON.stringify(
        await StudentSchedule.find({ studentUserId: { $ne: entry!.user.id } })
          .sort({ _id: 1 })
          .lean(),
      ),
    ).toBe(originalSchedules);
    expect(
      JSON.stringify(
        await ScheduleWorkflow.find({ studentUserId: { $ne: entry!.user.id } })
          .sort({ _id: 1 })
          .lean(),
      ),
    ).toBe(originalWorkflows);
    expect(await definitions()).toEqual(originalDefinitions);
    expect(await SlotChangeRequest.countDocuments()).toBe(0);
    const schedules = await StudentSchedule.find().lean();
    for (const offering of await CourseOffering.find().lean()) {
      for (const slot of offering.slots) {
        expect(slot.assignedStudentCount).toBe(
          schedules.filter(
            (s) =>
              s.academicTermId === offering.academicTermId &&
              s.assignments.some(
                (a) => a.courseCode === offering.courseCode && a.slotIds.includes(slot.id),
              ),
          ).length,
        );
      }
    }
  });
  it("is repeatable without resetting the schedule, workflow or existing password", async () => {
    const [entry] = await getTaggedDemoUsers(auth, [slotComparisonDemoStudent]);
    const before = JSON.stringify(
      await StudentSchedule.findOne({ studentUserId: entry!.user.id }).lean(),
    );
    const workflow = JSON.stringify(
      await ScheduleWorkflow.findOne({ studentUserId: entry!.user.id }).lean(),
    );
    await prepareSlotComparisonTestFixture(auth, true, "DifferentUnusedPassword123!");
    expect(
      JSON.stringify(await StudentSchedule.findOne({ studentUserId: entry!.user.id }).lean()),
    ).toBe(before);
    expect(
      JSON.stringify(await ScheduleWorkflow.findOne({ studentUserId: entry!.user.id }).lean()),
    ).toBe(workflow);
    expect(await getTaggedDemoUsers(auth, [slotComparisonDemoStudent])).toHaveLength(1);
  });
  it("supports real submissions and available/clashing comparisons for both staff roles", async () => {
    const [entry] = await getTaggedDemoUsers(auth, [slotComparisonDemoStudent]);
    const user = { ...entry!.user, role: "advising-student" as const };
    const weekly = await calendarService.getWeeklySchedule(user, user.id);
    const staff = await getTaggedDemoUsers(
      auth,
      demoUsers.filter((f) => f.key === "advisor" || f.key === "coordinator"),
    );
    for (const component of ["lab", "lecture"] as const) {
      const slot = weekly.schedule!.sessions.find(
        (s) => s.courseCode === "CSEN 501" && s.component === component,
      )!;
      const request = await requestsService.createSlotChangeRequest(user, {
        courseCode: slot.courseCode,
        componentType: component,
        currentSlotId: slot.id,
        preferenceNote: "Isolated fixture verification",
      });
      for (const actor of staff) {
        const comparison = await requestsService.getSlotChangeComparison(
          { ...actor.user, role: actor.fixture.role },
          request.id,
        );
        const alternative = comparison.alternatives.find((g) => g.groupNumber === "2")!;
        expect(alternative.remainingSeats).toBeGreaterThan(0);
        expect(alternative.hasClashes).toBe(component === "lecture");
        expect(alternative.usable).toBe(component === "lab");
        if (component === "lecture")
          expect(
            alternative.clashes.some((c) => c.conflictingSession.courseCode === "CSEN 605"),
          ).toBe(true);
      }
    }
  });
  it("refuses changed dedicated schedules instead of rewriting their release history", async () => {
    const [entry] = await getTaggedDemoUsers(auth, [slotComparisonDemoStudent]);
    await StudentSchedule.updateOne({ studentUserId: entry!.user.id }, { $inc: { revision: 1 } });
    await expect(prepareSlotComparisonTestFixture(auth, true, password)).rejects.toThrow(
      "preserved",
    );
  });
  it("refuses an untagged email collision without changing that account", async () => {
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "isolated-slot-comparison-demo-test-secret-at-least-32-characters",
    );
    await mongoose.connection
      .db!.collection("user")
      .updateOne({ email: demoEmail(slotComparisonDemoStudent) }, { $unset: { seedTag: "" } });
    await expect(prepareSlotComparisonTestFixture(auth, true, password)).rejects.toThrow(
      "untagged/ineligible",
    );
  });
});
