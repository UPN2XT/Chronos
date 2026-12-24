import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { AcademicTerm } from "../terms/model.js";
import { Course } from "../courses/model.js";
import { CourseAttemptResult, StudentTermAttendance } from "./model.js";
import { transcriptService } from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("transcript persistence", () => {
  const databaseName = `chronos_transcript_test_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
    });
    await Promise.all([
      StudentProfile.init(),
      AcademicTerm.init(),
      Course.init(),
      StudentTermAttendance.init(),
      CourseAttemptResult.init(),
    ]);
  });
  afterAll(async () => {
    try {
      if (mongoose.connection.readyState === 1) {
        if (
          mongoose.connection.name !== databaseName ||
          !/^chronos_transcript_test_[a-f\d]{32}$/.test(mongoose.connection.name)
        )
          throw new Error("Refusing to remove a non-test database.");
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
    }
  });

  it("uses verified attendance and the original term when loading recorded results", async () => {
    const user = await AccountIdentity.create({
      name: "Test Student",
      email: "test@student.chronos.example",
      role: "advising-student",
      active: true,
    });
    const studentUserId = user._id.toString();
    await StudentProfile.create({
      userId: studentUserId,
      studentId: "64-10001",
      faculty: "MET",
      currentSemester: 5,
      academicStanding: "good-academic-standing",
    });
    const termFields = {
      startsAt: new Date("2026-09-01T00:00:00Z"),
      endsAt: new Date("2027-01-01T00:00:00Z"),
      teachingStartsAt: new Date("2026-09-01T00:00:00Z"),
      teachingEndsAt: new Date("2026-12-01T00:00:00Z"),
      advisingDeadline: new Date("2026-10-01T00:00:00Z"),
      swapDeadline: new Date("2026-10-01T00:00:00Z"),
    };
    const winter = await AcademicTerm.create({
      ...termFields,
      name: "Winter 2026",
      academicYear: "2026/2027",
      season: "winter",
    });
    const later = await AcademicTerm.create({
      ...termFields,
      name: "Winter 2027",
      academicYear: "2027/2028",
      season: "winter",
    });
    await Course.create({
      code: "CSEN 501",
      name: "Algorithms",
      creditHours: 4,
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["winter"],
    });
    await CourseAttemptResult.create({
      studentUserId,
      academicTermId: winter._id.toString(),
      courseCode: "CSEN 501",
      result: "F",
      makeups: [
        { attempt: "first", examinationDate: new Date("2027-09-01T09:00:00Z"), result: "C" },
      ],
    });
    const caller = {
      id: studentUserId,
      name: user.name!,
      email: user.email!,
      role: "advising-student" as const,
    };
    expect(await transcriptService.listAcademicYears(caller, studentUserId)).toEqual([]);
    await StudentTermAttendance.create({ studentUserId, academicTermId: winter._id.toString() });
    await StudentTermAttendance.create({ studentUserId, academicTermId: later._id.toString() });
    expect(await transcriptService.listAcademicYears(caller, studentUserId)).toEqual([
      "2027/2028",
      "2026/2027",
    ]);
    const originalYear = await transcriptService.getTranscript(caller, studentUserId, "2026/2027");
    expect(originalYear.courses).toMatchObject([
      {
        courseCode: "CSEN 501",
        courseName: "Algorithms",
        result: "F",
        makeups: [{ attempt: "first", examinationDate: "2027-09-01T09:00:00.000Z", result: "C" }],
      },
    ]);
    expect(
      (await transcriptService.getTranscript(caller, studentUserId, "2027/2028")).courses,
    ).toEqual([]);
  });
});
