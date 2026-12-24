import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { getOwnProfile } from "./service.js";
import { roles } from "./policy.js";
import * as schedules from "../schedules/service.js";

afterEach(() => vi.restoreAllMocks());
const account = {
  id: "student-1",
  name: "Student Name",
  email: "student@student.chronos.example",
  role: "advising-student" as const,
};

describe("own role-specific profiles", () => {
  it.each(roles.filter((role) => !role.endsWith("student")))(
    "returns only identity fields for %s",
    async (role) => {
      const find = vi.spyOn(StudentProfile, "findOne");
      const result = await getOwnProfile({ ...account, email: "staff@chronos.example", role });
      expect(result).toEqual({
        id: account.id,
        fullName: account.name,
        email: "staff@chronos.example",
        role,
        student: null,
      });
      expect(find).not.toHaveBeenCalled();
    },
  );
  it("queries only the session's student and current term, includes the assigned advisor", async () => {
    const profileQuery = {
      populate: vi.fn().mockReturnThis(),
      lean: async () => ({
        studentId: "64-12345",
        faculty: "MET",
        major: "CS",
        currentSemester: 5,
        academicStanding: "probation",
        assignedAdvisorId: { name: "Assigned Advisor", email: "advisor@chronos.example" },
        currentAcademicTermId: "term-1",
      }),
    };
    const find = vi
      .spyOn(StudentProfile, "findOne")
      .mockReturnValue(profileQuery as unknown as ReturnType<typeof StudentProfile.findOne>);
    const summary = vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
      status: "ready-for-student-review",
      blockingStep: null,
      updatedAt: "2026-09-30T09:00:00.000Z",
    });
    const result = await getOwnProfile(account);
    expect(find).toHaveBeenCalledWith({ userId: account.id });
    expect(profileQuery.populate).toHaveBeenCalledWith({
      path: "assignedAdvisorId",
      model: AccountIdentity,
      match: { role: "advisor", active: true, advisorMembershipActive: { $ne: false } },
      select: "name email -_id",
    });
    expect(summary).toHaveBeenCalledWith(account.id, account.role, "term-1");
    expect(result.student).toMatchObject({
      studentId: "64-12345",
      studentType: "advising-student",
      major: "CS",
      currentSemester: 5,
      academicStanding: "probation",
      assignedAdvisor: { fullName: "Assigned Advisor", email: "advisor@chronos.example" },
      schedule: {
        status: "ready-for-student-review",
        blockingStep: null,
        updatedAt: "2026-09-30T09:00:00.000Z",
      },
    });
  });
  it.each(["normal-student", "advising-student"] as const)(
    "handles legacy %s accounts without inventing academic data",
    async (role) => {
      vi.spyOn(StudentProfile, "findOne").mockReturnValue({
        lean: async () => null,
      } as unknown as ReturnType<typeof StudentProfile.findOne>);
      const summary = vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
        status: role === "normal-student" ? "not-assigned" : "not-started",
        blockingStep: null,
        updatedAt: null,
      });
      const result = await getOwnProfile({ ...account, role });
      expect(result.student).toMatchObject({
        studentType: role,
        studentId: null,
        assignedAdvisor: null,
        schedule: {
          status: role === "normal-student" ? "not-assigned" : "not-started",
          blockingStep: null,
          updatedAt: null,
        },
      });
      expect(summary).toHaveBeenCalledWith(account.id, role, null);
    },
  );
  it("validates provisioned academic fields", async () => {
    const profile = new StudentProfile({
      userId: "a",
      studentId: "invalid",
      faculty: "MET",
      currentSemester: 2.5,
      academicStanding: "made-up",
    });
    const error = await profile.validate().catch((failure: unknown) => failure);
    const errors = (error as { errors: Record<string, unknown> }).errors;
    expect(errors).toHaveProperty("studentId");
    expect(errors).toHaveProperty("currentSemester");
    expect(errors).toHaveProperty("academicStanding");
  });
});
