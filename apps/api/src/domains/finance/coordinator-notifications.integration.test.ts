import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StudentProfile } from "../accounts/model.js";
import { createCoordinatorNoticeAudienceFixture } from "../accounts/coordinator-audience-test-support.js";
import { createStudentFixture } from "../accounts/test-support.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import {
  createExtraCreditHoursService,
  ExtraCreditHoursRequestError,
} from "./extra-credit-hours.js";
import { ExtraHoursRequest } from "./model.js";
import { extraHoursRequestedEventId } from "./coordinator-notifications.js";

function transientError() {
  const error = new mongoose.mongo.MongoServerError({ message: "Simulated transient error" });
  error.addErrorLabel("TransientTransactionError");
  return error;
}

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
  "Extra-hours coordinator notifications",
  { timeout: 30_000 },
  () => {
    const databaseName = `chronos_it120_finance_test_${randomUUID().replaceAll("-", "")}`;
    let audience: Awaited<ReturnType<typeof createCoordinatorNoticeAudienceFixture>>;
    let probationStudentUserId = "";
    // Real accounts, assignment checks and persistence; the term load and catalogue are fixed.
    const service = createExtraCreditHoursService({
      getCreditLoad: async () => ({
        academicTermId: "coordinator-notice-term",
        totalCreditHours: 20,
        courseCodes: [],
      }),
      hasAcceptedPlan: async () => false,
      listPriorCourseCodes: async () => ["CSEN 401"],
      getCourses: async (codes) =>
        [
          { code: "CSEN 401", name: "Theory of Computation", creditHours: 2 },
          { code: "MATH 401", name: "Mathematics IV", creditHours: 3 },
        ].filter((course) => codes.includes(course.code)),
    });
    const advisor = () => ({ id: audience.advisorUserId, role: "advisor" });
    const requestFor = (studentId: string, caller = advisor()) =>
      service.createRequest(caller, {
        studentId,
        courseCodes: ["CSEN 401", "MATH 401"],
        requestedHours: 5,
      });

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([Notification.init(), ExtraHoursRequest.init(), StudentProfile.init()]);
      audience = await createCoordinatorNoticeAudienceFixture("Finance");
      probationStudentUserId = await createStudentFixture({
        name: "Probation Student",
        assignedAdvisorId: audience.advisorUserId,
        academicStanding: "probation",
      });
    });
    beforeEach(async () => {
      await Promise.all([Notification.deleteMany({}), ExtraHoursRequest.deleteMany({})]);
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it120_finance_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("notifies every active coordinator exactly once and no one else", async () => {
      const created = await requestFor(audience.studentUserId);
      const items = await Notification.find().lean();
      expect(items.map((item) => item.recipientUserId).sort()).toEqual(
        [...audience.coordinatorIds].sort(),
      );
      for (const item of items) {
        expect(item).toMatchObject({
          eventId: extraHoursRequestedEventId(created.id),
          type: "finance.extra-hours-requested",
          actionUrl: "/extra-hours",
          source: { area: "finance", entityId: created.id },
          occurredAt: new Date(created.submittedAt),
        });
        // CSEN 401 is repeated (2 × 1,000); MATH 401 is new (3 × 800).
        expect(item.body).toContain("requested 5 extra credit hours for Finance Student");
        expect(item.body).toContain("CSEN 401, MATH 401 (EGP 4,400)");
      }
    });

    it("publishes nothing for ineligible students, forbidden callers or invalid hours", async () => {
      await expect(requestFor(probationStudentUserId)).rejects.toThrow("Probation students");
      await expect(
        requestFor(audience.studentUserId, { id: audience.otherAdvisorUserId, role: "advisor" }),
      ).rejects.toBeInstanceOf(ExtraCreditHoursRequestError);
      await expect(
        requestFor(audience.studentUserId, {
          id: audience.coordinatorIds[0]!,
          role: "coordinator",
        }),
      ).rejects.toThrow("Advisor access required.");
      await expect(
        service.createRequest(advisor(), {
          studentId: audience.studentUserId,
          courseCodes: ["CSEN 401"],
          requestedHours: 4,
        }),
      ).rejects.toThrow("must equal");
      expect(await ExtraHoursRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("rolls the request back when publishing fails", async () => {
      failPublishAfter(1, new Error("Simulated publish failure"));
      await expect(requestFor(audience.studentUserId)).rejects.toThrow("Simulated publish failure");
      expect(await ExtraHoursRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);
    });

    it("does not duplicate the request or notices when the transaction is retried", async () => {
      failPublishAfter(1, transientError());
      const created = await requestFor(audience.studentUserId);
      expect(await ExtraHoursRequest.countDocuments()).toBe(1);
      expect(
        await Notification.countDocuments({ eventId: extraHoursRequestedEventId(created.id) }),
      ).toBe(audience.coordinatorIds.length);
      expect(await Notification.countDocuments()).toBe(audience.coordinatorIds.length);
    });
  },
);
