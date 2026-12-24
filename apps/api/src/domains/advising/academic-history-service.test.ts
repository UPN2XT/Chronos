import { describe, expect, it, vi } from "vitest";
import { createAcademicHistoryService } from "./academic-history-service.js";
import type { getStudentProfile } from "../accounts/service.js";
import type { CourseView } from "../courses/contract.js";
import type { WeeklySchedule } from "../schedules/calendar-contract.js";

const studentId = "631000000000000000000001";
const profile = {
  studentId: "64-12345",
  major: "CS",
  currentSemester: 6,
  gpa: 2.1,
  assignedAdvisorId: null,
  currentAcademicTermId: "term",
  completedCourses: [{ courseCode: "CSEN 501", grade: "B" }],
} as unknown as NonNullable<Awaited<ReturnType<typeof getStudentProfile>>>;
const courses = [
  {
    code: "CSEN 501",
    name: "Algorithms",
    creditHours: 4,
    majors: ["CS"],
    prerequisites: [],
    offeringSeasons: ["winter"],
  },
  {
    code: "CSEN 601",
    name: "Networks",
    creditHours: 6,
    majors: ["CS"],
    prerequisites: ["CSEN 501"],
    offeringSeasons: ["spring"],
  },
  {
    code: "CSEN 701",
    name: "Advanced Networks",
    creditHours: 6,
    majors: ["CS"],
    prerequisites: ["CSEN 601"],
    offeringSeasons: ["winter"],
  },
  {
    code: "DMET 601",
    name: "Design",
    creditHours: 4,
    majors: ["DMET"],
    prerequisites: [],
    offeringSeasons: ["spring"],
  },
] as CourseView[];

function setup(availability: WeeklySchedule["availability"]) {
  const getSchedule = vi.fn(
    async () =>
      ({
        availability,
        student: {
          id: studentId,
          fullName: "Student",
          studentId: "64-12345",
          studentType: "advising-student",
        },
        schedule:
          availability === "available"
            ? {
                sessions: [
                  { courseCode: "CSEN 601" },
                  { courseCode: "CSEN 601" },
                  { courseCode: "CSEN 501" },
                ],
              }
            : null,
      }) as WeeklySchedule,
  );
  const getHistory = createAcademicHistoryService({
    getIdentity: async () => ({
      id: studentId,
      fullName: "Student",
      email: "student@student.chronos.example",
      role: "advising-student",
      active: true,
    }),
    getProfile: async () => profile,
    getAdvisor: async () => null,
    getCourses: async () => courses,
    getSchedule,
  });
  return { getHistory, getSchedule };
}

describe("academic history course progress", () => {
  it("excludes unreleased assignments from current courses and keeps explicit completion", async () => {
    const { getHistory, getSchedule } = setup("not-released");
    const history = await getHistory(studentId);
    expect(history?.currentCourses).toEqual([]);
    expect(history?.completedCourses).toEqual([
      { code: "CSEN 501", name: "Algorithms", creditHours: 4, grade: "B" },
    ]);
    expect(history?.student.completedHours).toBe(4);
    expect(history?.remainingCourses.map((course) => course.code)).toEqual([
      "CSEN 601",
      "CSEN 701",
    ]);
    expect(getSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: studentId, role: "advising-student" }),
      studentId,
    );
  });

  it("lists released current courses once and separates them from completed and remaining courses", async () => {
    const { getHistory } = setup("available");
    const history = await getHistory(studentId);
    expect(history?.currentCourses.map((course) => course.code)).toEqual(["CSEN 601"]);
    expect(history?.remainingCourses).toEqual([
      expect.objectContaining({
        code: "CSEN 701",
        prerequisites: ["CSEN 601"],
        offeringSeasons: ["winter"],
      }),
    ]);
  });

  it("does not load data for an invalid student id", async () => {
    const { getHistory, getSchedule } = setup("available");
    expect(await getHistory("invalid")).toBeNull();
    expect(getSchedule).not.toHaveBeenCalled();
  });
});
