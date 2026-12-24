import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { createCoordinatorNoticeAudienceFixture } from "../accounts/coordinator-audience-test-support.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "./model.js";
import {
  mandatoryRemovalActionUrl,
  mandatoryRemovalRequestedEventId,
} from "./coordinator-notifications.js";
import { submitMandatoryCourseRemovalRequest } from "./service.js";
import { createAcademicCourseRecordFixture } from "./test-support.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Mandatory-course removal coordinator notifications",
  { timeout: 30_000 },
  () => {
    const databaseName = `chronos_it120_advising_test_${randomUUID().replaceAll("-", "")}`;
    let audience: Awaited<ReturnType<typeof createCoordinatorNoticeAudienceFixture>>;
    let server: Server;
    let base = "";

    async function post(callerId: string, body: Record<string, unknown>) {
      const response = await fetch(
        `${base}/api/advising/students/${audience.studentUserId}/mandatory-course-removal-requests`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-test-user": callerId },
          body: JSON.stringify(body),
        },
      );
      return response.status;
    }

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await Promise.all([
        Notification.init(),
        MandatoryCourseRemovalRequest.init(),
        AcademicCourseRecord.init(),
        StudentProfile.init(),
      ]);
      audience = await createCoordinatorNoticeAudienceFixture("Advising");
      await createAcademicCourseRecordFixture({
        studentUserId: audience.studentUserId,
        courseCode: "CSEN 401",
        status: "failed",
        courseName: "Theory of Computation",
      });
      const auth = {
        api: {
          getSession: async ({ headers }: { headers: Headers }) => {
            const user = await AccountIdentity.findById(headers.get("x-test-user")).lean();
            return user ? { user: { ...user, id: user._id.toString() } } : null;
          },
        },
      } as unknown as Auth;
      server = createApp(auth).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    });
    beforeEach(async () => {
      await Promise.all([
        Notification.deleteMany({}),
        MandatoryCourseRemovalRequest.deleteMany({}),
      ]);
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      try {
        if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_it120_advising_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    it("notifies every active coordinator exactly once and no one else", async () => {
      expect(
        await post(audience.advisorUserId, { courseCode: "csen 401", reason: "first-makeup" }),
      ).toBe(201);
      const request = (await MandatoryCourseRemovalRequest.findOne().lean())!;
      const items = await Notification.find().lean();
      expect(items.map((item) => item.recipientUserId).sort()).toEqual(
        [...audience.coordinatorIds].sort(),
      );
      for (const item of items) {
        expect(item).toMatchObject({
          eventId: mandatoryRemovalRequestedEventId(request._id.toString()),
          type: "advising.mandatory-removal-requested",
          actionUrl: mandatoryRemovalActionUrl(request._id.toString()),
          source: { area: "advising", entityId: request._id.toString() },
        });
        expect(item.body).toContain("Advising Advisor requested removing CSEN 401");
        expect(item.body).toContain("Reason: first-makeup eligibility.");
      }
    });

    it("publishes nothing for forbidden callers, invalid input or a duplicate pending request", async () => {
      expect(
        await post(audience.inactiveCoordinatorId, {
          courseCode: "CSEN 401",
          reason: "first-makeup",
        }),
      ).toBe(401);
      expect(
        await post(audience.coordinatorIds[0]!, { courseCode: "CSEN 401", reason: "first-makeup" }),
      ).toBe(403);
      expect(
        await post(audience.otherAdvisorUserId, { courseCode: "CSEN 401", reason: "first-makeup" }),
      ).toBe(403);
      expect(await post(audience.advisorUserId, { courseCode: "CSEN 401" })).toBe(400);
      await expect(
        submitMandatoryCourseRemovalRequest(audience.studentUserId, "CSEN 401", "not-a-reason"),
      ).rejects.toThrow("Invalid mandatory-course removal reason.");
      await expect(
        submitMandatoryCourseRemovalRequest(audience.studentUserId, "MATH 999", "first-makeup"),
      ).rejects.toThrow("not mandatory");
      expect(await MandatoryCourseRemovalRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);

      await submitMandatoryCourseRemovalRequest(
        audience.studentUserId,
        "CSEN 401",
        "first-makeup",
        audience.advisorUserId,
      );
      await expect(
        submitMandatoryCourseRemovalRequest(
          audience.studentUserId,
          "CSEN 401",
          "first-makeup",
          audience.advisorUserId,
        ),
      ).rejects.toThrow("already exists");
      expect(await MandatoryCourseRemovalRequest.countDocuments()).toBe(1);
      expect(await Notification.countDocuments()).toBe(audience.coordinatorIds.length);
    });

    it("rolls the request back when publishing fails", async () => {
      const original = notifications.publish.bind(notifications);
      let calls = 0;
      vi.spyOn(notifications, "publish").mockImplementation(async (event, options) => {
        calls += 1;
        if (calls === 2) throw new Error("Simulated publish failure");
        return original(event, options);
      });
      await expect(
        submitMandatoryCourseRemovalRequest(
          audience.studentUserId,
          "CSEN 401",
          "first-makeup",
          audience.advisorUserId,
        ),
      ).rejects.toThrow("Simulated publish failure");
      vi.restoreAllMocks();
      expect(await MandatoryCourseRemovalRequest.countDocuments()).toBe(0);
      expect(await Notification.countDocuments()).toBe(0);
    });
  },
);
