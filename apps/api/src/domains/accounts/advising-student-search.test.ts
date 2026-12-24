import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { searchAdvisingStudents } from "./roster-service.js";
import * as schedules from "../schedules/service.js";

afterEach(() => vi.restoreAllMocks());

describe("Advising student search", () => {
  const studentId = "507f1f77bcf86cd799439001";

  function mockRosterSearch(searchMatch: "identity" | "student-id" | "none") {
    const profile = {
      userId: studentId,
      studentId: "64-12345",
      faculty: "MET",
      major: "CS",
      currentSemester: 6,
      academicStanding: "probation",
      assignedAdvisorId: null,
      currentAcademicTermId: null,
    };
    const identity = {
      _id: { toString: () => studentId },
      name: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      role: "advising-student",
      active: true,
    };

    vi.spyOn(AccountIdentity, "find").mockImplementation((query) => {
      const criteria = query as unknown as {
        role?: string;
        $or?: { name?: RegExp; email?: RegExp }[];
        _id?: { $in?: string[] };
      };
      if (criteria.$or) {
        return {
          select: () => ({
            lean: async () => (searchMatch === "identity" ? [{ _id: identity._id }] : []),
          }),
        } as unknown as ReturnType<typeof AccountIdentity.find>;
      }
      if (criteria.role) {
        const matchesId = Boolean(criteria._id?.$in?.includes(studentId));
        return {
          lean: async () => (matchesId ? [identity] : []),
        } as unknown as ReturnType<typeof AccountIdentity.find>;
      }
      return { lean: async () => [] } as unknown as ReturnType<typeof AccountIdentity.find>;
    });

    vi.spyOn(StudentProfile, "find").mockImplementation((query) => {
      const criteria = query as unknown as {
        studentId?: string;
        userId?: { $in?: string[] };
      };
      if (criteria.studentId) {
        return {
          select: () => ({
            lean: async () => (searchMatch === "student-id" ? [{ userId: studentId }] : []),
          }),
        } as unknown as ReturnType<typeof StudentProfile.find>;
      }
      return {
        lean: async () => (criteria.userId?.$in?.includes(studentId) ? [profile] : []),
      } as unknown as ReturnType<typeof StudentProfile.find>;
    });
    vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
      status: "draft",
      blockingStep: null,
      updatedAt: null,
    });

    return { profile, identity };
  }

  it("matches advising students by name or email with an escaped case-insensitive Mongo $or", async () => {
    const { identity } = mockRosterSearch("identity");

    const results = await searchAdvisingStudents("Mariam (El-Sayed)");

    const searchCall = vi.mocked(AccountIdentity.find).mock.calls[0]?.[0] as unknown as {
      $or: { name: RegExp; email: RegExp }[];
    };
    expect(searchCall).toMatchObject({
      role: "advising-student",
      $or: [{ name: expect.any(RegExp) }, { email: expect.any(RegExp) }],
    });
    const nameRegex = searchCall.$or[0]?.name;
    expect(nameRegex).toBeInstanceOf(RegExp);
    if (!nameRegex) throw new Error("Name search regex was not created.");
    expect(nameRegex.flags).toContain("i");
    expect(nameRegex.test("Mariam (El-Sayed)")).toBe(true);
    expect(nameRegex.test("Mariam XEl-SayedX")).toBe(false);
    expect(results[0]?.id).toBe(identity._id.toString());
  });

  it("matches valid student IDs exactly and returns the corresponding advising student", async () => {
    const { identity } = mockRosterSearch("student-id");

    const results = await searchAdvisingStudents("64-12345");

    expect(vi.mocked(StudentProfile.find).mock.calls[0]?.[0]).toEqual({ studentId: "64-12345" });
    expect(results[0]?.id).toBe(identity._id.toString());
  });

  it("rejects malformed student ID searches instead of treating them as partial IDs", async () => {
    mockRosterSearch("none");

    const results = await searchAdvisingStudents("64-123");

    expect(results).toEqual([]);
    expect(AccountIdentity.find).not.toHaveBeenCalled();
    expect(StudentProfile.find).not.toHaveBeenCalled();
  });
});
