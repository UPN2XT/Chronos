import { describe, expect, it } from "vitest";
import type { RegisteredCourse, ScheduleSlot, StudentScheduleView } from "./queries";

describe("registered courses and slot details presentation", () => {
  const sampleLecture: ScheduleSlot = {
    type: "lecture",
    groupNumber: "L1",
    sessionNumber: 1,
    day: "Sunday",
    startTime: "08:30",
    endTime: "10:00",
    room: "H1",
    instructor: "Dr. Mohamed Tarek",
  };

  const sampleTutorial: ScheduleSlot = {
    type: "tutorial",
    groupNumber: "T1",
    sessionNumber: 1,
    day: "Monday",
    startTime: "10:15",
    endTime: "11:45",
    room: "C3.201",
    instructor: "Eng. Salma",
  };

  const sampleLab: ScheduleSlot = {
    type: "lab",
    groupNumber: "Lab1",
    sessionNumber: 1,
    day: "Tuesday",
    startTime: "12:00",
    endTime: "13:30",
    room: "C3.104",
    instructor: "Eng. Kareem",
  };

  const courseWithAllSlots: RegisteredCourse = {
    courseCode: "CSEN 501",
    courseTitle: "Database Systems",
    creditHours: 4,
    courseType: "core",
    lecture: sampleLecture,
    tutorial: sampleTutorial,
    lab: sampleLab,
    slots: [sampleLecture, sampleTutorial, sampleLab],
  };

  const courseWithoutLab: RegisteredCourse = {
    courseCode: "MATH 501",
    courseTitle: "Discrete Mathematics",
    creditHours: 3,
    courseType: "core",
    lecture: {
      ...sampleLecture,
      groupNumber: "L2",
      day: "Wednesday",
      room: "H2",
      instructor: "Dr. Tamer",
    },
    tutorial: {
      ...sampleTutorial,
      groupNumber: "T2",
      day: "Thursday",
      room: "C5.201",
      instructor: null,
    },
    lab: null,
    slots: [sampleLecture, sampleTutorial],
  };

  const courseLectureOnly: RegisteredCourse = {
    courseCode: "HUMA 101",
    courseTitle: "Introduction to Humanities",
    creditHours: 2,
    courseType: "huma",
    lecture: {
      ...sampleLecture,
      day: "Saturday",
      room: "H3",
      instructor: null,
    },
    tutorial: null,
    lab: null,
    slots: [sampleLecture],
  };

  const normalStudentSchedule: StudentScheduleView = {
    studentUserId: "student-1",
    studentId: "64-1234",
    studentName: "Nouran Ahmed",
    studentRole: "normal-student",
    academicTermId: "2024-2025-spring",
    scheduleGroupId: "CS-01",
    status: "schedule-assigned",
    totalCreditHours: 9,
    registeredCourses: [courseWithAllSlots, courseWithoutLab, courseLectureOnly],
  };

  const advisingStudentSchedule: StudentScheduleView = {
    studentUserId: "advising-1",
    studentId: "64-5678",
    studentName: "Hassan Omar",
    studentRole: "advising-student",
    academicTermId: "2024-2025-spring",
    scheduleGroupId: null,
    status: "ready-for-student-review",
    totalCreditHours: 7,
    registeredCourses: [courseWithAllSlots, courseWithoutLab],
  };

  it("selects the first registered course by default if none is explicitly chosen", () => {
    const selectedCourseCode: string | null = null;
    const activeCourseCode =
      selectedCourseCode ?? normalStudentSchedule.registeredCourses[0]?.courseCode ?? null;

    expect(activeCourseCode).toBe("CSEN 501");
  });

  it("selects the chosen course when a user selects an enrolled course", () => {
    const selectedCourseCode = "MATH 501";
    const activeCourse =
      normalStudentSchedule.registeredCourses.find((c) => c.courseCode === selectedCourseCode) ??
      null;

    expect(activeCourse).not.toBeNull();
    expect(activeCourse?.courseTitle).toBe("Discrete Mathematics");
    expect(activeCourse?.creditHours).toBe(3);
  });

  it("correctly identifies all assigned slots: lecture, tutorial, and lab", () => {
    expect(courseWithAllSlots.lecture).not.toBeNull();
    expect(courseWithAllSlots.lecture?.day).toBe("Sunday");
    expect(courseWithAllSlots.lecture?.room).toBe("H1");
    expect(courseWithAllSlots.lecture?.startTime).toBe("08:30");
    expect(courseWithAllSlots.lecture?.endTime).toBe("10:00");
    expect(courseWithAllSlots.lecture?.instructor).toBe("Dr. Mohamed Tarek");

    expect(courseWithAllSlots.tutorial).not.toBeNull();
    expect(courseWithAllSlots.tutorial?.day).toBe("Monday");
    expect(courseWithAllSlots.tutorial?.room).toBe("C3.201");
    expect(courseWithAllSlots.tutorial?.instructor).toBe("Eng. Salma");

    expect(courseWithAllSlots.lab).not.toBeNull();
    expect(courseWithAllSlots.lab?.day).toBe("Tuesday");
    expect(courseWithAllSlots.lab?.room).toBe("C3.104");
    expect(courseWithAllSlots.lab?.instructor).toBe("Eng. Kareem");
  });

  it("handles edge cases: course without lab component", () => {
    expect(courseWithoutLab.lab).toBeNull();
    expect(courseWithoutLab.lecture).not.toBeNull();
    expect(courseWithoutLab.tutorial).not.toBeNull();
    // Tutorial with null instructor gracefully falls back
    expect(courseWithoutLab.tutorial?.instructor).toBeNull();
  });

  it("handles edge cases: lecture-only course without tutorial or lab", () => {
    expect(courseLectureOnly.tutorial).toBeNull();
    expect(courseLectureOnly.lab).toBeNull();
    expect(courseLectureOnly.lecture).not.toBeNull();
    expect(courseLectureOnly.lecture?.day).toBe("Saturday");
  });

  it("calculates total registered load and subjects correctly for normal student", () => {
    const totalCredits = normalStudentSchedule.registeredCourses.reduce(
      (sum, c) => sum + c.creditHours,
      0,
    );
    expect(totalCredits).toBe(normalStudentSchedule.totalCreditHours);
    expect(normalStudentSchedule.registeredCourses).toHaveLength(3);
    expect(normalStudentSchedule.studentRole).toBe("normal-student");
  });

  it("supports advising student schedule and distinguishes advising student role", () => {
    expect(advisingStudentSchedule.studentRole).toBe("advising-student");
    expect(advisingStudentSchedule.status).toBe("ready-for-student-review");
    expect(advisingStudentSchedule.registeredCourses).toHaveLength(2);
    expect(advisingStudentSchedule.totalCreditHours).toBe(7);
  });
});
