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
import { ScheduleWorkflow, StudentSchedule } from "./model.js";
import { initScheduleFixtureModels } from "./test-support.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Create an open draft schedule for an advising student",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_it62_test_${randomUUID().replaceAll("-", "")}`;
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

    it("creates an open draft schedule for an advising student as Advisor", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      const result = await createAdvisingDraftSchedule(
        { id: "advisor-1", role: "advisor" },
        studentUserId,
      );

      expect(result.availability).toBe("available");
      expect(result.schedule?.kind).toBe("advising");
      expect(result.schedule?.stage).toBe("draft");
      expect(result.schedule?.revision).toBe(1);
      expect(result.schedule?.workflow.status).toBe("draft");
      expect(result.schedule?.blockingIssues).toContain("No courses have been assigned.");
      expect(result.schedule?.sessions).toEqual([]);

      const persistedSchedule = await StudentSchedule.findOne({
        studentUserId,
        academicTermId,
      }).lean();
      expect(persistedSchedule).not.toBeNull();
      expect(persistedSchedule?.kind).toBe("advising");
      expect(persistedSchedule?.revision).toBe(1);
      expect(persistedSchedule?.assignments).toEqual([]);
      expect(persistedSchedule?.requiredCourseCodes).toEqual([]);

      const persistedWorkflow = await ScheduleWorkflow.findOne({
        studentUserId,
        academicTermId,
      }).lean();
      expect(persistedWorkflow).not.toBeNull();
      expect(persistedWorkflow?.actions).toHaveLength(1);
      expect(persistedWorkflow?.actions[0]?.action).toBe("draft");
      expect(persistedWorkflow?.actions[0]?.actorRole).toBe("advisor");
      expect(persistedWorkflow?.actions[0]?.actorUserId).toBe("advisor-1");
      expect(persistedWorkflow?.actions[0]?.revision).toBe(1);
    });

    it("creates an open draft schedule as Coordinator", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      const result = await createAdvisingDraftSchedule(
        { id: "coord-1", role: "coordinator" },
        studentUserId,
      );

      expect(result.availability).toBe("available");
      expect(result.schedule?.kind).toBe("advising");
      expect(result.schedule?.stage).toBe("draft");
      expect(result.schedule?.workflow.status).toBe("draft");
    });

    it("rejects creating a draft schedule if one already exists for the student", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      await createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentUserId);

      await expect(
        createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentUserId),
      ).rejects.toThrow(
        expect.objectContaining({
          status: 409,
          message: "A schedule already exists for this student in the current term.",
        }),
      );
    });

    it("rejects non-advising student targets and non-existent students", async () => {
      const normalStudentUserId = await createStudentFixture({
        name: `Normal Student ${randomUUID().slice(0, 8)}`,
        role: "normal-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      await expect(
        createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, normalStudentUserId),
      ).rejects.toThrow(
        expect.objectContaining({
          status: 400,
          message: "Only an advising student can have a draft schedule created.",
        }),
      );

      await expect(
        createAdvisingDraftSchedule(
          { id: "advisor-1", role: "advisor" },
          new mongoose.Types.ObjectId().toString(),
        ),
      ).rejects.toThrow(
        expect.objectContaining({
          status: 404,
          message: "Advising student not found.",
        }),
      );
    });

    it("creates draft schedule over HTTP endpoint", async () => {
      const studentUserId = await createStudentFixture({
        name: `Advising Student ${randomUUID().slice(0, 8)}`,
        role: "advising-student",
        major: "CS",
        currentAcademicTermId: academicTermId,
      });

      const port = (server!.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}/api/schedules/students`;

      role = "advisor";
      const response = await fetch(`${base}/${studentUserId}/draft`, {
        method: "POST",
        headers: { origin: "http://localhost:5173", "content-type": "application/json" },
      });

      expect(response.status).toBe(201);
      const json = await response.json();
      expect(json.availability).toBe("available");
      expect(json.schedule?.stage).toBe("draft");
      expect(json.schedule?.workflow.status).toBe("draft");
    });
  },
);
