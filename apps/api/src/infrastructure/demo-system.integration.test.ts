import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth, type Auth } from "./auth.js";
import { findTaggedDemoUser, getTaggedDemoUsers, provisionDemoUsers } from "./demo-users.js";
import { provisionDemoSystem } from "./demo-system.js";
import { StudentProfile } from "../domains/accounts/model.js";
import { getOwnProfile, getAllStudents } from "../domains/accounts/service.js";
import { roles } from "../domains/accounts/contract.js";
import { Notification } from "../domains/notifications/model.js";
import { demoPaginationEventIds } from "../domains/notifications/demo-notifications.js";
import {
  studentNoticeDemoCoordinatorNoticeCount,
  studentNoticeDemoExampleCount,
} from "../domains/notifications/demo-student-notifications.js";
import {
  coordinatorNoticeAcceptedPlanNoticeCount,
  coordinatorNoticeDemoEventIds,
} from "../domains/notifications/demo-coordinator-notifications.js";
import { createNotificationService, notifications } from "../domains/notifications/service.js";
import { demoAdvisorNoticeNotificationTypes } from "../domains/notifications/demo-advisor-notifications.js";
import {
  demoUsers,
  demoSeedTag,
  demoEmail,
  financeStudentFixtures,
  legacyDemoEmails,
} from "./demo-fixtures.js";
import {
  StudentSchedule,
  ScheduleWorkflow,
  StandardScheduleTemplate,
} from "../domains/schedules/model.js";
import { CalendarConnection } from "../domains/calendar/model.js";
import { calendarService } from "../domains/schedules/calendar-service.js";
import { AcademicTerm } from "../domains/terms/model.js";
import { demoReminderTermId } from "../domains/terms/demo-terms.js";
import { sendAdvisingDeadlineReminders } from "../domains/notifications/deadline-reminders.js";
import { Course } from "../domains/courses/model.js";
import { CourseOffering } from "../domains/offerings/model.js";
import { weeklyScheduleSchema } from "../domains/schedules/calendar-contract.js";
import { CourseAttemptResult, StudentTermAttendance } from "../domains/transcripts/model.js";
import { createApp } from "../app.js";
import { assignAdvisingDraftCourseSlots } from "../domains/schedules/draft-course-assignment.js";

// Demo inbox examples are verified in advisor-notifications-demo.integration.test.ts.
const onlyAdvisorNotices = { type: { $in: [...demoAdvisorNoticeNotificationTypes] } };
const exceptAdvisorNotices = { type: { $nin: [...demoAdvisorNoticeNotificationTypes] } };
// Examples plus the live notice from the pending extra-hours fixture.
const coordinatorNoticeExampleCount =
  Object.keys(coordinatorNoticeDemoEventIds).length + studentNoticeDemoCoordinatorNoticeCount;

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "complete demo initialization",
  { timeout: 20000 },
  () => {
    const databaseName = `chronos_demo_test_${randomUUID().replaceAll("-", "")}`;
    let auth: Auth;
    beforeAll(async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "chronos-demo-integration-test-secret-at-least-32-characters",
      );
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      auth = createAuth(mongoose.connection, async () => {});
      await Promise.all([StudentProfile.init(), Notification.init()]);
    });
    beforeEach(async () => {
      const collections = await mongoose.connection.db!.collections();
      for (const collection of collections) await collection.deleteMany({});
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_demo_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
      }
    });

    it("initializes profiles and own inboxes for all five roles", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const inbox = createNotificationService();
      for (const role of roles) {
        const user = await findTaggedDemoUser(auth, role);
        expect(user).not.toBeNull();
        const profile = await getOwnProfile({ ...user!, role });
        expect(profile.role).toBe(role);
        // Welcome notice, the examples seeded for the demo advisor and one
        // Example per event type for the Coordinator.
        expect(await inbox.countOwnUnread(user!.id)).toBe(
          1 +
            (await Notification.countDocuments({
              recipientUserId: user!.id,
              ...onlyAdvisorNotices,
            })) +
            (role === "coordinator" ? coordinatorNoticeExampleCount : 0),
        );
        if (role.endsWith("student")) {
          expect(profile.student?.studentId).toMatch(/^64-1000[12]$/);
          expect(profile.student?.schedule.status).toBe(
            role === "normal-student" ? "schedule-assigned" : "ready-for-student-review",
          );
          if (role === "advising-student")
            expect(profile.student?.assignedAdvisor?.email).toBe("advisor@chronos.example");
        } else expect(profile.student).toBeNull();
      }
      expect(await StudentProfile.countDocuments()).toBe(
        demoUsers.filter((fixture) => fixture.role.endsWith("student")).length,
      );
      expect(await Notification.countDocuments(exceptAdvisorNotices)).toBe(
        demoUsers.length +
          demoPaginationEventIds.length +
          studentNoticeDemoExampleCount() +
          coordinatorNoticeExampleCount +
          coordinatorNoticeAcceptedPlanNoticeCount,
      );
      expect(
        await mongoose.connection
          .db!.collection("user")
          .countDocuments({ role: "advising-student" }),
      ).toBe(demoUsers.filter((fixture) => fixture.role === "advising-student").length);
      expect(
        await mongoose.connection.db!.collection("user").countDocuments({ role: "advisor" }),
      ).toBe(5);
      expect(await Course.countDocuments({ courseType: "elective" })).toBe(10);
      expect(await Course.countDocuments()).toBe(75);
      expect(await AcademicTerm.countDocuments()).toBe(6);
      // Includes the probation students (3 schedules, 6 transcript rows) and the
      // Reminder student (1 schedule).
      expect(await StudentSchedule.countDocuments()).toBe(19);
      expect(await StudentTermAttendance.countDocuments({ seedTag: demoSeedTag })).toBe(45);
      expect(await CourseAttemptResult.countDocuments({ seedTag: demoSeedTag })).toBe(38);
      const emptyYear = await AcademicTerm.findOne({ academicYear: "2024/2025", season: "winter" });
      const summer = await AcademicTerm.findOne({ academicYear: "2025/2026", season: "summer" });
      expect(emptyYear).not.toBeNull();
      expect(summer).not.toBeNull();
      expect(await CourseAttemptResult.countDocuments({ academicTermId: emptyYear!.id })).toBe(0);
      expect(await StudentTermAttendance.countDocuments({ academicTermId: summer!.id })).toBe(3);
      expect(await CourseAttemptResult.countDocuments({ academicTermId: summer!.id })).toBe(3);
      const summerOfferings = await CourseOffering.find({ academicTermId: summer!.id }).lean();
      expect(summerOfferings.map((offering) => offering.courseCode).sort()).toEqual([
        "CSEN 501",
        "MATH 501",
      ]);
      expect(
        summerOfferings.every(
          (offering) =>
            offering.seedTag === demoSeedTag && offering.published && offering.slots.length > 0,
        ),
      ).toBe(true);
      expect(await CourseAttemptResult.countDocuments({ courseCode: "DEMO-SUMMER 101" })).toBe(0);
      expect(await CourseAttemptResult.countDocuments({ courseCode: "DEMO-CSEN 299" })).toBe(0);
      const results = await CourseAttemptResult.find({ seedTag: demoSeedTag }).lean();
      const courseCodes = [...new Set(results.map((result) => result.courseCode))];
      expect(await Course.countDocuments({ code: { $in: courseCodes } })).toBe(courseCodes.length);
      const students = (await getTaggedDemoUsers(auth)).filter(
        ({ fixture }) => fixture.role === "advising-student",
      );
      const summerResults = await CourseAttemptResult.find({ academicTermId: summer!.id }).lean();
      expect(
        summerResults
          .map((result) => ({
            student: students.find(({ user }) => user.id === result.studentUserId)?.fixture.key,
            courseCode: result.courseCode,
            result: result.result,
            makeups: result.makeups,
          }))
          .sort((a, b) => a.student!.localeCompare(b.student!)),
      ).toEqual([
        { student: "advising-student-2", courseCode: "CSEN 501", result: "B", makeups: [] },
        { student: "advising-student-5", courseCode: "MATH 501", result: "B", makeups: [] },
        { student: "advising-student-6", courseCode: "MATH 501", result: "A", makeups: [] },
      ]);
      const winter = await AcademicTerm.findOne({ academicYear: "2025/2026", season: "winter" });
      for (const summerResult of summerResults) {
        const original = results.find(
          (result) =>
            result.studentUserId === summerResult.studentUserId &&
            result.academicTermId === winter!.id &&
            result.courseCode === summerResult.courseCode,
        );
        expect(original).toMatchObject({ result: "F", makeups: [] });
        expect(original!._id.toString()).not.toBe(summerResult._id.toString());
      }
      const signatures = students.map(({ user }) =>
        results
          .filter((result) => result.studentUserId === user.id)
          .map(
            (result) =>
              `${result.courseCode}:${result.result}:${result.makeups.map((makeup) => `${makeup.attempt}-${makeup.result}`).join(",")}`,
          )
          .sort()
          .join("|"),
      );
      // Twelve original varied transcripts plus the three probation students' own.
      expect(new Set(signatures).size).toBe(15);
    });

    it("migrates a tagged legacy bulk-finance email without replacing its account", async () => {
      const fixture = financeStudentFixtures[0]!;
      const oldEmail = legacyDemoEmails(fixture)[0]!;
      const context = await auth.$context;
      const legacy = await context.internalAdapter.createUser(
        {
          email: oldEmail,
          name: fixture.name,
          emailVerified: true,
          role: fixture.role,
          active: true,
          advisorMembershipActive: false,
          seedTag: demoSeedTag,
        },
        { method: "admin" },
      );

      await provisionDemoUsers(auth, "create", "DemoPassword123!", [fixture]);

      const current = await context.internalAdapter.findUserByEmail(demoEmail(fixture));
      expect(current?.user.id).toBe(legacy.id);
      expect(await context.internalAdapter.findUserByEmail(oldEmail)).toBeNull();
    });

    it("seeds Rana's editable draft and preserves its assignments on rerun", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const rana = await findTaggedDemoUser(auth, "advising-student-14");
      const coordinator = await findTaggedDemoUser(auth, "coordinator");
      expect(rana?.name).toBe("Rana Nabil");
      const profile = await StudentProfile.findOne({ userId: rana!.id }).lean();
      const schedule = (await StudentSchedule.find({ seedTag: demoSeedTag }).lean()).find(
        (record) =>
          record.studentUserId === rana!.id &&
          record.academicTermId === profile!.currentAcademicTermId,
      );
      const staff = {
        id: coordinator!.id,
        role: "coordinator",
        name: coordinator!.name,
        email: coordinator!.email,
      } as const;
      const initialView = await calendarService.getWeeklySchedule(staff, rana!.id);
      expect(initialView.schedule?.stage).toBe("draft");
      expect(schedule?.kind).toBe("advising");
      expect(schedule?.assignments.length).toBeGreaterThan(1);
      expect(schedule?.assignments.every((assignment) => assignment.slotIds.length === 0)).toBe(
        true,
      );
      expect(
        (await ScheduleWorkflow.findOne({ studentUserId: rana!.id }).lean())?.actions.at(-1)
          ?.action,
      ).toBe("draft");

      const offering = (await CourseOffering.find().lean()).find(
        (record) =>
          record.academicTermId === profile!.currentAcademicTermId &&
          record.courseCode === "CSEN 501",
      );
      expect(offering?.published).toBe(true);
      expect(new Set(offering?.slots.map((slot) => slot.component))).toEqual(
        new Set(["lecture", "tutorial", "lab"]),
      );
      expect(
        offering?.slots.every((slot) => slot.maximumCapacity > slot.assignedStudentCount),
      ).toBe(true);

      const assignedSlotIds = offering!.slots
        .filter((slot) => slot.groupNumber === "1")
        .map((slot) => slot.id);
      const initialAssignedCount = offering!.slots.find(
        (slot) => slot.id === assignedSlotIds[0],
      )!.assignedStudentCount;
      const result = await assignAdvisingDraftCourseSlots(staff, rana!.id, "CSEN 501", {
        expectedRevision: schedule!.revision,
        offeringRevision: offering!.revision,
        slotIds: assignedSlotIds,
      });
      expect(result.schedule?.revision).toBe(schedule!.revision + 1);
      const beforeRerun = await StudentSchedule.findById(schedule!._id).lean();
      await provisionDemoSystem(auth, "create", "DifferentPassword123!");
      const afterRerun = await StudentSchedule.findById(schedule!._id).lean();
      expect(afterRerun?.assignments).toEqual(beforeRerun?.assignments);
      const refreshedOffering = await CourseOffering.findById(offering!._id).lean();
      expect(
        refreshedOffering?.slots.find((slot) => slot.id === assignedSlotIds[0])
          ?.assignedStudentCount,
      ).toBe(initialAssignedCount + 1);
    }, 30_000);

    it("serves selectable years and original-term makeup results to students and any advisor", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const student = (await findTaggedDemoUser(auth, "advising-student"))!;
      const summerStudent = (await findTaggedDemoUser(auth, "advising-student-2"))!;
      const advisor = (await findTaggedDemoUser(auth, "advisor-5"))!;
      const normal = (await findTaggedDemoUser(auth, "normal-student"))!;
      const server: Server = createApp(auth).listen(0, "127.0.0.1");
      try {
        await new Promise<void>((resolve) => server.once("listening", resolve));
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        const signIn = async (email: string) => {
          const response = await fetch(`${base}/api/auth/sign-in/email`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
            body: JSON.stringify({ email, password: "DemoPassword123!" }),
          });
          expect(response.status).toBe(200);
          return response.headers
            .getSetCookie()
            .map((cookie) => cookie.split(";")[0])
            .join("; ");
        };
        const studentCookie = await signIn(student.email);
        const advisorCookie = await signIn(advisor.email);
        const read = (path: string, cookie: string) =>
          fetch(`${base}${path}`, { headers: { Cookie: cookie } });

        const ownYears = await read("/api/transcripts/me/academic-years", studentCookie);
        expect(ownYears.status).toBe(200);
        expect(await ownYears.json()).toEqual(["2025/2026", "2024/2025"]);
        const empty = await read("/api/transcripts/me?academicYear=2024%2F2025", studentCookie);
        expect(empty.status).toBe(200);
        expect((await empty.json()).courses).toEqual([]);

        const own = await read("/api/transcripts/me?academicYear=2025%2F2026", studentCookie);
        expect(own.status).toBe(200);
        const transcript = await own.json();
        expect(
          transcript.courses.map((course: { term: { season: string } }) => course.term.season),
        ).toEqual(["winter", "spring"]);
        expect(transcript.courses[0]).toMatchObject({
          courseCode: "MATH 501",
          courseName: "Mathematics V (Discrete Math)",
          creditHours: 4,
          result: "F",
          makeups: [
            { attempt: "first", result: "F" },
            { attempt: "second", examinationDate: "2026-09-10T09:00:00.000Z", result: "C" },
          ],
        });
        expect(transcript.courses[1]).toMatchObject({
          courseCode: "CSEN 601",
          courseName: "Computer System Architecture",
          creditHours: 6,
        });

        const advisorYears = await read(
          `/api/transcripts/students/${student.id}/academic-years`,
          advisorCookie,
        );
        expect(advisorYears.status).toBe(200);
        expect(await advisorYears.json()).toEqual(["2025/2026", "2024/2025"]);
        const advisorView = await read(
          `/api/transcripts/students/${student.id}?academicYear=2025%2F2026`,
          advisorCookie,
        );
        expect(advisorView.status).toBe(200);
        expect((await advisorView.json()).courses).toEqual(transcript.courses);
        const summerView = await read(
          `/api/transcripts/students/${summerStudent.id}?academicYear=2025%2F2026`,
          advisorCookie,
        );
        expect(summerView.status).toBe(200);
        const summerCourses = (await summerView.json()).courses;
        const databaseAttempts = summerCourses.filter(
          (course: { courseCode: string }) => course.courseCode === "CSEN 501",
        );
        expect(databaseAttempts).toMatchObject([
          { term: { season: "winter" }, result: "F", makeups: [] },
          {
            term: { season: "summer" },
            result: "B",
            makeups: [],
            courseName: "Data Base I",
            creditHours: 6,
          },
        ]);
        expect(databaseAttempts[0].id).not.toBe(databaseAttempts[1].id);
        expect(
          (await read(`/api/transcripts/students/${normal.id}/academic-years`, advisorCookie))
            .status,
        ).toBe(403);
        expect(
          (await read(`/api/transcripts/students/${normal.id}/academic-years`, studentCookie))
            .status,
        ).toBe(403);

        // Download displayed transcript as PDF; advising student only downloads own
        const ownPdf = await read(
          "/api/transcripts/me/pdf?academicYear=2025%2F2026",
          studentCookie,
        );
        expect(ownPdf.status).toBe(200);
        expect(ownPdf.headers.get("content-type")).toContain("application/pdf");
        const ownPdfBytes = Buffer.from(await ownPdf.arrayBuffer());
        expect(ownPdfBytes.toString("utf-8").startsWith("%PDF-1.4")).toBe(true);

        const advisorPdf = await read(
          `/api/transcripts/students/${student.id}/pdf?academicYear=2025%2F2026`,
          advisorCookie,
        );
        expect(advisorPdf.status).toBe(200);
        expect(advisorPdf.headers.get("content-type")).toContain("application/pdf");

        // Advising student cannot download another student's transcript
        const forbiddenPdf = await read(
          `/api/transcripts/students/${summerStudent.id}/pdf?academicYear=2025%2F2026`,
          studentCookie,
        );
        expect(forbiddenPdf.status).toBe(403);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("seeds an advising deadline reminder inside the window for the demo Advisor and Coordinator", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const student = (await findTaggedDemoUser(auth, "advising-student-18"))!;
      const advisor = (await findTaggedDemoUser(auth, "advisor"))!;
      const coordinator = (await findTaggedDemoUser(auth, "coordinator"))!;
      const profile = await StudentProfile.findOne({ userId: student.id }).lean();
      const term = await AcademicTerm.findById(demoReminderTermId).lean();
      expect(profile!.assignedAdvisorId).toBe(advisor.id);
      expect(profile!.currentAcademicTermId).toBe(demoReminderTermId);
      const untilDeadline = term!.advisingDeadline.getTime() - Date.now();
      expect(untilDeadline).toBeGreaterThan(0);
      expect(untilDeadline).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
      expect(
        await StudentSchedule.countDocuments({
          studentUserId: student.id,
          academicTermId: demoReminderTermId,
          kind: "advising",
        }),
      ).toBe(1);

      await sendAdvisingDeadlineReminders();
      const reminders = await Notification.find({ type: "advising.deadline-reminder" }).lean();
      expect(reminders.map((n) => n.recipientUserId).sort()).toEqual(
        [advisor.id, coordinator.id].sort(),
      );

      await provisionDemoSystem(auth, "delete");
      expect(await Notification.countDocuments({ type: "advising.deadline-reminder" })).toBe(0);
      expect(await AcademicTerm.findById(demoReminderTermId)).toBeNull();
    });

    it("preserves existing transcript records on rerun and removes only tagged records on cleanup", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const summer = (await AcademicTerm.findOne({ academicYear: "2025/2026", season: "summer" }))!;
      const winter = (await AcademicTerm.findOne({ academicYear: "2025/2026", season: "winter" }))!;
      const outside = await StudentTermAttendance.create({
        studentUserId: "outside-student",
        academicTermId: summer.id,
      });
      const outsideResult = await CourseAttemptResult.create({
        studentUserId: "outside-student",
        academicTermId: winter.id,
        courseCode: "MATH 501",
        result: "Recorded elsewhere",
      });
      const beforeAttendance = await StudentTermAttendance.find({ seedTag: demoSeedTag })
        .sort({ _id: 1 })
        .lean();
      const beforeResults = await CourseAttemptResult.find({ seedTag: demoSeedTag })
        .sort({ _id: 1 })
        .lean();
      const beforeSummerOfferings = await CourseOffering.find({
        academicTermId: summer.id,
        seedTag: demoSeedTag,
      })
        .sort({ _id: 1 })
        .lean();
      await provisionDemoSystem(auth, "create", "DifferentPassword123!");
      expect(
        await StudentTermAttendance.find({ seedTag: demoSeedTag }).sort({ _id: 1 }).lean(),
      ).toEqual(beforeAttendance);
      expect(
        await CourseAttemptResult.find({ seedTag: demoSeedTag }).sort({ _id: 1 }).lean(),
      ).toEqual(beforeResults);
      expect(
        await CourseOffering.find({ academicTermId: summer.id, seedTag: demoSeedTag })
          .sort({ _id: 1 })
          .lean(),
      ).toEqual(beforeSummerOfferings);

      await provisionDemoSystem(auth, "delete");
      await provisionDemoSystem(auth, "delete");
      expect(await StudentTermAttendance.countDocuments({ seedTag: demoSeedTag })).toBe(0);
      expect(await CourseAttemptResult.countDocuments({ seedTag: demoSeedTag })).toBe(0);
      expect(
        await CourseOffering.countDocuments({ academicTermId: summer.id, seedTag: demoSeedTag }),
      ).toBe(0);
      expect(await StudentTermAttendance.findById(outside.id)).not.toBeNull();
      expect(await CourseAttemptResult.findById(outsideResult.id)).not.toBeNull();
      expect(await AcademicTerm.findById(summer.id)).not.toBeNull();
      expect(await Course.findOne({ code: "MATH 501" })).not.toBeNull();
      expect(await AcademicTerm.countDocuments({ seedTag: demoSeedTag })).toBe(2);
    });

    it("migrates only the prior demo passing results that conflict with Summer retakes", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const winter = (await AcademicTerm.findOne({ academicYear: "2025/2026", season: "winter" }))!;
      for (const [key, courseCode, oldResult] of [
        ["advising-student-2", "CSEN 501", "C"],
        ["advising-student-5", "MATH 501", "C"],
        ["advising-student-6", "MATH 501", "D"],
      ] as const) {
        const student = (await findTaggedDemoUser(auth, key))!;
        await CourseAttemptResult.updateOne(
          { studentUserId: student.id, academicTermId: winter.id, courseCode },
          { $set: { result: oldResult } },
        );
      }
      await provisionDemoSystem(auth, "create", "DifferentPassword123!");
      for (const [key, courseCode] of [
        ["advising-student-2", "CSEN 501"],
        ["advising-student-5", "MATH 501"],
        ["advising-student-6", "MATH 501"],
      ] as const) {
        const student = (await findTaggedDemoUser(auth, key))!;
        expect(
          await CourseAttemptResult.findOne({
            studentUserId: student.id,
            academicTermId: winter.id,
            courseCode,
          }).lean(),
        ).toMatchObject({ result: "F", makeups: [] });
      }
    });

    it("retains a demo Summer offering needed by an untagged historical result", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const summer = (await AcademicTerm.findOne({ academicYear: "2025/2026", season: "summer" }))!;
      const outsideResult = await CourseAttemptResult.create({
        studentUserId: "outside-student",
        academicTermId: summer.id,
        courseCode: "MATH 501",
        result: "Recorded elsewhere",
      });

      await provisionDemoSystem(auth, "delete");
      expect(await CourseAttemptResult.findById(outsideResult.id)).not.toBeNull();
      expect(
        await CourseOffering.findOne({ academicTermId: summer.id, courseCode: "MATH 501" }),
      ).not.toBeNull();
      expect(
        await CourseOffering.findOne({ academicTermId: summer.id, courseCode: "CSEN 501" }),
      ).toBeNull();
      expect(await AcademicTerm.findById(summer.id)).not.toBeNull();
    });

    it("upgrades old uniform demo results without overwriting edited results", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const second = (await findTaggedDemoUser(auth, "advising-student-2"))!;
      const third = (await findTaggedDemoUser(auth, "advising-student-3"))!;
      const fourth = (await findTaggedDemoUser(auth, "advising-student-4"))!;
      const summer = (await AcademicTerm.findOne({ academicYear: "2025/2026", season: "summer" }))!;
      const oldWinter = await CourseAttemptResult.findOne({
        studentUserId: second.id,
        courseCode: "MATH 501",
      });
      const editedSpring = await CourseAttemptResult.findOne({
        studentUserId: third.id,
        courseCode: "CSEN 601",
      });
      expect(oldWinter).not.toBeNull();
      expect(editedSpring).not.toBeNull();
      await CourseAttemptResult.updateOne(
        { _id: oldWinter!._id },
        {
          $set: {
            result: "F",
            makeups: [
              { attempt: "first", examinationDate: new Date("2026-02-15T09:00:00Z"), result: "F" },
              { attempt: "second", examinationDate: new Date("2026-09-10T09:00:00Z"), result: "C" },
            ],
          },
        },
      );
      await CourseAttemptResult.updateOne(
        { _id: editedSpring!._id },
        { $set: { result: "Recorded correction" } },
      );
      await Course.create({
        code: "DEMO-SUMMER 101",
        name: "Demo Summer Study",
        creditHours: 4,
        courseType: "elective",
        faculty: "MET",
        majors: ["CS", "DMET"],
        recommendedSemesters: [5],
        offeringSeasons: ["summer"],
        seedTag: demoSeedTag,
      });
      await Course.create({
        code: "DEMO-CSEN 299",
        name: "Summer Software Project (Demo)",
        creditHours: 4,
        courseType: "elective",
        faculty: "MET",
        majors: ["CS", "DMET"],
        recommendedSemesters: [5],
        offeringSeasons: ["summer"],
        seedTag: demoSeedTag,
      });
      await StudentTermAttendance.create({
        studentUserId: third.id,
        academicTermId: summer.id,
        seedTag: demoSeedTag,
      });
      await StudentTermAttendance.create({
        studentUserId: fourth.id,
        academicTermId: summer.id,
        seedTag: demoSeedTag,
      });
      await CourseAttemptResult.create({
        studentUserId: third.id,
        academicTermId: summer.id,
        courseCode: "DEMO-SUMMER 101",
        result: "Pass",
        seedTag: demoSeedTag,
      });
      await CourseAttemptResult.create({
        studentUserId: fourth.id,
        academicTermId: summer.id,
        courseCode: "DEMO-CSEN 299",
        result: "B",
        seedTag: demoSeedTag,
      });

      await provisionDemoSystem(auth, "create", "DifferentPassword123!");
      expect(await CourseAttemptResult.findById(oldWinter!._id)).toMatchObject({
        result: "B",
        makeups: [],
      });
      expect(await CourseAttemptResult.findById(editedSpring!._id)).toMatchObject({
        result: "Recorded correction",
      });
      expect(
        await CourseAttemptResult.findOne({
          studentUserId: third.id,
          courseCode: "DEMO-SUMMER 101",
        }),
      ).toBeNull();
      expect(
        await StudentTermAttendance.findOne({
          studentUserId: third.id,
          academicTermId: summer.id,
        }),
      ).toBeNull();
      expect(await Course.findOne({ code: "DEMO-SUMMER 101" })).toBeNull();
      expect(await Course.findOne({ code: "DEMO-CSEN 299" })).toBeNull();
      expect(
        await StudentTermAttendance.findOne({
          studentUserId: fourth.id,
          academicTermId: summer.id,
        }),
      ).toBeNull();
      expect(
        await StudentTermAttendance.findOne({
          studentUserId: second.id,
          academicTermId: summer.id,
        }),
      ).not.toBeNull();
      expect(await CourseAttemptResult.countDocuments({ seedTag: demoSeedTag })).toBe(38);
    });

    it("searches students in the provisioned roster by ID, name, or email", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const all = await getAllStudents();
      expect(all).toHaveLength(
        demoUsers.filter((fixture) => fixture.role.endsWith("student")).length,
      );

      const byId = await getAllStudents({ search: "64-10001" });
      expect(byId).toHaveLength(1);
      expect(byId[0]?.studentType).toBe("normal-student");

      const byEmail = await getAllStudents({
        search: "advising-student@student.chronos.example",
      });
      expect(byEmail).toHaveLength(1);
      expect(byEmail[0]?.studentType).toBe("advising-student");

      const byName = await getAllStudents({ search: "Omar Ahmed" });
      expect(byName).toHaveLength(1);
      expect(byName[0]?.studentType).toBe("normal-student");
      expect(byName[0]?.fullName).toBe("Omar Ahmed");

      const bySalah = await getAllStudents({ search: "Salah" });
      expect(bySalah).toHaveLength(1);
      expect(bySalah[0]?.studentType).toBe("advising-student");
      expect(bySalah[0]?.fullName).toBe("Mohamed Salah");

      const noMatch = await getAllStudents({ search: "unknown.user" });
      expect(noMatch).toEqual([]);
    });

    it("updates names of existing tagged demo students if names in database were outdated", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      await mongoose.connection
        .db!.collection("user")
        .updateOne(
          { email: "normal-student@student.chronos.example" },
          { $set: { name: "Chronos normal student" } },
        );
      await mongoose.connection
        .db!.collection("user")
        .updateOne(
          { email: "advising-student@student.chronos.example" },
          { $set: { name: "Chronos advising student" } },
        );

      const outdatedRoster = await getAllStudents();
      expect(outdatedRoster.map((s) => s.fullName)).toContain("Chronos normal student");

      await provisionDemoSystem(auth, "create", "DemoPassword123!");

      const updatedRoster = await getAllStudents();
      const normal = updatedRoster.find((s) => s.studentType === "normal-student");
      const advising = updatedRoster.find((s) => s.studentType === "advising-student");
      expect(normal?.fullName).toBe("Omar Ahmed");
      expect(advising?.fullName).toBe("Mohamed Salah");
    });

    it("reruns without changing passwords, academic records, or read notifications", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const user = (await findTaggedDemoUser(auth, "normal-student"))!;
      const credentials = await mongoose.connection.db!.collection("account").find().toArray();
      await StudentProfile.updateOne({ userId: user.id }, { $set: { major: "DMET" } });
      const welcome = (await Notification.findOne({ recipientUserId: user.id }))!;
      await createNotificationService().markOwnRead(user.id, welcome.id);
      const readAt = (await Notification.findById(welcome.id))!.readAt;

      await provisionDemoSystem(auth, "create", "DifferentPassword123!");

      expect(await mongoose.connection.db!.collection("user").countDocuments()).toBe(
        demoUsers.length,
      );
      expect(await mongoose.connection.db!.collection("account").find().toArray()).toEqual(
        credentials,
      );
      expect(await StudentProfile.countDocuments()).toBe(
        demoUsers.filter((fixture) => fixture.role.endsWith("student")).length,
      );
      expect((await StudentProfile.findOne({ userId: user.id }))?.major).toBe("DMET");
      expect(await Notification.countDocuments(exceptAdvisorNotices)).toBe(
        demoUsers.length +
          demoPaginationEventIds.length +
          studentNoticeDemoExampleCount() +
          coordinatorNoticeExampleCount +
          coordinatorNoticeAcceptedPlanNoticeCount,
      );
      expect((await Notification.findById(welcome.id))?.readAt).toEqual(readAt);
    });

    it("preserves untagged users and unrelated academic records and notifications during cleanup", async () => {
      const context = await auth.$context;
      const realAdvisor = await context.internalAdapter.createUser(
        {
          email: "advisor@chronos.example",
          name: "Real Advisor",
          role: "advisor",
          active: true,
        },
        { method: "admin" },
      );
      const realStudent = await context.internalAdapter.createUser(
        {
          email: "real.student@student.chronos.example",
          name: "Real Student",
          role: "normal-student",
          active: true,
        },
        { method: "admin" },
      );
      await StudentProfile.create({
        userId: realStudent.id,
        studentId: "64-99999",
        faculty: "MET",
        major: "CS",
        currentSemester: 7,
        academicStanding: "good-academic-standing",
      });
      await notifications.publish({
        eventId: "unrelated-event",
        recipientUserId: realStudent.id,
        type: "account.updated",
        title: "Real update",
        body: "Keep this notification.",
        occurredAt: new Date().toISOString(),
      });

      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      expect(await Notification.countDocuments(exceptAdvisorNotices)).toBe(
        demoUsers.length +
          demoPaginationEventIds.length +
          studentNoticeDemoExampleCount() +
          coordinatorNoticeExampleCount +
          coordinatorNoticeAcceptedPlanNoticeCount,
      );
      const advising = (await findTaggedDemoUser(auth, "advising-student"))!;
      expect(
        (await getOwnProfile({ ...advising, role: "advising-student" })).student?.assignedAdvisor
          ?.email,
      ).not.toBe(realAdvisor.email);
      await provisionDemoSystem(auth, "delete");
      await provisionDemoSystem(auth, "delete");

      expect(await mongoose.connection.db!.collection("user").countDocuments()).toBe(2);
      expect(
        await mongoose.connection.db!.collection("user").findOne({ email: realAdvisor.email }),
      ).not.toBeNull();
      expect(await StudentProfile.countDocuments()).toBe(1);
      expect((await StudentProfile.findOne({ userId: realStudent.id }))?.currentSemester).toBe(7);
      expect(await Notification.countDocuments()).toBe(1);
      expect((await Notification.findOne())?.eventId).toBe("unrelated-event");
      expect(await StudentTermAttendance.countDocuments()).toBe(0);
      expect(await CourseAttemptResult.countDocuments()).toBe(0);
      expect(await AcademicTerm.countDocuments()).toBe(0);
    });

    it("exposes real weekly assignments and hides private, incomplete, reopened and stale drafts", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const expected = [
        "not-released",
        "available",
        "not-released",
        "not-released",
        "no-schedule",
        "not-released",
        "available",
        "not-released",
        "available",
        "available",
      ];
      for (let index = 0; index < 10; index++) {
        const user = (await findTaggedDemoUser(
          auth,
          index === 0 ? "advising-student" : `advising-student-${index + 1}`,
        ))!;
        const result = await calendarService.getWeeklySchedule(
          { ...user, role: "advising-student" },
          user.id,
        );
        expect(weeklyScheduleSchema.safeParse(result).success).toBe(true);
        expect(result.availability).toBe(expected[index]);
        if (result.availability !== "available") expect(result.schedule).toBeNull();
      }
      const normal = (await findTaggedDemoUser(auth, "normal-student"))!;
      const result = await calendarService.getWeeklySchedule(
        { ...normal, role: "normal-student" },
        normal.id,
      );
      expect(result.schedule?.stage).toBe("processed");
      expect(result.schedule?.sessions).toHaveLength(14);
      expect(result.schedule?.daysOff).toContain(5);
      const advisor = (await findTaggedDemoUser(auth, "advisor-5"))!;
      const incomplete = (await findTaggedDemoUser(auth, "advising-student-3"))!;
      const draft = await calendarService.getWeeklySchedule(
        { ...advisor, role: "advisor" },
        incomplete.id,
      );
      expect(draft.schedule?.stage).toBe("draft");
      expect(draft.schedule?.blockingIssues.length).toBeGreaterThan(0);
      expect(await calendarService.listStudents({ ...advisor, role: "advisor" })).toHaveLength(
        demoUsers.filter((fixture) => fixture.role === "advising-student").length,
      );
      await expect(
        calendarService.getWeeklySchedule({ ...advisor, role: "advisor" }, normal.id),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("preserves schedules, workflow history and exact assigned counts on initialization reruns", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const before = await StudentSchedule.find().sort({ _id: 1 }).lean();
      const workflows = await ScheduleWorkflow.find().sort({ _id: 1 }).lean();
      await provisionDemoSystem(auth, "create", "AnotherPassword123!");
      expect(await StudentSchedule.find().sort({ _id: 1 }).lean()).toEqual(before);
      expect(await ScheduleWorkflow.find().sort({ _id: 1 }).lean()).toEqual(workflows);
      for (const offering of await CourseOffering.find().lean()) {
        for (const slot of offering.slots) {
          const count = before.filter(
            (record) =>
              record.academicTermId === offering.academicTermId &&
              record.assignments.some(
                (a) => a.courseCode === offering.courseCode && a.slotIds.includes(slot.id),
              ),
          ).length;
          expect(slot.assignedStudentCount).toBe(count);
          expect(slot.maximumCapacity - slot.assignedStudentCount).toBe(40 - count);
        }
      }
    });

    it.each(["repair", "shared", "invalid", "untagged", "write failure"] as const)(
      "handles Omar's stale Calendar demo schedule: %s",
      async (scenario) => {
        await provisionDemoSystem(auth, "create", "DemoPassword123!");
        const omar = (await findTaggedDemoUser(auth, "normal-student"))!;
        const actor = { ...omar, role: "normal-student" as const };
        const filter = { studentUserId: omar.id };
        const schedule = (await StudentSchedule.findOne(filter).lean())!;
        const templateFilter = { _id: schedule.standardTemplateId! };
        await CalendarConnection.create({
          _id: omar.id,
          subject: "demo-test",
          calendarId: "test-calendar",
        });
        if (scenario === "shared") {
          await StudentSchedule.updateOne(
            { studentUserId: { $ne: omar.id } },
            { $set: { standardTemplateId: schedule.standardTemplateId } },
          );
        }
        if (scenario === "untagged")
          await StudentSchedule.updateOne(filter, { $unset: { seedTag: 1 } });
        const offeringFilter = {
          academicTermId: schedule.academicTermId,
          courseCode: { $in: ["CSEN 501", "CSEN 502"] },
        };
        await CourseOffering.updateMany(offeringFilter, { $inc: { revision: 1 } });
        if (scenario === "invalid") {
          await CourseOffering.updateOne(
            { ...offeringFilter, courseCode: "CSEN 501" },
            { $set: { published: false } },
          );
        }
        expect((await calendarService.getWeeklySchedule(actor, omar.id)).availability).toBe(
          "not-released",
        );

        const snapshot = async () => ({
          schedules: await StudentSchedule.find().sort({ _id: 1 }).lean(),
          workflows: await ScheduleWorkflow.find().sort({ _id: 1 }).lean(),
          templates: await StandardScheduleTemplate.find().sort({ _id: 1 }).lean(),
          connections: await CalendarConnection.find().sort({ _id: 1 }).lean(),
        });
        const before = await snapshot();
        const counts = async () =>
          (await CourseOffering.find().sort({ _id: 1 }).lean()).map((offering) =>
            offering.slots.map((slot) => slot.assignedStudentCount),
          );
        const beforeCounts = await counts();
        if (scenario === "write failure") {
          const failure = vi.spyOn(ScheduleWorkflow, "updateOne").mockImplementationOnce(() => {
            throw new Error("Simulated calendar repair failure");
          });
          try {
            await expect(provisionDemoSystem(auth, "create", "DemoPassword123!")).rejects.toThrow(
              "Simulated calendar repair failure",
            );
          } finally {
            failure.mockRestore();
          }
        } else {
          await provisionDemoSystem(auth, "create", "DemoPassword123!");
        }

        const after = await snapshot();
        expect(await counts()).toEqual(beforeCounts);
        if (scenario !== "repair") {
          expect(after).toEqual(before);
          return;
        }

        const weekly = await calendarService.getWeeklySchedule(actor, omar.id);
        expect(weekly.schedule).toMatchObject({ stage: "processed", blockingIssues: [] });
        expect(weekly.schedule?.sessions).toHaveLength(14);
        expect(after.connections).toEqual(before.connections);
        expect(after.schedules.filter((record) => record.studentUserId !== omar.id)).toEqual(
          before.schedules.filter((record) => record.studentUserId !== omar.id),
        );
        expect(after.workflows.filter((record) => record.studentUserId !== omar.id)).toEqual(
          before.workflows.filter((record) => record.studentUserId !== omar.id),
        );
        const repaired = await StudentSchedule.findOne(filter).lean();
        expect(repaired?.revision).toBe(schedule.revision + 1);
        expect(repaired?.groupNumber).toBe(schedule.groupNumber);
        expect(
          (await StandardScheduleTemplate.findOne(templateFilter).lean())?.assignments,
        ).toEqual(repaired?.assignments);
        expect((await ScheduleWorkflow.findOne(filter).lean())?.actions.slice(0, -1)).toEqual(
          before.workflows.find((record) => record.studentUserId === omar.id)?.actions,
        );
        await provisionDemoSystem(auth, "create", "DemoPassword123!");
        expect(await snapshot()).toEqual(after);
      },
    );

    it("rolls back schedule, workflow, template, term assignment and capacity changes together", async () => {
      const failure = vi.spyOn(ScheduleWorkflow, "create").mockImplementationOnce(async () => {
        throw new Error("Simulated workflow failure");
      });
      try {
        await expect(provisionDemoSystem(auth, "create", "DemoPassword123!")).rejects.toThrow(
          "Simulated workflow failure",
        );
        expect(await StudentSchedule.countDocuments()).toBe(0);
        expect(await ScheduleWorkflow.countDocuments()).toBe(0);
        expect(await StandardScheduleTemplate.countDocuments()).toBe(0);
        expect(await StudentProfile.countDocuments({ currentAcademicTermId: { $ne: null } })).toBe(
          0,
        );
        expect(
          (await CourseOffering.find().lean())
            .flatMap((o) => o.slots)
            .every((s) => s.assignedStudentCount === 0),
        ).toBe(true);
      } finally {
        failure.mockRestore();
      }
    });

    it("cleans up its schedule fixtures while preserving unrelated records and referenced demo offerings", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const demo = (await StudentSchedule.findOne({
        seedTag: demoSeedTag,
        "assignments.0": { $exists: true },
      }))!;
      const unrelated = await StudentSchedule.create({
        studentUserId: "unrelated-student",
        academicTermId: demo.academicTermId,
        kind: "advising",
        revision: 1,
        assignments: [demo.assignments[0]!.toObject()],
      });
      await provisionDemoSystem(auth, "delete");
      expect(await StudentSchedule.countDocuments()).toBe(1);
      expect(await StudentSchedule.findById(unrelated.id)).not.toBeNull();
      expect(await ScheduleWorkflow.countDocuments()).toBe(0);
      expect(await AcademicTerm.findById(unrelated.academicTermId)).not.toBeNull();
      expect(await Course.findOne({ code: unrelated.assignments[0]!.courseCode })).not.toBeNull();
      const offerings = await CourseOffering.find({
        academicTermId: unrelated.academicTermId,
      }).lean();
      expect(offerings).toHaveLength(7);
      expect(offerings.flatMap((o) => o.slots).some((s) => s.assignedStudentCount === 1)).toBe(
        true,
      );
      for (const offering of offerings)
        expect(await Course.findOne({ code: offering.courseCode })).not.toBeNull();
    });

    it("preserves foreign term references and stable IDs when an untagged demo email is occupied", async () => {
      const context = await auth.$context;
      const real = await context.internalAdapter.createUser(
        {
          email: "normal-student@student.chronos.example",
          name: "Real Student",
          role: "normal-student",
          active: true,
        },
        { method: "admin" },
      );
      await StudentProfile.create({
        userId: real.id,
        studentId: "64-10001",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "good-academic-standing",
        currentAcademicTermId: "foreign-term",
      });
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const advising = (await findTaggedDemoUser(auth, "advising-student"))!;
      expect((await StudentProfile.findOne({ userId: advising.id }))?.studentId).toBe("64-10002");
      await provisionDemoSystem(auth, "delete");
      expect((await StudentProfile.findOne({ userId: real.id }))?.currentAcademicTermId).toBe(
        "foreign-term",
      );
      expect(await mongoose.connection.db!.collection("user").countDocuments()).toBe(1);
    });

    it("retains terms used by unrelated offerings and the prerequisite chain of real courses", async () => {
      await provisionDemoSystem(auth, "create", "DemoPassword123!");
      const term = (await AcademicTerm.findOne())!;
      await Course.create({
        code: "REAL 900",
        name: "Real Course",
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [9],
        offeringSeasons: ["winter"],
        prerequisites: ["CSEN 301"],
      });
      await CourseOffering.create({
        academicTermId: term.id,
        courseCode: "REAL 900",
        published: false,
      });
      await provisionDemoSystem(auth, "delete");
      expect(await AcademicTerm.findById(term.id)).not.toBeNull();
      for (const code of ["REAL 900", "CSEN 301", "CSEN 202", "CSEN 102"])
        expect(await Course.findOne({ code })).not.toBeNull();
      expect(await CourseOffering.findOne({ courseCode: "REAL 900" })).not.toBeNull();
    });

    it("refuses production initialization before creating records", async () => {
      const original = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      try {
        await expect(provisionDemoSystem(auth, "create", "DemoPassword123!")).rejects.toThrow(
          "cannot run in production",
        );
        expect(await mongoose.connection.db!.collection("user").countDocuments()).toBe(0);
      } finally {
        if (original === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = original;
      }
    });
  },
);
