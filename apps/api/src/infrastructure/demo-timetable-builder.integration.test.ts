import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { StudentProfile } from "../domains/accounts/model.js";
import { SchedulingPreferences } from "../domains/advising/preferences-model.js";
import { Course } from "../domains/courses/model.js";
import { Notification } from "../domains/notifications/model.js";
import { CourseOffering } from "../domains/offerings/model.js";
import { addAdvisingDraftCourse } from "../domains/schedules/draft-course-addition.js";
import { removeAdvisingDraftCourse } from "../domains/schedules/draft-course-removal.js";
import { ScheduleWorkflow, StudentSchedule } from "../domains/schedules/model.js";
import { markAdvisingScheduleReady } from "../domains/schedules/review-ready.js";
import {
  applyAdvisingTimetable,
  previewAdvisingTimetable,
} from "../domains/schedules/timetable-builder-service.js";
import { AcademicTerm } from "../domains/terms/model.js";
import { createAuth, type Auth } from "./auth.js";
import { provisionDemoSystem } from "./demo-system.js";
import { provisionDemoUsers } from "./demo-users.js";

const dbName = `chronos_builder_lifecycle_test_${randomUUID().replaceAll("-", "")}`;
const cliOptions = { includeTimetableBuilder: true };
const emails = {
  advisor: "builder-advisor@chronos.example",
  coordinator: "builder-coordinator@chronos.example",
  mariam: "builder-mariam@student.chronos.example",
};
const retiredEmail = "builder-omar@student.chronos.example";

describe.skipIf(!process.env.MONGODB_TEST_URI)("timetable builder demo lifecycle", () => {
  let auth: Auth;
  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("BETTER_AUTH_SECRET", randomUUID() + randomUUID());
    vi.stubEnv("CHRONOS_DEMO_MARKETPLACE_FIXTURES", "true");
    await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName });
    auth = createAuth(mongoose.connection, async () => {});
  });

  afterAll(async () => {
    try {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("seeds builder and standard accounts, preserves rehearsals on init, and removes and rebuilds the fixtures on reset", async () => {
    const password = randomUUID();
    await provisionDemoSystem(auth, "create", password, cliOptions);
    const signIn = (email: string, seedPassword = password) =>
      auth.api.signInEmail({ body: { email, password: seedPassword } });
    const [advisorLogin, coordinatorLogin, mariam] = await Promise.all([
      signIn(emails.advisor),
      signIn(emails.coordinator),
      signIn(emails.mariam),
    ]);
    expect(await signIn("advisor@chronos.example")).toMatchObject({
      user: { role: "advisor" },
    });
    expect(coordinatorLogin).toMatchObject({ user: { role: "coordinator" } });
    const advisor = { ...advisorLogin!.user, role: "advisor" as const };
    const coordinator = { ...coordinatorLogin!.user, role: "coordinator" as const };
    const mariamId = mariam!.user.id;
    const context = await auth.$context;
    expect(await context.internalAdapter.findUserByEmail(retiredEmail)).toBeNull();

    const baseline = await previewAdvisingTimetable(advisor, mariamId);
    if (baseline.status !== "ready") throw new Error(baseline.issues.join(" "));
    const { academicTermId } = baseline.apply;
    expect(baseline.sessions).toHaveLength(6);
    expect(baseline.movedSessions).toEqual([]);
    expect(await previewAdvisingTimetable(coordinator, mariamId)).toEqual(baseline);

    const withClash = await addAdvisingDraftCourse(
      advisor,
      mariamId,
      "CSEN 534",
      baseline.apply.expectedRevision,
    );
    expect(await previewAdvisingTimetable(coordinator, mariamId)).toEqual({
      status: "blocked",
      issues: [
        "CSEN 534 Software Engineering Lab (lab): available groups clash with CSEN 532 Database Systems (lab).",
      ],
    });
    const restored = await removeAdvisingDraftCourse(
      coordinator,
      mariamId,
      "CSEN 534",
      withClash.schedule!.revision,
    );
    await addAdvisingDraftCourse(coordinator, mariamId, "CSEN 535", restored.schedule!.revision);
    const alternate = await previewAdvisingTimetable(coordinator, mariamId);
    if (alternate.status !== "ready") throw new Error(alternate.issues.join(" "));
    expect(alternate.sessions).toHaveLength(7);
    expect(alternate.sessions.find(({ courseCode }) => courseCode === "CSEN 535")).toMatchObject({
      day: 1,
      groupNumber: "2",
      startTime: "12:00",
    });
    const withAlternatives = await removeAdvisingDraftCourse(
      coordinator,
      mariamId,
      "CSEN 535",
      alternate.apply.expectedRevision,
    );
    await addAdvisingDraftCourse(
      coordinator,
      mariamId,
      "CSEN 536",
      withAlternatives.schedule!.revision,
    );
    const preview = await previewAdvisingTimetable(coordinator, mariamId);
    if (preview.status !== "ready") throw new Error(preview.issues.join(" "));
    expect(preview.sessions).toHaveLength(7);
    expect(preview.sessions.find(({ courseCode }) => courseCode === "CSEN 536")).toMatchObject({
      day: 1,
      groupNumber: "3",
      startTime: "12:00",
    });
    expect(preview.preferences).toEqual([{ label: "Thursday off", met: true }]);
    expect(await previewAdvisingTimetable(advisor, mariamId)).toEqual(preview);
    const preferenceFilter = { studentUserId: mariamId, academicTermId };
    await SchedulingPreferences.updateOne(preferenceFilter, {
      $set: { preferences: [{ kind: "day", direction: "preferred", day: 4 }] },
    });
    expect(await previewAdvisingTimetable(advisor, mariamId)).toMatchObject({
      status: "ready",
      sessions: expect.arrayContaining([
        expect.objectContaining({ courseCode: "CSEN 536", day: 4, groupNumber: "2" }),
      ]),
      preferences: [{ label: "Prefer Thursday", met: true }],
    });
    await SchedulingPreferences.updateOne(preferenceFilter, {
      $set: { preferences: [{ kind: "day-off", day: 4 }] },
    });
    await applyAdvisingTimetable(coordinator, mariamId, preview.apply);
    await markAdvisingScheduleReady(coordinator, mariamId, preview.apply.expectedRevision + 1);
    const accountIds = [advisor.id, coordinator.id, mariamId];
    const unrelated = await Course.create({
      code: "KEEP 301",
      name: "Course outside the demo",
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["spring"],
    });
    const legacySchedule = await StudentSchedule.create({
      studentUserId: "legacy-student",
      academicTermId: "winter-2026",
      kind: "standard",
      revision: 1,
    });
    const newPassword = randomUUID();
    await provisionDemoSystem(auth, "create", newPassword, cliOptions);
    expect((await signIn(emails.mariam)).user.id).toBe(mariamId);
    expect(await StudentSchedule.findOne({ studentUserId: mariamId }).lean()).toMatchObject({
      revision: preview.apply.expectedRevision + 1,
    });
    expect(await ScheduleWorkflow.findOne({ studentUserId: mariamId }).lean()).toMatchObject({
      actions: expect.arrayContaining([
        expect.objectContaining({ action: "ready-for-student-review" }),
      ]),
    });
    expect(
      await CourseOffering.findOne({ academicTermId, courseCode: "CSEN 531" }).lean(),
    ).toMatchObject({
      slots: expect.arrayContaining([
        expect.objectContaining({ id: "tutorial-2", maximumCapacity: 2, assignedStudentCount: 1 }),
      ]),
    });
    expect(
      await Notification.countDocuments({
        recipientUserId: mariamId,
        type: "schedules.ready-for-review",
      }),
    ).toBe(1);

    await provisionDemoUsers(auth, "create", password, [
      { key: "builder-omar", role: "advising-student", name: "Omar Selim" },
    ]);
    expect(await context.internalAdapter.findUserByEmail(retiredEmail)).not.toBeNull();
    await provisionDemoSystem(auth, "delete", undefined, cliOptions);
    await provisionDemoSystem(auth, "delete", undefined, cliOptions);
    expect(await context.internalAdapter.findUserByEmail(emails.advisor)).toBeNull();
    expect(await context.internalAdapter.findUserByEmail(emails.coordinator)).toBeNull();
    expect(await context.internalAdapter.findUserByEmail(emails.mariam)).toBeNull();
    expect(await context.internalAdapter.findUserByEmail(retiredEmail)).toBeNull();
    expect(await StudentProfile.countDocuments({ userId: { $in: accountIds } })).toBe(0);
    expect(await ScheduleWorkflow.countDocuments({ academicTermId })).toBe(0);
    expect(await StudentSchedule.countDocuments({ academicTermId })).toBe(0);
    expect(await SchedulingPreferences.countDocuments({ academicTermId })).toBe(0);
    expect(await Notification.countDocuments({ recipientUserId: { $in: accountIds } })).toBe(0);
    expect(await CourseOffering.countDocuments({ academicTermId })).toBe(0);
    expect(await Course.countDocuments({ code: /^CSEN 53[1-6]$/ })).toBe(0);
    expect(await AcademicTerm.findById(academicTermId)).toBeNull();
    expect(await Course.exists({ _id: unrelated._id })).not.toBeNull();
    expect(await StudentSchedule.exists({ _id: legacySchedule._id })).not.toBeNull();

    await provisionDemoSystem(auth, "create", newPassword, cliOptions);
    expect(await context.internalAdapter.findUserByEmail(retiredEmail)).toBeNull();
    const fresh = await signIn(emails.mariam, newPassword);
    expect(fresh.user.id).not.toBe(mariamId);
    const freshAdvisor = await signIn(emails.advisor, newPassword);
    expect(
      await previewAdvisingTimetable({ ...freshAdvisor.user, role: "advisor" }, fresh.user.id),
    ).toMatchObject({ status: "ready", apply: { expectedRevision: 2 } });
  }, 60000);
});
