import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { Course } from "../courses/model.js";
import { StudentProfile } from "./model.js";
import { AcademicTerm } from "../terms/model.js";
import { CourseOffering } from "../offerings/model.js";
import { getEligibleCourses } from "./service.js";

describe("Eligible Courses", () => {
  let mongoServer: MongoMemoryServer;

  beforeEach(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    await Course.deleteMany({});
    await StudentProfile.deleteMany({});
    await AcademicTerm.deleteMany({});
    await CourseOffering.deleteMany({});
  }, 30000);

  afterEach(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  async function setupTerm(season: "winter" | "spring" | "summer") {
    return await AcademicTerm.create({
      name: `${season} Term`,
      academicYear: "2025-2026",
      season,
      startsAt: new Date(),
      endsAt: new Date(),
      teachingStartsAt: new Date(),
      teachingEndsAt: new Date(),
      advisingDeadline: new Date(),
      swapDeadline: new Date(),
    });
  }

  it("should filter courses based on eligibility rules", async () => {
    const term = await setupTerm("spring");

    await StudentProfile.create({
      userId: "student1",
      studentId: "64-12345",
      faculty: "MET",
      major: "CS",
      currentSemester: 3,
      academicStanding: "good-academic-standing",
      completedCourses: [{ courseCode: "CSEN101", grade: "A" }],
    });

    await Course.insertMany([
      {
        code: "CSEN101",
        name: "Intro",
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [1],
        offeringSeasons: ["spring"],
        prerequisites: [],
      },
      {
        code: "CSEN201",
        name: "DS",
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [3],
        offeringSeasons: ["spring"],
        prerequisites: ["CSEN101"],
      },
      {
        code: "CSEN301",
        name: "Algo",
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["spring"],
        prerequisites: ["CSEN201"],
      },
      {
        code: "MATH101",
        name: "Math",
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [1],
        offeringSeasons: ["winter"],
        prerequisites: [],
      },
    ]);

    await CourseOffering.create({
      academicTermId: term._id.toString(),
      courseCode: "CSEN201",
      published: true,
      eligibleGroups: [{ major: "CS", semester: 3 }],
      slots: [],
    });

    const eligible = await getEligibleCourses("student1", term._id.toString());
    expect(eligible).toHaveLength(1);
    expect(eligible[0]?.code).toBe("CSEN201");
  });

  it("should handle student with no completed courses", async () => {
    const term = await setupTerm("spring");

    await StudentProfile.create({
      userId: "student_new",
      studentId: "64-00000",
      faculty: "MET",
      major: "CS",
      currentSemester: 1,
      academicStanding: "good-academic-standing",
      completedCourses: [],
    });

    await Course.create({
      code: "CSEN101",
      name: "Intro",
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [1],
      offeringSeasons: ["spring"],
      prerequisites: [],
    });

    await CourseOffering.create({
      academicTermId: term._id.toString(),
      courseCode: "CSEN101",
      published: true,
      eligibleGroups: [{ major: "CS", semester: 1 }],
      slots: [],
    });

    const eligible = await getEligibleCourses("student_new", term._id.toString());
    expect(eligible).toHaveLength(1);
    expect(eligible[0]?.code).toBe("CSEN101");
  });

  it("should exclude courses with multiple unmet prerequisites", async () => {
    const term = await setupTerm("spring");

    await StudentProfile.create({
      userId: "student_partial",
      studentId: "64-11111",
      faculty: "MET",
      major: "CS",
      currentSemester: 5,
      academicStanding: "good-academic-standing",
      completedCourses: [{ courseCode: "CSEN101", grade: "A" }],
    });

    await Course.create({
      code: "CSEN501",
      name: "Advanced",
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [5],
      offeringSeasons: ["spring"],
      prerequisites: ["CSEN101", "CSEN201"],
    });

    await CourseOffering.create({
      academicTermId: term._id.toString(),
      courseCode: "CSEN501",
      published: true,
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots: [],
    });

    const eligible = await getEligibleCourses("student_partial", term._id.toString());
    expect(eligible).toHaveLength(0);
  });

  it("should exclude courses where offering does not match major or semester", async () => {
    const term = await setupTerm("spring");

    await StudentProfile.create({
      userId: "student_wrong",
      studentId: "64-22222",
      faculty: "MET",
      major: "CS",
      currentSemester: 3,
      academicStanding: "good-academic-standing",
      completedCourses: [],
    });

    await Course.create({
      code: "CSEN201",
      name: "DS",
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [3],
      offeringSeasons: ["spring"],
      prerequisites: [],
    });

    await CourseOffering.create({
      academicTermId: term._id.toString(),
      courseCode: "CSEN201",
      published: true,
      eligibleGroups: [{ major: "DMET", semester: 3 }],
      slots: [],
    });

    const eligible = await getEligibleCourses("student_wrong", term._id.toString());
    expect(eligible).toHaveLength(0);
  });

  it("should return empty list if no courses match any criteria", async () => {
    const term = await setupTerm("winter");

    await StudentProfile.create({
      userId: "student_none",
      studentId: "64-33333",
      faculty: "MET",
      major: "CS",
      currentSemester: 1,
      academicStanding: "good-academic-standing",
      completedCourses: [],
    });

    await Course.create({
      code: "CSEN101",
      name: "Intro",
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [1],
      offeringSeasons: ["spring"],
      prerequisites: [],
    });

    const eligible = await getEligibleCourses("student_none", term._id.toString());
    expect(eligible).toHaveLength(0);
  });
});
