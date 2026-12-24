import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoordinatorNoticeAudienceFixture } from "../accounts/coordinator-audience-test-support.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { ExitExamRequest, GraduationPlan } from "./model.js";
import {
  createExitExamRequestWithCoordinatorNotice,
  exitExamRequestedEventId,
  graduationPlanSubmittedEventId,
  submitGraduationPlanWithCoordinatorNotice,
} from "./coordinator-notifications.js";
import { graduationPlanService } from "./service.js";

function transientError() {
  const error = new mongoose.mongo.MongoServerError({ message: "Simulated transient error" });
  error.addErrorLabel("TransientTransactionError");
  return error;
}

/** Lets the first `passes` publishes through, then fails one with `error`. */
function failPublishAfter(passes: number, error: Error) {
  const original = notifications.publish.bind(notifications);
  let calls = 0;
  return vi.spyOn(notifications, "publish").mockImplementation(async (event, options) => {
    calls += 1;
    if (calls === passes + 1) throw error;
    return original(event, options);
  });
}

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Graduation coordinator notifications",
  { timeout: 30_000 },
  () => {
    const databaseName = `chronos_it120_graduation_test_${randomUUID().replaceAll("-", "")}`;
    let audience: Awaited<ReturnType<typeof createCoordinatorNoticeAudienceFixture>>;

    async function createDraftPlan(status: "draft" | "rejected" | "submitted" = "draft") {
      const plan = await GraduationPlan.create({
        studentUserId: audience.studentUserId,
        advisorUserId: audience.advisorUserId,
        status,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 901"],
            totalCreditHours: 4,
            maxCreditHours: 30,
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 1001"],
            totalCreditHours: 4,
            maxCreditHours: 30,
          },
        ],
        totalCreditHours: 8,
      });
      return plan._id.toString();
    }
    const submit = (planId: string, submittedAt = new Date(), advisorUserId?: string) =>
      submitGraduationPlanWithCoordinatorNotice(
        planId,
        { status: "submitted", responseNote: null, decidedAt: null, decidedBy: null },
        {
          advisorUserId: advisorUserId ?? audience.advisorUserId,
          fromStatuses: ["draft", "rejected"],
          submittedAt,
        },
      );
    const exitExamDoc = () => ({
      studentUserId: audience.studentUserId,
      advisorUserId: audience.advisorUserId,
      courseCode: "CSEN 603",
      status: "pending",
      reason: "Offered only in Spring; no Spring term remains.",
      responseNote: null,
      decidedAt: null,
      decidedBy: null,
    });
    const recipientsOf = async (type: string) =>
      (await Notification.find({ type }).lean()).map((item) => item.recipientUserId).sort();

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([Notification.init(), GraduationPlan.init(), ExitExamRequest.init()]);
      audience = await createCoordinatorNoticeAudienceFixture("Graduation");
    });
    beforeEach(async () => {
      await Promise.all([
        Notification.deleteMany({}),
        GraduationPlan.deleteMany({}),
        ExitExamRequest.deleteMany({}),
      ]);
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it120_graduation_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("notifies every active coordinator exactly once when a plan is submitted", async () => {
      const planId = await createDraftPlan();
      const submittedAt = new Date("2026-11-14T10:00:00.000Z");

      const plan = await submit(planId, submittedAt);

      expect(plan).toMatchObject({ status: "submitted", submittedAt });
      const items = await Notification.find().lean();
      expect(items.map((item) => item.recipientUserId).sort()).toEqual(
        [...audience.coordinatorIds].sort(),
      );
      for (const item of items) {
        expect(item).toMatchObject({
          eventId: graduationPlanSubmittedEventId(planId, submittedAt),
          type: "graduation.plan-submitted",
          title: "Graduation plan submitted",
          actionUrl: `/graduation-plan?student=${audience.studentUserId}`,
          source: { area: "graduation", entityId: planId },
          readAt: null,
        });
        expect(item.body).toContain("Graduation Advisor");
        expect(item.body).toMatch(/Graduation Student \(64-\d+\)/);
        expect(item.body).toContain("2 terms, 8 credit hours");
      }
    });

    it("publishes nothing when the plan is not submittable or belongs to another advisor", async () => {
      const submittedPlan = await createDraftPlan("submitted");
      expect(await submit(submittedPlan)).toBeNull();
      const draft = await createDraftPlan();
      expect(await submit(draft, new Date(), audience.otherAdvisorUserId)).toBeNull();
      expect((await GraduationPlan.findById(draft).lean())!.status).toBe("draft");
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("publishes nothing for forbidden callers or failed academic validation in the service", async () => {
      const planId = await createDraftPlan();
      await expect(
        graduationPlanService.submitPlan(audience.studentUserId, planId),
      ).rejects.toThrow("Only advisors");
      await expect(
        graduationPlanService.submitPlan(audience.otherAdvisorUserId, planId),
      ).rejects.toThrow("only submit graduation plans that you created");
      // The fixture student has no curriculum, so the plan's courses fail validation.
      await expect(
        graduationPlanService.submitPlan(audience.advisorUserId, planId),
      ).rejects.toThrow();
      await expect(
        graduationPlanService.requestExitExam(audience.advisorUserId, audience.studentUserId, {
          courseCode: "CSEN 603",
          reason: "Not eligible.",
        }),
      ).rejects.toThrow();
      expect((await GraduationPlan.findById(planId).lean())!.status).toBe("draft");
      expect(await ExitExamRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("lets only one of two concurrent submissions succeed and notify", async () => {
      const planId = await createDraftPlan();
      const results = await Promise.allSettled([submit(planId), submit(planId)]);
      const succeeded = results.filter(
        (result) => result.status === "fulfilled" && result.value !== null,
      );
      expect(succeeded).toHaveLength(1);
      expect(await recipientsOf("graduation.plan-submitted")).toEqual(
        [...audience.coordinatorIds].sort(),
      );
    });

    it("treats a resubmission after rejection as a new occurrence, and a retried one as the same", async () => {
      const planId = await createDraftPlan();
      const first = new Date("2026-11-14T10:00:00.000Z");
      await submit(planId, first);
      await GraduationPlan.updateOne({ _id: planId }, { $set: { status: "rejected" } });
      const second = new Date("2026-11-15T10:00:00.000Z");
      // The first publish of the resubmission hits a transient error; the
      // transaction is retried with the same occurrence ID.
      failPublishAfter(0, transientError());
      await submit(planId, second);

      const eventIds = (await Notification.find().lean()).map((item) => item.eventId);
      expect(eventIds.sort()).toEqual(
        [
          ...audience.coordinatorIds.map(() => graduationPlanSubmittedEventId(planId, first)),
          ...audience.coordinatorIds.map(() => graduationPlanSubmittedEventId(planId, second)),
        ].sort(),
      );
      expect((await GraduationPlan.findById(planId).lean())!.submittedAt).toEqual(second);
    });

    it("rolls the submission back when publishing fails", async () => {
      const planId = await createDraftPlan();
      failPublishAfter(1, new Error("Simulated publish failure"));
      await expect(submit(planId)).rejects.toThrow("Simulated publish failure");
      expect((await GraduationPlan.findById(planId).lean())!).toMatchObject({
        status: "draft",
        submittedAt: null,
      });
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("notifies every active coordinator exactly once for a new exit-exam request", async () => {
      const request = await createExitExamRequestWithCoordinatorNotice(exitExamDoc());
      const requestId = request._id.toString();
      const items = await Notification.find().lean();
      expect(items.map((item) => item.recipientUserId).sort()).toEqual(
        [...audience.coordinatorIds].sort(),
      );
      for (const item of items) {
        expect(item).toMatchObject({
          eventId: exitExamRequestedEventId(requestId),
          type: "graduation.exit-exam-requested",
          actionUrl: `/graduation-plan?student=${audience.studentUserId}`,
          source: { area: "graduation", entityId: requestId },
        });
        expect(item.body).toContain("exit exam for CSEN 603");
      }
    });

    it("rolls the exit-exam request back when publishing fails and does not duplicate on retry", async () => {
      failPublishAfter(1, new Error("Simulated publish failure"));
      await expect(createExitExamRequestWithCoordinatorNotice(exitExamDoc())).rejects.toThrow(
        "Simulated publish failure",
      );
      expect(await ExitExamRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);

      vi.restoreAllMocks();
      failPublishAfter(1, transientError());
      const request = await createExitExamRequestWithCoordinatorNotice(exitExamDoc());
      expect(await ExitExamRequest.countDocuments()).toBe(1);
      expect(await Notification.countDocuments()).toBe(audience.coordinatorIds.length);
      expect(
        await Notification.countDocuments({
          eventId: exitExamRequestedEventId(request._id.toString()),
        }),
      ).toBe(audience.coordinatorIds.length);
    });
  },
);
