import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudentFixture } from "../accounts/test-support.js";
import { termService } from "../terms/service.js";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createAdvisingDraftSchedule } from "./draft-schedule-creation.js";
import { saveAdvisingDraftSchedule, DraftScheduleSaveError } from "./draft-schedule-save.js";
import { ScheduleWorkflow, StudentSchedule } from "./model.js";
import { initScheduleFixtureModels } from "./test-support.js";
import { calendarService } from "./calendar-service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Save an advising student's incomplete schedule as a draft and continue editing it later",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it74_test_${randomUUID().replaceAll("-", "")}`;
    let academicTermId = "";
    let server: Server | undefined;
    let role = "advisor";

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      await initScheduleFixtureModels();
      const year = 2400 + Math.floor(Math.random() * 500);
      const term = await termService.createTerm({
        name: "Winter",
        academicYear: `${year}/${year + 1}`,
        season: "winter",
        startsAt: "2026-01-01T00:00:00Z",
        endsAt: "2026-04-30T00:00:00Z",
        teachingStartsAt: "2026-01-10T00:00:00Z",
        teachingEndsAt: "2026-04-20T00:00:00Z",
        advisingDeadline: "2026-01-05T00:00:00Z",
        swapDeadline: "2026-01-20T00:00:00Z",
      });
      academicTermId = term.id;
      const auth = {
        api: {
          getSession: async () =>
            role === "anonymous"
              ? null
              : {
                  user: {
                    id: `${role}-actor`,
                    name: role,
                    email: `${role}@chronos.example`,
                    role,
                    active: true,
                  },
                },
        },
      } as unknown as Auth;
      server = createApp(auth).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
    });

    afterAll(async () => {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });

    it("saves an advising student's incomplete schedule as draft and allows continuing later", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      // Initially create draft (revision 1)
      await createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentUserId);

      // Save incomplete draft as Advisor (revision 2)
      const saved = await saveAdvisingDraftSchedule(
        { id: "advisor-1", role: "advisor" },
        studentUserId,
        { expectedRevision: 1 },
      );

      expect(saved.availability).toBe("available");
      expect(saved.schedule?.stage).toBe("draft");
      expect(saved.schedule?.revision).toBe(2);
      expect(saved.schedule?.workflow.status).toBe("draft");
      expect(saved.schedule?.blockingIssues).toContain("No courses have been assigned.");

      // Check persisted StudentSchedule
      const persisted = await StudentSchedule.findOne({
        studentUserId,
        academicTermId,
      }).lean();
      expect(persisted?.revision).toBe(2);
      expect(persisted?.validation?.revision).toBe(2);
      expect(persisted?.validation?.checkedBy).toBe("advisor-1");

      // Check persisted ScheduleWorkflow actions
      const workflow = await ScheduleWorkflow.findOne({
        studentUserId,
        academicTermId,
      }).lean();
      expect(workflow?.actions.length).toBeGreaterThanOrEqual(2);
      const latestAction = workflow?.actions.at(-1);
      expect(latestAction?.action).toBe("draft");
      expect(latestAction?.revision).toBe(2);

      // Student viewing their own schedule cannot see incomplete draft
      const studentView = await calendarService.getWeeklySchedule(
        {
          id: studentUserId,
          role: "advising-student",
          name: "Student",
          email: "student@chronos.example",
        },
        studentUserId,
      );
      expect(studentView.availability).toBe("not-released");
      expect(studentView.schedule).toBeNull();

      // Coordinator continues editing later and saves again (revision 3)
      const continued = await saveAdvisingDraftSchedule(
        { id: "coordinator-1", role: "coordinator" },
        studentUserId,
        { expectedRevision: 2 },
      );
      expect(continued.schedule?.revision).toBe(3);
      expect(continued.schedule?.stage).toBe("draft");

      // Rejects stale revision conflict with 409
      await expect(
        saveAdvisingDraftSchedule(
          { id: "coordinator-1", role: "coordinator" },
          studentUserId,
          { expectedRevision: 2 }, // Expected 3, but sent stale 2
        ),
      ).rejects.toThrow(DraftScheduleSaveError);
    });

    it("HTTP route saves incomplete draft schedule", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      await createAdvisingDraftSchedule({ id: "advisor-actor", role: "advisor" }, studentUserId);

      role = "advisor";
      const port = (server!.address() as { port: number }).port;
      const res = await fetch(
        `http://127.0.0.1:${port}/api/schedules/students/${studentUserId}/draft`,
        {
          method: "PUT",
          headers: {
            origin: "http://localhost:5173",
            "content-type": "application/json",
          },
          body: JSON.stringify({ expectedRevision: 1 }),
        },
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.schedule.stage).toBe("draft");
      expect(data.schedule.revision).toBe(2);
      expect(data.schedule.blockingIssues).toContain("No courses have been assigned.");
    });
  },
);
