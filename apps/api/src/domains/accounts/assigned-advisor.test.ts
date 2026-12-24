import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { getOwnProfile } from "./profile-service.js";
import * as schedules from "../schedules/service.js";

afterEach(() => vi.restoreAllMocks());

describe("Assigned advisor contact", () => {
  const student = {
    id: "student-1",
    name: "Mariam Student",
    email: "mariam@student.chronos.example",
    role: "advising-student" as const,
  };
  const advisorId = "507f1f77bcf86cd799439011";

  function mockStudentProfile(assignedAdvisorId: string | null, advisorAvailable = true) {
    const profileQuery = {
      populate: vi.fn().mockReturnThis(),
      lean: async () => ({
        userId: student.id,
        studentId: "64-12345",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        assignedAdvisorId:
          assignedAdvisorId && advisorAvailable
            ? { name: "Dr. Salma Adel", email: "salma.adel@chronos.example" }
            : null,
        currentAcademicTermId: "term-1",
      }),
    };
    vi.spyOn(StudentProfile, "findOne").mockReturnValue({
      ...profileQuery,
    } as unknown as ReturnType<typeof StudentProfile.findOne>);
    vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
      status: "draft",
      blockingStep: null,
      updatedAt: null,
    });
    return profileQuery.populate;
  }

  it("returns only the assigned Advisor's name and university email", async () => {
    const populate = mockStudentProfile(advisorId);
    const findAdvisor = vi.spyOn(AccountIdentity, "findById");

    const profile = await getOwnProfile(student);

    expect(populate).toHaveBeenCalledWith({
      path: "assignedAdvisorId",
      model: AccountIdentity,
      match: {
        role: "advisor",
        active: true,
        advisorMembershipActive: { $ne: false },
      },
      select: "name email -_id",
    });
    expect(findAdvisor).not.toHaveBeenCalled();
    expect(profile.student?.assignedAdvisor).toEqual({
      fullName: "Dr. Salma Adel",
      email: "salma.adel@chronos.example",
    });
  });

  it("returns a null advisor when the advising student is not assigned", async () => {
    mockStudentProfile(null);
    const findAdvisor = vi.spyOn(AccountIdentity, "findById");

    const profile = await getOwnProfile(student);

    expect(profile.student?.assignedAdvisor).toBeNull();
    expect(findAdvisor).not.toHaveBeenCalled();
  });

  it("hides a removed advisor from the assigned advisor contact", async () => {
    const populate = mockStudentProfile(advisorId, false);

    const profile = await getOwnProfile(student);

    expect(populate).toHaveBeenCalledWith({
      path: "assignedAdvisorId",
      model: AccountIdentity,
      match: {
        role: "advisor",
        active: true,
        advisorMembershipActive: { $ne: false },
      },
      select: "name email -_id",
    });
    expect(profile.student?.assignedAdvisor).toBeNull();
  });

  it("does not read or expose an advisor for other account roles", async () => {
    const findProfile = vi.spyOn(StudentProfile, "findOne");
    const findAdvisor = vi.spyOn(AccountIdentity, "findById");

    const profile = await getOwnProfile({
      id: "advisor-1",
      name: "Dr. Salma Adel",
      email: "salma.adel@chronos.example",
      role: "advisor",
    });

    expect(profile.student).toBeNull();
    expect(findProfile).not.toHaveBeenCalled();
    expect(findAdvisor).not.toHaveBeenCalled();
  });
});
