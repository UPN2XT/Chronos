import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { getStudentDetails } from "./service.js";
import * as schedules from "../schedules/service.js";

afterEach(() => vi.restoreAllMocks());
describe("getStudentDetails student inspector", () => {
  const studentObjectId = "507f1f77bcf86cd799439011";
  const advisorObjectId = "507f1f77bcf86cd799439099";

  it("returns complete student details by user ObjectId", async () => {
    vi.spyOn(AccountIdentity, "findById").mockImplementation(((id: unknown) => {
      const idStr = id?.toString();
      const makeDoc = (data: unknown) => ({
        select: vi.fn().mockReturnValue({ lean: async () => data }),
        lean: async () => data,
      });
      if (idStr === studentObjectId) {
        return makeDoc({
          _id: { toString: () => studentObjectId },
          name: "Mariam El-Sayed",
          email: "mariam.elsayed@student.chronos.example",
          role: "advising-student",
          active: false,
        });
      }
      if (idStr === advisorObjectId) {
        return makeDoc({
          _id: { toString: () => advisorObjectId },
          name: "Dr. Tamer",
          email: "tamer.advisor@chronos.example",
          role: "advisor",
          active: true,
          advisorMembershipActive: true,
        });
      }
      return makeDoc(null);
    }) as unknown as typeof AccountIdentity.findById);

    vi.spyOn(StudentProfile, "findOne").mockReturnValue({
      lean: async () => ({
        userId: studentObjectId,
        studentId: "64-15201",
        faculty: "Media Engineering and Technology",
        major: "CS",
        currentSemester: 6,
        academicStanding: "probation",
        gpa: 3.94,
        studyGroup: "CS-G12",
        enrollmentStatus: "active",
        assignedAdvisorId: advisorObjectId,
        advisingReasons: ["Academic Probation (GPA 3.94)"],
        currentAcademicTermId: "term-2026-fall",
      }),
    } as unknown as ReturnType<typeof StudentProfile.findOne>);

    vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
      status: "ready-for-student-review",
      blockingStep: null,
      updatedAt: "2026-09-30T12:00:00.000Z",
    });

    const details = await getStudentDetails(studentObjectId);

    expect(details).toEqual({
      id: studentObjectId,
      fullName: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      studentType: "advising-student",
      studentId: "64-15201",
      accountStatus: "inactive",
      faculty: "Media Engineering and Technology",
      major: "CS",
      currentSemester: 6,
      academicStanding: "probation",
      gpa: 3.94,
      creditHourAllowance: { standardHours: 30, allowedHours: 23, reductionPercent: 25 },
      bachelorProjectEligibility: expect.objectContaining({
        eligible: false,
        englishComplete: false,
        failedCourses: [],
        missingCourses: expect.any(Array),
      }),
      studyGroup: "CS-G12",
      enrollmentStatus: "active",
      assignedAdvisor: {
        id: advisorObjectId,
        fullName: "Dr. Tamer",
        email: "tamer.advisor@chronos.example",
      },
      advisingReasons: ["Academic Probation (GPA 3.94)"],
      schedule: {
        status: "ready-for-student-review",
        blockingStep: null,
        updatedAt: "2026-09-30T12:00:00.000Z",
      },
    });
  });

  it("returns student details by student ID (e.g. 64-15201)", async () => {
    vi.spyOn(StudentProfile, "findOne").mockImplementation(((query: unknown) => {
      const q = query as { studentId?: string };
      if (q?.studentId === "64-15201") {
        return {
          lean: async () => ({
            userId: studentObjectId,
            studentId: "64-15201",
            faculty: "MET",
            major: "CS",
            currentSemester: 6,
            academicStanding: "good-academic-standing",
            gpa: 3.4,
            studyGroup: null,
            enrollmentStatus: "active",
            assignedAdvisorId: null,
            advisingReasons: [],
            currentAcademicTermId: null,
          }),
        };
      }
      return { lean: async () => null };
    }) as unknown as typeof StudentProfile.findOne);

    vi.spyOn(AccountIdentity, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: async () => ({
          _id: { toString: () => studentObjectId },
          name: "Mariam El-Sayed",
          email: "mariam.elsayed@student.chronos.example",
          role: "normal-student",
          active: true,
        }),
      }),
      lean: async () => ({
        _id: { toString: () => studentObjectId },
        name: "Mariam El-Sayed",
        email: "mariam.elsayed@student.chronos.example",
        role: "normal-student",
        active: true,
      }),
    } as unknown as ReturnType<typeof AccountIdentity.findById>);

    vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
      status: "schedule-assigned",
      blockingStep: null,
      updatedAt: null,
    });

    const details = await getStudentDetails("64-15201");
    expect(details).not.toBeNull();
    expect(details?.fullName).toBe("Mariam El-Sayed");
    expect(details?.studentId).toBe("64-15201");
    expect(details?.accountStatus).toBe("active");
    expect(details?.assignedAdvisor).toBeNull();
  });

  it("returns null if student is not found", async () => {
    vi.spyOn(AccountIdentity, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({ lean: async () => null }),
      lean: async () => null,
    } as unknown as ReturnType<typeof AccountIdentity.findById>);
    vi.spyOn(StudentProfile, "findOne").mockReturnValue({
      lean: async () => null,
    } as unknown as ReturnType<typeof StudentProfile.findOne>);

    const details = await getStudentDetails("nonexistent");
    expect(details).toBeNull();
  });

  it("returns null if requested user is not a student (e.g. staff)", async () => {
    vi.spyOn(AccountIdentity, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: async () => ({
          _id: { toString: () => studentObjectId },
          name: "Dr. Advisor",
          email: "advisor@chronos.example",
          role: "advisor",
        }),
      }),
      lean: async () => ({
        _id: { toString: () => studentObjectId },
        name: "Dr. Advisor",
        email: "advisor@chronos.example",
        role: "advisor",
      }),
    } as unknown as ReturnType<typeof AccountIdentity.findById>);
    vi.spyOn(StudentProfile, "findOne").mockReturnValue({
      lean: async () => null,
    } as unknown as ReturnType<typeof StudentProfile.findOne>);

    const details = await getStudentDetails(studentObjectId);
    expect(details).toBeNull();
  });
});
