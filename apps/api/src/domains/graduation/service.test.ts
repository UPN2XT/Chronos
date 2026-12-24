import { describe, expect, it, vi } from "vitest";
import {
  createGraduationPlanService,
  computeExitExamEligibility,
  openAcademicTerms,
  GraduationPlanValidationError,
  GraduationPlanNotFoundError,
  GraduationPlanForbiddenError,
} from "./service.js";
import type { AcademicHistory } from "../advising/contract.js";
import type { getStudentProfile } from "../accounts/service.js";

const studentUserId = "631000000000000000000001";
const advisorUserId = "631000000000000000000002";

function createMockDeps(overrides: Record<string, unknown> = {}) {
  const defaultHistory: AcademicHistory = {
    student: {
      id: studentUserId,
      fullName: "Test Advising Student",
      studentId: "64-12345",
      advisor: {
        id: advisorUserId,
        fullName: "Test Advisor",
        email: "advisor@chronos.example",
      },
      major: "CS",
      gpa: 2.3,
      completedHours: 110,
      currentSemester: 8,
    },
    completedCourses: [
      { code: "CSEN 101", name: "Intro to CS", creditHours: 4, grade: "A" },
      { code: "MATH 101", name: "Calculus I", creditHours: 4, grade: "B" },
    ],
    currentCourses: [{ code: "CSEN 501", name: "Databases", creditHours: 4 }],
    remainingCourses: [
      {
        code: "CSEN 601",
        name: "Software Engineering",
        creditHours: 4,
        offeringSeasons: ["winter", "spring"],
        prerequisites: ["CSEN 101"],
      },
      {
        code: "CSEN 602",
        name: "Operating Systems",
        creditHours: 4,
        offeringSeasons: ["spring"],
        prerequisites: ["CSEN 101"],
      },
      {
        code: "CSEN 701",
        name: "Distributed Systems",
        creditHours: 4,
        offeringSeasons: ["summer"],
        prerequisites: ["CSEN 602"],
      },
    ],
  };

  const defaultProfile = {
    userId: studentUserId,
    studentId: "64-12345",
    currentSemester: 8,
    academicStanding: "good-academic-standing" as const,
    major: "CS",
  } as unknown as NonNullable<Awaited<ReturnType<typeof getStudentProfile>>>;

  const savedPlans: Record<string, unknown>[] = [];

  return {
    getAccountIdentity: vi.fn(async (id: string) => {
      if (id === advisorUserId) {
        return {
          id,
          fullName: "Test Advisor",
          email: "advisor@chronos.example",
          role: "advisor" as const,
          active: true,
        };
      }
      if (id === studentUserId) {
        return {
          id,
          fullName: "Test Advising Student",
          email: "student@chronos.example",
          role: "advising-student" as const,
          active: true,
        };
      }
      return null;
    }),
    getStudentProfile: vi.fn(async () => defaultProfile),
    getAcademicHistory: vi.fn(async () => defaultHistory),
    getExitExamRequest: vi.fn(async () => null),
    hasFailedCourseRecord: vi.fn(async () => false),
    getAcademicTerms: vi.fn(async () => [
      { _id: "t1", name: "Winter 2026", academicYear: "2026/2027", season: "winter" as const },
      { _id: "t2", name: "Spring 2027", academicYear: "2026/2027", season: "spring" as const },
      { _id: "t3", name: "Summer 2027", academicYear: "2026/2027", season: "summer" as const },
    ]),
    getCourses: vi.fn(async () => []),
    savePlan: vi.fn(async (doc: Record<string, unknown>) => {
      const saved = {
        ...doc,
        _id: "631000000000000000000099",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      savedPlans.push(saved);
      return saved;
    }),
    findPlanByStudent: vi.fn(async () => null),
    findPlanById: vi.fn(async (id: string) => {
      const p = savedPlans.find((plan) => plan._id === id);
      return (p as any) ?? null;
    }),
    updatePlanById: vi.fn(async (id: string, doc: Record<string, unknown>) => {
      const idx = savedPlans.findIndex((p) => p._id === id);
      if (idx === -1) return null;
      savedPlans[idx] = { ...savedPlans[idx], ...doc, updatedAt: new Date() };
      return savedPlans[idx] as any;
    }),
    deletePlanById: vi.fn(async (id: string) => {
      const idx = savedPlans.findIndex((p) => p._id === id);
      if (idx === -1) return null;
      const [removed] = savedPlans.splice(idx, 1);
      return removed as any;
    }),
    listPlansByFilter: vi.fn(async (filter: Record<string, unknown>) => {
      return savedPlans.filter((p) => {
        if (typeof filter.advisorUserId === "string" && p.advisorUserId !== filter.advisorUserId)
          return false;
        if (filter.status && typeof filter.status === "object" && "$in" in filter.status) {
          const allowed = (filter.status as { $in: string[] }).$in;
          if (!allowed.includes(p.status as string)) return false;
        }
        return true;
      }) as any[];
    }),
    // Defaults: the search term matches no advisor or student.
    findAdvisorIdsMatchingSearch: vi.fn(async () => []),
    findStudentUserIdsMatchingSearch: vi.fn(async () => []),
    // Defaults: no failed attempts and no exit-exam requests.
    listFailedCourseCodes: vi.fn(async () => []),
    findLatestExitExamRequest: vi.fn(async () => null),
    findPendingExitExamRequest: vi.fn(async () => null),
    saveExitExamRequest: vi.fn(async (doc: Record<string, unknown>) => ({
      ...doc,
      _id: "631000000000000000000088",
      createdAt: new Date("2026-11-08T09:00:00.000Z"),
      updatedAt: new Date("2026-11-08T09:00:00.000Z"),
    })),
    listExitExamRequestsByStudent: vi.fn(async () => []),
    // Defaults: no request found and no conditional update.
    findExitExamRequestById: vi.fn(async () => null),
    decideExitExamRequest: vi.fn(async () => null),
    // Default: conditional decision on a submitted plan only.
    decidePlanById: vi.fn(async (id: string, doc: Record<string, unknown>) => {
      const idx = savedPlans.findIndex((p) => p._id === id);
      if (idx === -1 || (savedPlans[idx] as any).status !== "submitted") return null;
      savedPlans[idx] = { ...savedPlans[idx], ...doc, updatedAt: new Date() };
      return savedPlans[idx] as any;
    }),
    savedPlans,
    ...overrides,
  };
}

describe("Graduation plan service", () => {
  it("successfully creates a graduation plan when all remaining courses are assigned respecting prerequisites and seasons", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    const plan = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: [
        {
          season: "winter",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 601"],
        },
        {
          season: "spring",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 602"],
        },
        {
          season: "summer",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 701"],
        },
      ],
    });

    expect(plan.id).toBe("631000000000000000000099");
    expect(plan.studentUserId).toBe(studentUserId);
    expect(plan.status).toBe("draft");
    expect(plan.terms).toHaveLength(3);
    expect(plan.totalCreditHours).toBe(12);
    expect(plan.terms[0]!.courses[0]!.code).toBe("CSEN 601");
    expect(plan.terms[1]!.courses[0]!.code).toBe("CSEN 602");
    expect(plan.terms[2]!.courses[0]!.code).toBe("CSEN 701");
  });

  it("fails if a remaining course is not assigned to any term", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
          // CSEN 701 is missing!
        ],
      }),
    ).rejects.toThrow(GraduationPlanValidationError);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
        ],
      }),
    ).rejects.toThrow(/Every remaining course must be assigned/);
  });

  it("fails if a course not in remaining courses is assigned", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601", "NON_EXISTENT"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      }),
    ).rejects.toThrow(/not among the remaining courses/);
  });

  it("fails if an already completed course is assigned to a term", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601", "CSEN 101"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      }),
    ).rejects.toThrow(/already completed/);
  });

  it("fails if a course is assigned to multiple terms", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601", "CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      }),
    ).rejects.toThrow(/assigned more than once/);
  });

  it("fails if a course is assigned to a term whose season is not offered", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    // CSEN 602 is offered only in spring, but assigned to winter
    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601", "CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      }),
    ).rejects.toThrow(/not offered in winter term/);
  });

  it("fails if prerequisite is scheduled in the same term", async () => {
    const deps = createMockDeps();

    // CSEN 701 requires CSEN 602; if both are in summer (suppose 602 had summer)
    const historyWithFlexibleSeasons: AcademicHistory = {
      ...((await deps.getAcademicHistory()) as AcademicHistory),
      remainingCourses: [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          offeringSeasons: ["winter", "spring"],
          prerequisites: ["CSEN 101"],
        },
        {
          code: "CSEN 602",
          name: "Operating Systems",
          creditHours: 4,
          offeringSeasons: ["spring", "summer"],
          prerequisites: ["CSEN 101"],
        },
        {
          code: "CSEN 701",
          name: "Distributed Systems",
          creditHours: 4,
          offeringSeasons: ["summer"],
          prerequisites: ["CSEN 602"],
        },
      ],
    };

    const flexibleDeps = createMockDeps({
      getAcademicHistory: vi.fn(async () => historyWithFlexibleSeasons),
    });
    const flexibleService = createGraduationPlanService(flexibleDeps);

    await expect(
      flexibleService.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602", "CSEN 701"],
          },
        ],
      }),
    ).rejects.toThrow(/cannot be taken in the same term as its prerequisite CSEN 602/);
  });

  it("fails if prerequisite is scheduled in a later term than the dependent course", async () => {
    const historyWithFlexibleSeasons: AcademicHistory = {
      ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
      remainingCourses: [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          offeringSeasons: ["winter", "spring"],
          prerequisites: ["CSEN 101"],
        },
        {
          code: "CSEN 602",
          name: "Operating Systems",
          creditHours: 4,
          offeringSeasons: ["spring", "summer"],
          prerequisites: ["CSEN 101"],
        },
        {
          code: "CSEN 701",
          name: "Distributed Systems",
          creditHours: 4,
          offeringSeasons: ["spring", "summer"],
          prerequisites: ["CSEN 602"],
        },
      ],
    };

    const deps = createMockDeps({
      getAcademicHistory: vi.fn(async () => historyWithFlexibleSeasons),
    });
    const service = createGraduationPlanService(deps);

    // CSEN 701 in Spring, but CSEN 602 in Summer!
    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
        ],
      }),
    ).rejects.toThrow(/scheduled before its prerequisite CSEN 602/);
  });

  it("fails if a term's credit hours exceed the credit-hour limit", async () => {
    // Semester 8 standard allowance is 24 hours.
    // If a term has 28 hours without approved extra limit:
    const heavyHistory: AcademicHistory = {
      ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
      remainingCourses: [
        { code: "C1", name: "C1", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
        { code: "C2", name: "C2", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
        { code: "C3", name: "C3", creditHours: 8, offeringSeasons: ["winter"], prerequisites: [] },
      ],
    };

    const deps = createMockDeps({
      getAcademicHistory: vi.fn(async () => heavyHistory),
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["C1", "C2", "C3"], // 28 hours > 24 hours
          },
        ],
      }),
    ).rejects.toThrow(/exceeds the limit of 24 credit hours/);
  });

  it("enforces 25% probation reduction for students on academic probation", async () => {
    // Semester 8 on probation: 24 * 0.75 = 18 hours max
    const probationProfile = {
      userId: studentUserId,
      studentId: "64-12345",
      currentSemester: 8,
      academicStanding: "probation" as const,
      major: "CS",
    } as unknown as NonNullable<Awaited<ReturnType<typeof getStudentProfile>>>;

    const heavyHistory: AcademicHistory = {
      ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
      remainingCourses: [
        { code: "C1", name: "C1", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
        { code: "C2", name: "C2", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
      ],
    };

    const deps = createMockDeps({
      getStudentProfile: vi.fn(async () => probationProfile),
      getAcademicHistory: vi.fn(async () => heavyHistory),
    });
    const service = createGraduationPlanService(deps);

    // 20 hours exceeds probation limit of 18 hours
    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["C1", "C2"],
          },
        ],
      }),
    ).rejects.toThrow(/exceeds the limit of 18 credit hours/);
  });

  it("allows higher credit-hour limit when separately approved", async () => {
    const heavyHistory: AcademicHistory = {
      ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
      remainingCourses: [
        { code: "C1", name: "C1", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
        { code: "C2", name: "C2", creditHours: 10, offeringSeasons: ["winter"], prerequisites: [] },
        { code: "C3", name: "C3", creditHours: 8, offeringSeasons: ["winter"], prerequisites: [] },
      ],
    };

    const deps = createMockDeps({
      getAcademicHistory: vi.fn(async () => heavyHistory),
    });
    const service = createGraduationPlanService(deps);

    const plan = await service.createPlan(advisorUserId, {
      studentUserId,
      approvedCreditHourLimit: 30, // Separately approved limit
      terms: [
        {
          season: "winter",
          academicYear: "2026/2027",
          courseCodes: ["C1", "C2", "C3"], // 28 hours <= 30 approved hours
        },
      ],
    });

    expect(plan.terms[0]!.totalCreditHours).toBe(28);
    expect(plan.terms[0]!.maxCreditHours).toBe(30);
  });

  it("fails if approved credit-hour limit exceeds 34 hours", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        approvedCreditHourLimit: 36,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    ).rejects.toThrow(
      /Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit./,
    );
  });

  it("allows an approved exit exam to replace a single failed course", async () => {
    const exitExamCourse = "CSEN 701";
    const deps = createMockDeps({
      getExitExamRequest: vi.fn(async (_sid: string, cCode?: string) => {
        if (!cCode || cCode === exitExamCourse) {
          return {
            studentUserId,
            advisorUserId,
            courseCode: exitExamCourse,
            status: "approved",
            reason: "Course not offered before scheduled graduation.",
            decidedAt: new Date("2026-10-01"),
          };
        }
        return null;
      }),
      hasFailedCourseRecord: vi.fn(async (_sid: string, cCode: string) => {
        return cCode === exitExamCourse;
      }),
    });
    const service = createGraduationPlanService(deps);

    // Notice: CSEN 701 is NOT assigned in terms, but replaced by the approved exit exam!
    const plan = await service.createPlan(advisorUserId, {
      studentUserId,
      exitExamCourseCode: exitExamCourse,
      terms: [
        {
          season: "winter",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 601"],
        },
        {
          season: "spring",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 602"],
        },
      ],
    });

    expect(plan.exitExamCourseCode).toBe("CSEN 701");
    expect(plan.exitExamCourse?.name).toBe("Distributed Systems");
    expect(plan.terms).toHaveLength(2);
    expect(plan.totalCreditHours).toBe(8);
  });

  it("rejects exit exam replacement if the exit exam request was not approved", async () => {
    const exitExamCourse = "CSEN 701";
    const deps = createMockDeps({
      getExitExamRequest: vi.fn(async () => ({
        studentUserId,
        advisorUserId,
        courseCode: exitExamCourse,
        status: "pending", // Still pending!
        reason: "Test reason",
      })),
      hasFailedCourseRecord: vi.fn(async () => true),
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        exitExamCourseCode: exitExamCourse,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
        ],
      }),
    ).rejects.toThrow(/does not have an approved exit-exam request/);
  });

  it("rejects exit exam replacement if course has no failed attempt", async () => {
    const exitExamCourse = "CSEN 701";
    const deps = createMockDeps({
      getExitExamRequest: vi.fn(async () => ({
        studentUserId,
        advisorUserId,
        courseCode: exitExamCourse,
        status: "approved",
        reason: "Test reason",
      })),
      hasFailedCourseRecord: vi.fn(async () => false), // Not failed!
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        exitExamCourseCode: exitExamCourse,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
        ],
      }),
    ).rejects.toThrow(
      /cannot be replaced by an exit exam because it has no recorded failed attempt/,
    );
  });

  it("rejects non-advisor from creating a graduation plan", async () => {
    const deps = createMockDeps({
      getAccountIdentity: vi.fn(async (id: string) => ({
        id,
        fullName: "Coordinator User",
        email: "coord@chronos.example",
        role: "coordinator" as const,
        active: true,
      })),
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan("some-coord-id", {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    ).rejects.toThrow(/Only advisors are authorized/);
  });

  it("throws not found when student is not an advising student", async () => {
    const deps = createMockDeps({
      getAccountIdentity: vi.fn(async (id: string) => {
        if (id === advisorUserId) {
          return {
            id,
            fullName: "Advisor",
            email: "adv@chronos.example",
            role: "advisor" as const,
            active: true,
          };
        }
        return {
          id,
          fullName: "Normal Student",
          email: "norm@chronos.example",
          role: "normal-student" as const,
          active: true,
        };
      }),
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      }),
    ).rejects.toThrow(GraduationPlanNotFoundError);
  });

  describe("Update graduation plan", () => {
    it("successfully updates a draft graduation plan created by the advisor", async () => {
      const deps = createMockDeps();
      const service = createGraduationPlanService(deps);

      // Create an initial draft plan
      const plan = await service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      });

      // Update the plan: move CSEN 601 to spring with CSEN 602, and CSEN 701 in summer
      const updated = await service.updatePlan(advisorUserId, plan.id, {
        terms: [
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601", "CSEN 602"],
          },
          {
            season: "summer",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      });

      expect(updated.id).toBe(plan.id);
      expect(updated.status).toBe("draft");
      expect(updated.terms).toHaveLength(2);
    });

    it("rejects updating a graduation plan that has been submitted", async () => {
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => ({
          _id: "plan123",
          studentUserId,
          advisorUserId,
          status: "submitted", // Already submitted!
          terms: [],
          totalCreditHours: 12,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.updatePlan(advisorUserId, "631000000000000000000123", {
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      ).rejects.toThrow(/A submitted plan cannot be updated/);
    });

    it("rejects updating a graduation plan created by another advisor", async () => {
      const otherAdvisorId = "631000000000000000000999";
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => ({
          _id: "plan123",
          studentUserId,
          advisorUserId: otherAdvisorId, // Created by someone else!
          status: "draft",
          terms: [],
          totalCreditHours: 12,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.updatePlan(advisorUserId, "631000000000000000000123", {
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
          ],
        }),
      ).rejects.toThrow(/You can only update graduation plans that you created/);
    });

    it("rejects non-advisor from updating a graduation plan", async () => {
      const deps = createMockDeps({
        getAccountIdentity: vi.fn(async (id: string) => ({
          id,
          fullName: "Student",
          email: "student@chronos.example",
          role: "advising-student" as const,
          active: true,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.updatePlan("student-id", "631000000000000000000123", {
          terms: [],
        }),
      ).rejects.toThrow(/Only advisors are authorized/);
    });

    it("throws not found when updating non-existent graduation plan", async () => {
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => null),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.updatePlan(advisorUserId, "631000000000000000000123", {
          terms: [],
        }),
      ).rejects.toThrow(GraduationPlanNotFoundError);
    });
  });

  describe("Delete graduation plan draft", () => {
    it("successfully deletes a draft graduation plan created by the advisor", async () => {
      const deletePlanById = vi.fn(async () => ({ _id: "631000000000000000000123" }));
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => ({
          _id: "631000000000000000000123",
          studentUserId,
          advisorUserId,
          status: "draft",
          terms: [],
          totalCreditHours: 12,
        })),
        deletePlanById,
      });
      const service = createGraduationPlanService(deps);

      const result = await service.deletePlan(advisorUserId, "631000000000000000000123");
      expect(result.id).toBe("631000000000000000000123");
      expect(result.message).toContain("deleted successfully");
      expect(deletePlanById).toHaveBeenCalledWith("631000000000000000000123");
    });

    it("rejects deleting a submitted graduation plan", async () => {
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => ({
          _id: "631000000000000000000123",
          studentUserId,
          advisorUserId,
          status: "submitted",
          terms: [],
          totalCreditHours: 12,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(service.deletePlan(advisorUserId, "631000000000000000000123")).rejects.toThrow(
        /A submitted plan cannot be deleted/,
      );
    });

    it("rejects deleting a graduation plan created by another advisor", async () => {
      const otherAdvisorId = "631000000000000000000999";
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => ({
          _id: "631000000000000000000123",
          studentUserId,
          advisorUserId: otherAdvisorId,
          status: "draft",
          terms: [],
          totalCreditHours: 12,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(service.deletePlan(advisorUserId, "631000000000000000000123")).rejects.toThrow(
        /You can only delete graduation plans that you created/,
      );
    });

    it("rejects non-advisor from deleting a graduation plan", async () => {
      const deps = createMockDeps({
        getAccountIdentity: vi.fn(async (id: string) => ({
          id,
          fullName: "Student",
          email: "student@chronos.example",
          role: "advising-student" as const,
          active: true,
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(service.deletePlan("student-id", "631000000000000000000123")).rejects.toThrow(
        /Only advisors are authorized/,
      );
    });

    it("throws not found when deleting non-existent graduation plan", async () => {
      const deps = createMockDeps({
        findPlanById: vi.fn(async () => null),
      });
      const service = createGraduationPlanService(deps);

      await expect(service.deletePlan(advisorUserId, "631000000000000000000123")).rejects.toThrow(
        GraduationPlanNotFoundError,
      );
    });
  });

  describe("Save unfinished plan as private draft", () => {
    it("allows creating a plan with isDraft=true even when remaining courses are unassigned", async () => {
      const deps = createMockDeps();
      const service = createGraduationPlanService(deps);

      // Only assign CSEN 601; CSEN 602 and CSEN 701 are left unassigned.
      const plan = await service.createPlan(advisorUserId, {
        studentUserId,
        isDraft: true,
        terms: [
          {
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
          },
        ],
      });

      expect(plan.status).toBe("draft");
      expect(plan.terms).toHaveLength(1);
      expect(plan.terms[0]!.courses).toHaveLength(1);
      expect(plan.terms[0]!.courses[0]!.code).toBe("CSEN 601");
    });

    it("still enforces term-level rules (offered season) for a draft", async () => {
      const deps = createMockDeps();
      const service = createGraduationPlanService(deps);

      // CSEN 602 is offered only in spring; placing it in winter should fail even for a draft.
      await expect(
        service.createPlan(advisorUserId, {
          studentUserId,
          isDraft: true,
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 602"],
            },
          ],
        }),
      ).rejects.toThrow(/not offered in winter term/);
    });

    it("still enforces credit-hour limit for a draft", async () => {
      const heavyHistory: AcademicHistory = {
        ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
        remainingCourses: [
          {
            code: "C1",
            name: "C1",
            creditHours: 10,
            offeringSeasons: ["winter"],
            prerequisites: [],
          },
          {
            code: "C2",
            name: "C2",
            creditHours: 10,
            offeringSeasons: ["winter"],
            prerequisites: [],
          },
          {
            code: "C3",
            name: "C3",
            creditHours: 8,
            offeringSeasons: ["winter"],
            prerequisites: [],
          },
        ],
      };

      const deps = createMockDeps({
        getAcademicHistory: vi.fn(async () => heavyHistory),
      });
      const service = createGraduationPlanService(deps);

      // 28 hours > 24 limit, even in draft mode
      await expect(
        service.createPlan(advisorUserId, {
          studentUserId,
          isDraft: true,
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["C1", "C2", "C3"],
            },
          ],
        }),
      ).rejects.toThrow(/exceeds the limit of 24 credit hours/);
    });

    it("allows a draft when a prerequisite is an unassigned remaining course", async () => {
      const historyWithFlexibleSeasons: AcademicHistory = {
        ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
        remainingCourses: [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            offeringSeasons: ["winter", "spring"],
            prerequisites: ["CSEN 101"],
          },
          {
            code: "CSEN 602",
            name: "Operating Systems",
            creditHours: 4,
            offeringSeasons: ["spring", "summer"],
            prerequisites: ["CSEN 101"],
          },
          {
            code: "CSEN 701",
            name: "Distributed Systems",
            creditHours: 4,
            offeringSeasons: ["spring", "summer"],
            prerequisites: ["CSEN 602"],
          },
        ],
      };

      const deps = createMockDeps({
        getAcademicHistory: vi.fn(async () => historyWithFlexibleSeasons),
      });
      const service = createGraduationPlanService(deps);

      // CSEN 701 requires CSEN 602, but CSEN 602 is not assigned in any term.
      // In draft mode this is allowed (can be scheduled later).
      const plan = await service.createPlan(advisorUserId, {
        studentUserId,
        isDraft: true,
        terms: [
          {
            season: "spring",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 701"],
          },
        ],
      });

      expect(plan.status).toBe("draft");
    });

    it("still rejects same-term prerequisite conflict in a draft", async () => {
      const historyWithFlexibleSeasons: AcademicHistory = {
        ...((await createMockDeps().getAcademicHistory()) as AcademicHistory),
        remainingCourses: [
          {
            code: "CSEN 602",
            name: "Operating Systems",
            creditHours: 4,
            offeringSeasons: ["spring", "summer"],
            prerequisites: ["CSEN 101"],
          },
          {
            code: "CSEN 701",
            name: "Distributed Systems",
            creditHours: 4,
            offeringSeasons: ["summer"],
            prerequisites: ["CSEN 602"],
          },
        ],
      };

      const deps = createMockDeps({
        getAcademicHistory: vi.fn(async () => historyWithFlexibleSeasons),
      });
      const service = createGraduationPlanService(deps);

      // Both CSEN 602 and CSEN 701 in the same summer term → conflict even in draft.
      await expect(
        service.createPlan(advisorUserId, {
          studentUserId,
          isDraft: true,
          terms: [
            {
              season: "summer",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 602", "CSEN 701"],
            },
          ],
        }),
      ).rejects.toThrow(/cannot be taken in the same term as its prerequisite CSEN 602/);
    });

    it("still requires all courses assigned when isDraft is false (or omitted)", async () => {
      const deps = createMockDeps();
      const service = createGraduationPlanService(deps);

      await expect(
        service.createPlan(advisorUserId, {
          studentUserId,
          isDraft: false,
          terms: [
            {
              season: "winter",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 601"],
            },
            {
              season: "spring",
              academicYear: "2026/2027",
              courseCodes: ["CSEN 602"],
            },
          ],
        }),
      ).rejects.toThrow(/Every remaining course must be assigned/);
    });

    it("allows updating a draft with isDraft=true even when courses are unassigned", async () => {
      const deps = createMockDeps();
      const service = createGraduationPlanService(deps);

      // First create a complete plan
      const plan = await service.createPlan(advisorUserId, {
        studentUserId,
        terms: [
          { season: "winter", academicYear: "2026/2027", courseCodes: ["CSEN 601"] },
          { season: "spring", academicYear: "2026/2027", courseCodes: ["CSEN 602"] },
          { season: "summer", academicYear: "2026/2027", courseCodes: ["CSEN 701"] },
        ],
      });

      // Now update to a partial plan (only CSEN 601) as a draft
      const updated = await service.updatePlan(advisorUserId, plan.id, {
        isDraft: true,
        terms: [{ season: "winter", academicYear: "2026/2027", courseCodes: ["CSEN 601"] }],
      });

      expect(updated.status).toBe("draft");
      expect(updated.terms).toHaveLength(1);
    });

    it("hides a draft plan from coordinators in getPlanContext", async () => {
      const draftDoc = {
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId,
        status: "draft",
        terms: [
          {
            termId: null,
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const deps = createMockDeps({
        findPlanByStudent: vi.fn(async () => draftDoc),
        getCourses: vi.fn(async () => [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            prerequisites: ["CSEN 101"],
            offeringSeasons: ["winter", "spring"],
          },
        ]),
      });
      const service = createGraduationPlanService(deps);

      // Coordinator should NOT see the draft
      const coordContext = await service.getPlanContext(studentUserId, {
        role: "coordinator",
        id: "coord-123",
      });
      expect(coordContext.existingPlan).toBeNull();
    });

    it("hides a draft plan from the student in getPlanContext", async () => {
      const draftDoc = {
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId,
        status: "draft",
        terms: [
          {
            termId: null,
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const deps = createMockDeps({
        findPlanByStudent: vi.fn(async () => draftDoc),
        getCourses: vi.fn(async () => [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            prerequisites: ["CSEN 101"],
            offeringSeasons: ["winter", "spring"],
          },
        ]),
      });
      const service = createGraduationPlanService(deps);

      // Student should NOT see the draft
      const studentContext = await service.getPlanContext(studentUserId, {
        role: "advising-student",
        id: studentUserId,
      });
      expect(studentContext.existingPlan).toBeNull();
    });

    it("hides a draft plan from other advisors in getPlanContext", async () => {
      const otherAdvisorId = "631000000000000000000999";
      const draftDoc = {
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId: otherAdvisorId, // Created by a different advisor
        status: "draft",
        terms: [
          {
            termId: null,
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const deps = createMockDeps({
        findPlanByStudent: vi.fn(async () => draftDoc),
        getCourses: vi.fn(async () => [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            prerequisites: ["CSEN 101"],
            offeringSeasons: ["winter", "spring"],
          },
        ]),
      });
      const service = createGraduationPlanService(deps);

      // A different advisor should NOT see this draft
      const otherAdvisorContext = await service.getPlanContext(studentUserId, {
        role: "advisor",
        id: advisorUserId,
      });
      expect(otherAdvisorContext.existingPlan).toBeNull();
    });

    it("shows a draft plan to its creating advisor in getPlanContext", async () => {
      const draftDoc = {
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId, // Created by this advisor
        status: "draft",
        terms: [
          {
            termId: null,
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const deps = createMockDeps({
        findPlanByStudent: vi.fn(async () => draftDoc),
        getCourses: vi.fn(async () => [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            prerequisites: ["CSEN 101"],
            offeringSeasons: ["winter", "spring"],
          },
        ]),
      });
      const service = createGraduationPlanService(deps);

      // The creating advisor SHOULD see the draft
      const creatorContext = await service.getPlanContext(studentUserId, {
        role: "advisor",
        id: advisorUserId,
      });
      expect(creatorContext.existingPlan).not.toBeNull();
      expect(creatorContext.existingPlan!.status).toBe("draft");
    });

    it("shows a submitted plan to coordinators in getPlanContext", async () => {
      const submittedDoc = {
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId,
        status: "submitted",
        terms: [
          {
            termId: null,
            season: "winter",
            academicYear: "2026/2027",
            courseCodes: ["CSEN 601"],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const deps = createMockDeps({
        findPlanByStudent: vi.fn(async () => submittedDoc),
        getCourses: vi.fn(async () => [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            prerequisites: ["CSEN 101"],
            offeringSeasons: ["winter", "spring"],
          },
        ]),
      });
      const service = createGraduationPlanService(deps);

      // Coordinator SHOULD see a submitted plan
      const coordContext = await service.getPlanContext(studentUserId, {
        role: "coordinator",
        id: "coord-123",
      });
      expect(coordContext.existingPlan).not.toBeNull();
      expect(coordContext.existingPlan!.status).toBe("submitted");
    });
  });
});

describe("Graduation plan service - (student views accepted plan)", () => {
  function planDocWithStatus(status: "draft" | "submitted" | "accepted" | "rejected") {
    return {
      _id: "631000000000000000000099",
      studentUserId,
      advisorUserId,
      status,
      terms: [
        {
          termId: null,
          season: "winter",
          academicYear: "2026/2027",
          courseCodes: ["CSEN 601"],
          totalCreditHours: 4,
          maxCreditHours: 24,
        },
      ],
      totalCreditHours: 4,
      exitExamCourseCode: null,
      responseNote:
        status === "accepted"
          ? "Accepted: the student can finish the remaining requirements within one year."
          : null,
      submittedAt: status === "draft" ? null : new Date("2026-11-03T09:00:00.000Z"),
      decidedAt:
        status === "accepted" || status === "rejected"
          ? new Date("2026-11-09T10:00:00.000Z")
          : null,
      decidedBy: status === "accepted" || status === "rejected" ? "coord-123" : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  function contextDepsFor(status: "draft" | "submitted" | "accepted" | "rejected") {
    return createMockDeps({
      findPlanByStudent: vi.fn(async () => planDocWithStatus(status)),
      getCourses: vi.fn(async () => [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          prerequisites: ["CSEN 101"],
          offeringSeasons: ["winter", "spring"],
        },
      ]),
    });
  }

  it("shows an accepted plan to the advising student in getPlanContext", async () => {
    const deps = contextDepsFor("accepted");
    const service = createGraduationPlanService(deps);

    const studentContext = await service.getPlanContext(studentUserId, {
      role: "advising-student",
      id: studentUserId,
    });
    expect(studentContext.existingPlan).not.toBeNull();
    expect(studentContext.existingPlan!.status).toBe("accepted");
    expect(studentContext.existingPlan!.responseNote).toBe(
      "Accepted: the student can finish the remaining requirements within one year.",
    );
  });

  it("returns the accepted plan to the student through getPlan", async () => {
    const deps = contextDepsFor("accepted");
    const service = createGraduationPlanService(deps);

    const plan = await service.getPlan(studentUserId, {
      role: "advising-student",
      id: studentUserId,
    });
    expect(plan).not.toBeNull();
    expect(plan!.status).toBe("accepted");
  });

  it.each(["submitted", "rejected"] as const)(
    "hides a %s plan from the advising student until acceptance",
    async (status) => {
      const deps = contextDepsFor(status);
      const service = createGraduationPlanService(deps);

      const studentContext = await service.getPlanContext(studentUserId, {
        role: "advising-student",
        id: studentUserId,
      });
      expect(studentContext.existingPlan).toBeNull();

      const plan = await service.getPlan(studentUserId, {
        role: "advising-student",
        id: studentUserId,
      });
      expect(plan).toBeNull();
    },
  );

  it("still shows a rejected plan to its creating advisor and to coordinators", async () => {
    const deps = contextDepsFor("rejected");
    const service = createGraduationPlanService(deps);

    const advisorContext = await service.getPlanContext(studentUserId, {
      role: "advisor",
      id: advisorUserId,
    });
    expect(advisorContext.existingPlan).not.toBeNull();
    expect(advisorContext.existingPlan!.status).toBe("rejected");

    const coordContext = await service.getPlanContext(studentUserId, {
      role: "coordinator",
      id: "coord-123",
    });
    expect(coordContext.existingPlan).not.toBeNull();
    expect(coordContext.existingPlan!.status).toBe("rejected");
  });
});

describe("Graduation plan service - (submit finalized plan)", () => {
  const completeTerms = [
    { season: "winter" as const, academicYear: "2026/2027", courseCodes: ["CSEN 601"] },
    { season: "spring" as const, academicYear: "2026/2027", courseCodes: ["CSEN 602"] },
    { season: "summer" as const, academicYear: "2026/2027", courseCodes: ["CSEN 701"] },
  ];

  it("submits a complete draft plan and marks it submitted with a timestamp", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: completeTerms,
    });
    expect(created.status).toBe("draft");

    const submitted = await service.submitPlan(advisorUserId, created.id);
    expect(submitted.status).toBe("submitted");
    expect(submitted.submittedAt).toBeTruthy();
  });

  it("makes the plan read-only after submission (update is rejected)", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: completeTerms,
    });
    await service.submitPlan(advisorUserId, created.id);

    await expect(
      service.updatePlan(advisorUserId, created.id, {
        terms: [{ season: "winter", academicYear: "2026/2027", courseCodes: ["CSEN 601"] }],
      }),
    ).rejects.toThrow(GraduationPlanValidationError);
  });

  it("rejects resubmitting a plan that is already submitted", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: completeTerms,
    });
    await service.submitPlan(advisorUserId, created.id);

    await expect(service.submitPlan(advisorUserId, created.id)).rejects.toThrow(
      GraduationPlanValidationError,
    );
  });

  it("rejects submitting an incomplete draft with unassigned remaining courses", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      isDraft: true,
      terms: [{ season: "winter", academicYear: "2026/2027", courseCodes: ["CSEN 601"] }],
    });

    await expect(service.submitPlan(advisorUserId, created.id)).rejects.toThrow(/must be assigned/);
  });

  it("allows submitting when the only unassigned failed course has an approved exit exam", async () => {
    const deps = createMockDeps({
      getExitExamRequest: vi.fn(async (_s: string, code?: string) => ({
        courseCode: (code ?? "CSEN 701").toUpperCase(),
        reason: "Course not offered before graduation",
        status: "approved",
        decidedAt: new Date(),
      })),
      hasFailedCourseRecord: vi.fn(
        async (_s: string, code: string) => code.toUpperCase() === "CSEN 701",
      ),
    });
    const service = createGraduationPlanService(deps);

    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      exitExamCourseCode: "CSEN 701",
      terms: [
        { season: "winter", academicYear: "2026/2027", courseCodes: ["CSEN 601"] },
        { season: "spring", academicYear: "2026/2027", courseCodes: ["CSEN 602"] },
      ],
    });

    const submitted = await service.submitPlan(advisorUserId, created.id);
    expect(submitted.status).toBe("submitted");
    expect(submitted.exitExamCourseCode).toBe("CSEN 701");
  });

  it("rejects a non-advisor from submitting a plan", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(service.submitPlan(studentUserId, "631000000000000000000099")).rejects.toThrow(
      GraduationPlanForbiddenError,
    );
  });

  it("rejects submitting a plan created by another advisor", async () => {
    const deps = createMockDeps({
      findPlanById: vi.fn(async () => ({
        _id: "631000000000000000000099",
        studentUserId,
        advisorUserId: "someOtherAdvisor",
        status: "draft",
        terms: [],
        totalCreditHours: 0,
        exitExamCourseCode: null,
        responseNote: null,
        decidedAt: null,
        decidedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    });
    const service = createGraduationPlanService(deps);

    await expect(service.submitPlan(advisorUserId, "631000000000000000000099")).rejects.toThrow(
      GraduationPlanForbiddenError,
    );
  });

  it("throws not found when submitting a non-existent plan", async () => {
    const deps = createMockDeps();
    const service = createGraduationPlanService(deps);

    await expect(service.submitPlan(advisorUserId, "631000000000000000000010")).rejects.toThrow(
      GraduationPlanNotFoundError,
    );
  });
});

describe("Graduation plan service - (Coordinator plan decision)", () => {
  const coordinatorUserId = "631000000000000000000004";
  const completeTerms = [
    { season: "winter" as const, academicYear: "2026/2027", courseCodes: ["CSEN 601"] },
    { season: "spring" as const, academicYear: "2026/2027", courseCodes: ["CSEN 602"] },
    { season: "summer" as const, academicYear: "2026/2027", courseCodes: ["CSEN 701"] },
  ];

  function withCoordinator(overrides: Record<string, unknown> = {}) {
    const base = createMockDeps();
    return {
      ...base,
      getAccountIdentity: vi.fn(async (id: string) => {
        if (id === coordinatorUserId) {
          return {
            id,
            fullName: "Test Coordinator",
            email: "coordinator@chronos.example",
            role: "coordinator" as const,
            active: true,
          };
        }
        return base.getAccountIdentity(id);
      }),
      ...overrides,
    };
  }

  async function createSubmittedPlan(deps: Parameters<typeof createGraduationPlanService>[0]) {
    const service = createGraduationPlanService(deps);
    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: completeTerms,
    });
    await service.submitPlan(advisorUserId, created.id);
    return { service, planId: created.id };
  }

  it("accepts a submitted plan and records the response note and decision", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    const decided = await service.decidePlan(coordinatorUserId, planId, {
      decision: "accepted",
      responseNote: "The student can complete the remaining requirements within one year.",
    });

    expect(decided.status).toBe("accepted");
    expect(decided.responseNote).toBe(
      "The student can complete the remaining requirements within one year.",
    );
    expect(decided.decidedAt).toBeTruthy();
    expect(decided.decidedBy).toBe(coordinatorUserId);
    // Acceptance keeps the plan read-only: it is no longer a draft.
    await expect(
      service.updatePlan(advisorUserId, planId, { terms: completeTerms }),
    ).rejects.toThrow(GraduationPlanValidationError);
  });

  it("rejects a submitted plan and returns it to the Advisor as a correctable private draft", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    const decided = await service.decidePlan(coordinatorUserId, planId, {
      decision: "rejected",
      responseNote: "CSEN 701 is not offered in summer; move it to a valid term.",
    });
    expect(decided.status).toBe("rejected");
    expect(decided.responseNote).toBe(
      "CSEN 701 is not offered in summer; move it to a valid term.",
    );

    // The creating Advisor can correct the rejected plan like a private draft.
    const corrected = await service.updatePlan(advisorUserId, planId, { terms: completeTerms });
    expect(corrected.status).toBe("draft");
    expect(corrected.responseNote).toBeNull();

    // ...and resubmit it; the fresh cycle clears the previous decision fields.
    const resubmitted = await service.submitPlan(advisorUserId, planId);
    expect(resubmitted.status).toBe("submitted");
    expect(resubmitted.responseNote).toBeNull();
    expect(resubmitted.decidedAt).toBeNull();
    expect(resubmitted.decidedBy).toBeNull();
  });

  it("allows the creating Advisor to resubmit a rejected plan without changes", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    await service.decidePlan(coordinatorUserId, planId, {
      decision: "rejected",
      responseNote: "Please double-check the summer term.",
    });

    const resubmitted = await service.submitPlan(advisorUserId, planId);
    expect(resubmitted.status).toBe("submitted");
  });

  it("lets the creating Advisor delete a rejected plan like a draft", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    await service.decidePlan(coordinatorUserId, planId, {
      decision: "rejected",
      responseNote: "Rejected for correction.",
    });

    const result = await service.deletePlan(advisorUserId, planId);
    expect(result.id).toBe(planId);
  });

  it("rejects a non-coordinator from deciding a plan", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    await expect(
      service.decidePlan(advisorUserId, planId, {
        decision: "accepted",
        responseNote: "note",
      }),
    ).rejects.toThrow(GraduationPlanForbiddenError);
  });

  it("rejects deciding a draft plan that is still private to its Advisor", async () => {
    const deps = withCoordinator();
    const service = createGraduationPlanService(deps);
    const created = await service.createPlan(advisorUserId, {
      studentUserId,
      terms: completeTerms,
    });

    await expect(
      service.decidePlan(coordinatorUserId, created.id, {
        decision: "accepted",
        responseNote: "note",
      }),
    ).rejects.toThrow(/Only a submitted graduation plan can be decided/);
  });

  it("rejects deciding an already accepted or rejected plan", async () => {
    const deps = withCoordinator();
    const { service, planId } = await createSubmittedPlan(deps);

    await service.decidePlan(coordinatorUserId, planId, {
      decision: "accepted",
      responseNote: "note",
    });

    await expect(
      service.decidePlan(coordinatorUserId, planId, {
        decision: "rejected",
        responseNote: "second decision",
      }),
    ).rejects.toThrow(/Only a submitted graduation plan can be decided/);
  });

  it("survives concurrent decisions: only one conditional write wins", async () => {
    const deps = withCoordinator({
      // Simulate a race: the plan was already decided between read and write.
      decidePlanById: vi.fn(async () => null),
    });
    const { service, planId } = await createSubmittedPlan(deps);

    await expect(
      service.decidePlan(coordinatorUserId, planId, {
        decision: "accepted",
        responseNote: "note",
      }),
    ).rejects.toThrow(/already been decided/);
  });

  it("throws not found when deciding a non-existent plan", async () => {
    const deps = withCoordinator();
    const service = createGraduationPlanService(deps);

    await expect(
      service.decidePlan(coordinatorUserId, "631000000000000000000010", {
        decision: "accepted",
        responseNote: "note",
      }),
    ).rejects.toThrow(GraduationPlanNotFoundError);
  });
});

describe("Graduation plan service", () => {
  const secondAdvisorUserId = "631000000000000000000003";

  function seedPlan(
    deps: ReturnType<typeof createMockDeps>,
    doc: Record<string, unknown>,
  ): Record<string, unknown> {
    const plan = {
      _id: `6310000000000000000001${deps.savedPlans.length + 1}`.slice(0, 24),
      createdAt: new Date("2026-11-01T09:00:00.000Z"),
      updatedAt: new Date("2026-11-02T09:00:00.000Z"),
      submittedAt: null,
      responseNote: null,
      ...doc,
    };
    deps.savedPlans.push(plan);
    return plan;
  }

  function createListService(overrides: Record<string, unknown> = {}) {
    const deps = createMockDeps({
      getAccountIdentity: vi.fn(async (id: string) => {
        if (id === advisorUserId) {
          return {
            id,
            fullName: "Test Advisor",
            email: "advisor@chronos.example",
            role: "advisor" as const,
            active: true,
          };
        }
        if (id === secondAdvisorUserId) {
          return {
            id,
            fullName: "Second Advisor",
            email: "second.advisor@chronos.example",
            role: "advisor" as const,
            active: true,
          };
        }
        if (id === studentUserId) {
          return {
            id,
            fullName: "Test Advising Student",
            email: "student@chronos.example",
            role: "advising-student" as const,
            active: true,
          };
        }
        return null;
      }),
      ...overrides,
    });
    return { deps, service: createGraduationPlanService(deps) };
  }

  it("shows an advisor their own plans, including private drafts", async () => {
    const { deps, service } = createListService();
    seedPlan(deps, {
      studentUserId,
      advisorUserId,
      status: "draft",
      terms: [],
      totalCreditHours: 0,
    });
    seedPlan(deps, {
      studentUserId,
      advisorUserId,
      status: "submitted",
      terms: [],
      totalCreditHours: 4,
      submittedAt: new Date("2026-11-03T09:00:00.000Z"),
    });
    seedPlan(deps, {
      studentUserId,
      advisorUserId: secondAdvisorUserId,
      status: "submitted",
      terms: [],
      totalCreditHours: 4,
      submittedAt: new Date("2026-11-03T09:00:00.000Z"),
    });

    const items = await service.listPlans({ role: "advisor", id: advisorUserId });

    expect(items).toHaveLength(2);
    expect(items.map((item) => item.status).sort()).toEqual(["draft", "submitted"]);
    expect(items.every((item) => item.advisorUserId === advisorUserId)).toBe(true);
    expect(items[0]!.student.fullName).toBe("Test Advising Student");
    expect(items[0]!.student.studentId).toBe("64-12345");
    expect(items[0]!.advisorName).toBeNull();
  });

  it("shows a coordinator every submitted or decided plan from all advisors, never private drafts", async () => {
    const { deps, service } = createListService();
    seedPlan(deps, {
      studentUserId,
      advisorUserId,
      status: "draft",
      terms: [],
      totalCreditHours: 0,
    });
    seedPlan(deps, {
      studentUserId,
      advisorUserId,
      status: "submitted",
      terms: [],
      totalCreditHours: 4,
      submittedAt: new Date("2026-11-03T09:00:00.000Z"),
    });
    seedPlan(deps, {
      studentUserId,
      advisorUserId: secondAdvisorUserId,
      status: "accepted",
      terms: [],
      totalCreditHours: 4,
      submittedAt: new Date("2026-11-04T09:00:00.000Z"),
      decidedAt: new Date("2026-11-05T09:00:00.000Z"),
    });

    const items = await service.listPlans({ role: "coordinator", id: "coordinator-1" });

    expect(items).toHaveLength(2);
    expect(items.map((item) => item.status).sort()).toEqual(["accepted", "submitted"]);
    expect(items.every((item) => item.status !== "draft")).toBe(true);
    const accepted = items.find((item) => item.advisorUserId === secondAdvisorUserId);
    expect(accepted?.advisorName).toBe("Second Advisor");
    expect(accepted?.decidedAt).toBe("2026-11-05T09:00:00.000Z");
  });

  it("keeps a private draft hidden from another advisor", async () => {
    const { deps, service } = createListService();
    seedPlan(deps, {
      studentUserId,
      advisorUserId,
      status: "draft",
      terms: [],
      totalCreditHours: 0,
    });

    const items = await service.listPlans({ role: "advisor", id: secondAdvisorUserId });

    expect(items).toHaveLength(0);
  });

  it("rejects roles that cannot view graduation plans", async () => {
    const { service } = createListService();

    await expect(
      service.listPlans({ role: "advising-student", id: studentUserId }),
    ).rejects.toThrow(GraduationPlanForbiddenError);
    await expect(service.listPlans({ role: "administrator", id: "admin-1" })).rejects.toThrow(
      GraduationPlanForbiddenError,
    );
  });
});

describe("Graduation plan service - (Coordinator filters)", () => {
  const secondAdvisorUserId = "631000000000000000000003";

  function buildService() {
    const deps = createMockDeps({
      getAccountIdentity: vi.fn(async (id: string) => ({
        id,
        fullName: `Advisor ${id}`,
        email: `${id}@chronos.example`,
        role: "advisor" as const,
        active: true,
      })),
    });
    return { deps, service: createGraduationPlanService(deps) };
  }

  function lastFilter(deps: ReturnType<typeof buildService>["deps"]): Record<string, unknown> {
    const calls = deps.listPlansByFilter.mock.calls as Array<[Record<string, unknown>]>;
    return calls[calls.length - 1]![0];
  }

  it("narrows a coordinator's list to a single submitted status", async () => {
    const { deps, service } = buildService();

    await service.listPlans({ role: "coordinator", id: "coordinator-1" }, { status: "submitted" });

    expect(lastFilter(deps).status).toEqual({ $in: ["submitted"] });
  });

  it("keeps private drafts hidden when a coordinator filters by draft status", async () => {
    const { deps, service } = buildService();

    await service.listPlans({ role: "coordinator", id: "coordinator-1" }, { status: "draft" });

    expect(lastFilter(deps).status).toEqual({ $in: [] });
  });

  it("filters a coordinator's list by a specific advisor", async () => {
    const { deps, service } = buildService();

    await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      { advisorUserId: secondAdvisorUserId },
    );

    expect(lastFilter(deps).advisorUserId).toBe(secondAdvisorUserId);
  });

  it("ignores an advisor filter for an advisor (already scoped to their own plans)", async () => {
    const { deps, service } = buildService();

    await service.listPlans(
      { role: "advisor", id: advisorUserId },
      { advisorUserId: secondAdvisorUserId },
    );

    expect(lastFilter(deps).advisorUserId).toBe(advisorUserId);
  });

  it("bounds a coordinator's list by submission date range", async () => {
    const { deps, service } = buildService();

    await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      {
        submittedFrom: "2026-11-01T00:00:00.000Z",
        submittedTo: "2026-11-30T23:59:59.999Z",
      },
    );

    expect(lastFilter(deps).submittedAt).toEqual({
      $gte: new Date("2026-11-01T00:00:00.000Z"),
      $lte: new Date("2026-11-30T23:59:59.999Z"),
    });
  });

  it("combines status, advisor and submission-date filters with AND semantics", async () => {
    const { deps, service } = buildService();

    await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      {
        status: "accepted",
        advisorUserId: secondAdvisorUserId,
        submittedFrom: "2026-11-01T00:00:00.000Z",
      },
    );

    const filter = lastFilter(deps);
    expect(filter.status).toEqual({ $in: ["accepted"] });
    expect(filter.advisorUserId).toBe(secondAdvisorUserId);
    expect(filter.submittedAt).toEqual({
      $gte: new Date("2026-11-01T00:00:00.000Z"),
    });
  });

  it("lets an advisor filter their own plans by status", async () => {
    const { deps, service } = buildService();

    await service.listPlans({ role: "advisor", id: advisorUserId }, { status: "draft" });

    expect(lastFilter(deps).advisorUserId).toBe(advisorUserId);
    expect(lastFilter(deps).status).toBe("draft");
  });
});

describe("Graduation plan service - (Coordinator search)", () => {
  const secondAdvisorUserId = "631000000000000000000003";

  function buildService(overrides: Record<string, unknown> = {}) {
    const deps = createMockDeps({
      // Simulate the account lookups: "salma" matches the second advisor by
      // name or university email; "64-12345" matches the student ID.
      findAdvisorIdsMatchingSearch: vi.fn(async (term: string) =>
        term.toLowerCase() === "salma" ? [secondAdvisorUserId] : [],
      ),
      findStudentUserIdsMatchingSearch: vi.fn(async (term: string) =>
        term.toLowerCase() === "64-12345" ? [studentUserId] : [],
      ),
      ...overrides,
    });
    return { deps, service: createGraduationPlanService(deps) };
  }

  function lastFilter(deps: ReturnType<typeof buildService>["deps"]): Record<string, unknown> {
    const calls = deps.listPlansByFilter.mock.calls as Array<[Record<string, unknown>]>;
    return calls[calls.length - 1]![0];
  }

  it("resolves an Advisor name or university email search term to advisor ids", async () => {
    const { deps, service } = buildService();

    const items = await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      { search: "  Salma  " },
    );

    expect(deps.findAdvisorIdsMatchingSearch).toHaveBeenCalledWith("Salma");
    expect(deps.findStudentUserIdsMatchingSearch).toHaveBeenCalledWith("Salma");
    expect(lastFilter(deps).$or).toEqual([{ advisorUserId: { $in: [secondAdvisorUserId] } }]);
    expect(items).toHaveLength(0); // no seeded plan belongs to that advisor
  });

  it("resolves a student ID search term to student ids and ORs it with advisor matches", async () => {
    const { deps, service } = buildService();

    await service.listPlans({ role: "coordinator", id: "coordinator-1" }, { search: "64-12345" });

    expect(lastFilter(deps).$or).toEqual([{ studentUserId: { $in: [studentUserId] } }]);
  });

  it("returns no plans when the search term matches neither an advisor nor a student", async () => {
    const { deps, service } = buildService();

    const items = await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      { search: "nobody" },
    );

    expect(items).toEqual([]);
    expect(deps.listPlansByFilter).not.toHaveBeenCalled();
  });

  it("combines the search with status and advisor filters using AND semantics", async () => {
    const { deps, service } = buildService({
      findAdvisorIdsMatchingSearch: vi.fn(async () => [secondAdvisorUserId]),
    });

    await service.listPlans(
      { role: "coordinator", id: "coordinator-1" },
      { status: "accepted", search: "salma" },
    );

    const filter = lastFilter(deps);
    expect(filter.status).toEqual({ $in: ["accepted"] });
    expect(filter.$or).toEqual([{ advisorUserId: { $in: [secondAdvisorUserId] } }]);
  });

  it("ignores a search term for an advisor, who only sees their own plans", async () => {
    const { deps, service } = buildService();

    await service.listPlans({ role: "advisor", id: advisorUserId }, { search: "salma" });

    expect(deps.findAdvisorIdsMatchingSearch).not.toHaveBeenCalled();
    expect(deps.findStudentUserIdsMatchingSearch).not.toHaveBeenCalled();
    expect(lastFilter(deps).advisorUserId).toBe(advisorUserId);
    expect(lastFilter(deps).$or).toBeUndefined();
  });
});

describe("Graduation plan service - getPlanContext available terms", () => {
  it("includes every term from the academic term list, ended ones included", async () => {
    const deps = createMockDeps({
      getAcademicTerms: vi.fn(async () => [
        {
          _id: "t0",
          name: "Spring 2026",
          academicYear: "2025/2026",
          season: "spring" as const,
          endsAt: new Date("2026-04-30T00:00:00.000Z"),
        },
        {
          _id: "t1",
          name: "Winter 2026",
          academicYear: "2025/2026",
          season: "winter" as const,
          endsAt: new Date("2099-08-31T00:00:00.000Z"),
        },
      ]),
    });
    const service = createGraduationPlanService(deps);

    const context = await service.getPlanContext(studentUserId, {
      role: "advisor",
      id: advisorUserId,
    });

    expect(context.availableTerms.map((t) => t.season)).toEqual(["spring", "winter"]);
  });
});

describe("Graduation plan service - (exit exam request)", () => {
  const fullWindowTerms = [
    { _id: "t1", name: "Winter 2026", academicYear: "2026/2027", season: "winter" as const },
    { _id: "t2", name: "Spring 2027", academicYear: "2026/2027", season: "spring" as const },
    { _id: "t3", name: "Summer 2027", academicYear: "2026/2027", season: "summer" as const },
  ];
  // Only Winter and Spring remain before graduation, so a Summer-only course
  // (CSEN 701 in the default history) cannot be repeated.
  const truncatedWindowTerms = fullWindowTerms.slice(0, 2);

  function exitExamDeps(overrides: Record<string, unknown> = {}) {
    return createMockDeps({
      getAcademicTerms: vi.fn(async () => truncatedWindowTerms),
      listFailedCourseCodes: vi.fn(async () => ["CSEN 701"]),
      ...overrides,
    });
  }

  describe("computeExitExamEligibility", () => {
    function baseHistory(): AcademicHistory {
      return {
        student: {
          id: studentUserId,
          fullName: "Test Advising Student",
          studentId: "64-12345",
          advisor: {
            id: advisorUserId,
            fullName: "Test Advisor",
            email: "advisor@chronos.example",
          },
          major: "CS",
          gpa: 2.3,
          completedHours: 110,
          currentSemester: 8,
        },
        completedCourses: [{ code: "CSEN 101", name: "Intro to CS", creditHours: 4, grade: "A" }],
        currentCourses: [],
        remainingCourses: [
          {
            code: "CSEN 601",
            name: "Software Engineering",
            creditHours: 4,
            offeringSeasons: ["winter", "spring"],
            prerequisites: ["CSEN 101"],
          },
          {
            code: "CSEN 602",
            name: "Operating Systems",
            creditHours: 4,
            offeringSeasons: ["spring"],
            prerequisites: ["CSEN 101"],
          },
          {
            code: "CSEN 701",
            name: "Distributed Systems",
            creditHours: 4,
            offeringSeasons: ["summer"],
            prerequisites: ["CSEN 602"],
          },
        ],
      };
    }

    it("blocks a student with no failed remaining courses", () => {
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: fullWindowTerms,
        failedCodes: [],
      });

      expect(result.eligible).toBe(false);
      expect(result.failedRemainingCourses).toHaveLength(0);
      expect(result.blockedReason).toMatch(/no failed remaining courses/);
    });

    it("blocks a student with more than one failed remaining course", () => {
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: fullWindowTerms,
        failedCodes: ["CSEN 601", "CSEN 701"],
      });

      expect(result.eligible).toBe(false);
      expect(result.failedRemainingCourses).toHaveLength(2);
      expect(result.blockedReason).toMatch(/exactly one/);
    });

    it("blocks when the single failed course can still be placed", () => {
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: fullWindowTerms,
        failedCodes: ["CSEN 701"],
      });

      expect(result.eligible).toBe(false);
      expect(result.blockedReason).toMatch(/can still be placed/);
    });

    it("counts an already-ended term from the list as a placement target", () => {
      // Spring 2026 has already ended, but it is still part of the academic
      // term list, so the spring-only CSEN 602 can be placed there and the
      // student is not eligible for an exit exam.
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: [
          {
            academicYear: "2025/2026",
            season: "spring" as const,
            endsAt: new Date("2026-04-30T00:00:00.000Z"),
          },
          {
            academicYear: "2025/2026",
            season: "winter" as const,
            endsAt: new Date("2099-08-31T00:00:00.000Z"),
          },
        ],
        failedCodes: ["CSEN 602"],
      });

      expect(result.eligible).toBe(false);
      expect(result.failedRemainingCourses[0]!.code).toBe("CSEN 602");
      expect(result.blockedReason).toMatch(/can still be placed/);
    });

    it("keeps terms without an endsAt value in the placement window", () => {
      // Backward compatibility: fixtures that omit endsAt are treated as open,
      // so a winter/spring course is still placeable in the full window.
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: fullWindowTerms,
        failedCodes: ["CSEN 602"],
      });

      expect(result.eligible).toBe(false);
      expect(result.blockedReason).toMatch(/can still be placed/);
    });

    it("openAcademicTerms keeps terms without endsAt and drops already-ended terms", () => {
      const now = new Date("2026-11-08T00:00:00.000Z");
      const result = openAcademicTerms(
        [
          {
            season: "spring",
            academicYear: "2025/2026",
            endsAt: new Date("2026-04-30T00:00:00.000Z"),
          },
          { season: "winter", academicYear: "2025/2026" },
          {
            season: "summer",
            academicYear: "2025/2026",
            endsAt: new Date("2027-08-31T00:00:00.000Z"),
          },
        ],
        now,
      );

      expect(result.map((t) => t.season)).toEqual(["winter", "summer"]);
    });

    it("allows when the single failed course is not offered in the remaining window", () => {
      const result = computeExitExamEligibility({
        history: baseHistory(),
        allowedHours: 24,
        academicTerms: truncatedWindowTerms,
        failedCodes: ["CSEN 701"],
      });

      expect(result.eligible).toBe(true);
      expect(result.blockedReason).toBeNull();
      expect(result.failedRemainingCourses[0]!.code).toBe("CSEN 701");
      expect(result.unplaceableReasons.join(" ")).toMatch(/not offered/);
    });

    it("allows when the single failed course exceeds the per-term credit-hour limit", () => {
      const history = baseHistory();
      history.remainingCourses = [
        {
          code: "CSEN 900",
          name: "Capstone",
          creditHours: 30,
          offeringSeasons: ["winter"],
          prerequisites: [],
        },
      ];
      const result = computeExitExamEligibility({
        history,
        allowedHours: 24,
        academicTerms: fullWindowTerms,
        failedCodes: ["CSEN 900"],
      });

      expect(result.eligible).toBe(true);
      expect(result.unplaceableReasons.join(" ")).toMatch(/exceeds the per-term limit/);
    });

    it("allows when an unsatisfied prerequisite is itself not offered in the window", () => {
      const history = baseHistory();
      history.remainingCourses = [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          offeringSeasons: ["winter"],
          prerequisites: ["MATH 900"],
        },
        {
          code: "MATH 900",
          name: "Advanced Numerics",
          creditHours: 3,
          offeringSeasons: ["summer"],
          prerequisites: [],
        },
      ];
      const result = computeExitExamEligibility({
        history,
        allowedHours: 24,
        academicTerms: truncatedWindowTerms,
        failedCodes: ["CSEN 601"],
      });

      expect(result.eligible).toBe(true);
      expect(result.unplaceableReasons.join(" ")).toMatch(/Prerequisite MATH 900/);
    });

    it("ignores prerequisites the student already completed or is taking", () => {
      const history = baseHistory();
      history.remainingCourses = [
        {
          code: "CSEN 601",
          name: "Software Engineering",
          creditHours: 4,
          offeringSeasons: ["winter"],
          prerequisites: ["CSEN 101", "CSEN 501"],
        },
      ];
      history.currentCourses = [{ code: "CSEN 501", name: "Databases", creditHours: 4 }];
      const result = computeExitExamEligibility({
        history,
        allowedHours: 24,
        academicTerms: truncatedWindowTerms,
        failedCodes: ["CSEN 601"],
      });

      expect(result.eligible).toBe(false);
      expect(result.blockedReason).toMatch(/can still be placed/);
    });
  });

  describe("requestExitExam", () => {
    it("creates a pending request for the single unplaceable failed course", async () => {
      const deps = exitExamDeps();
      const service = createGraduationPlanService(deps);

      const request = await service.requestExitExam(advisorUserId, studentUserId, {
        courseCode: "csen 701",
        reason: "  Course is not offered in the next Winter, Spring or Summer term.  ",
      });

      expect(request.status).toBe("pending");
      expect(request.courseCode).toBe("CSEN 701");
      expect(request.course?.code).toBe("CSEN 701");
      expect(request.course?.name).toBe("Distributed Systems");
      expect(request.reason).toBe(
        "Course is not offered in the next Winter, Spring or Summer term.",
      );
      expect(request.responseNote).toBeNull();
      expect(deps.saveExitExamRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          studentUserId,
          advisorUserId,
          courseCode: "CSEN 701",
          status: "pending",
        }),
      );
    });

    it("rejects a non-advisor requester", async () => {
      const service = createGraduationPlanService(exitExamDeps());

      await expect(
        service.requestExitExam(studentUserId, studentUserId, {
          courseCode: "CSEN 701",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(GraduationPlanForbiddenError);
    });

    it("throws not found for a student that is not an advising student", async () => {
      const service = createGraduationPlanService(exitExamDeps());

      await expect(
        service.requestExitExam(advisorUserId, "631000000000000000000099", {
          courseCode: "CSEN 701",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(GraduationPlanNotFoundError);
    });

    it("rejects a student with more than one failed remaining course", async () => {
      const deps = exitExamDeps({
        listFailedCourseCodes: vi.fn(async () => ["CSEN 601", "CSEN 701"]),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.requestExitExam(advisorUserId, studentUserId, {
          courseCode: "CSEN 701",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(/exactly one/);
    });

    it("rejects a request that does not identify the failed course", async () => {
      const service = createGraduationPlanService(exitExamDeps());

      await expect(
        service.requestExitExam(advisorUserId, studentUserId, {
          courseCode: "CSEN 601",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(/must identify/);
    });

    it("rejects when a pending request for the course already exists", async () => {
      const deps = exitExamDeps({
        findPendingExitExamRequest: vi.fn(async () => ({
          courseCode: "CSEN 701",
          status: "pending",
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.requestExitExam(advisorUserId, studentUserId, {
          courseCode: "CSEN 701",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(/pending/);
      expect(deps.saveExitExamRequest).not.toHaveBeenCalled();
    });

    it("rejects when an approved request for the course already exists", async () => {
      const deps = exitExamDeps({
        findLatestExitExamRequest: vi.fn(async () => ({
          courseCode: "CSEN 701",
          status: "approved",
        })),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.requestExitExam(advisorUserId, studentUserId, {
          courseCode: "CSEN 701",
          reason: "Course is not offered in the next terms.",
        }),
      ).rejects.toThrow(/approved/);
    });

    it("allows a new request after the previous one was rejected", async () => {
      const deps = exitExamDeps({
        findLatestExitExamRequest: vi.fn(async () => ({
          courseCode: "CSEN 701",
          status: "rejected",
        })),
      });
      const service = createGraduationPlanService(deps);

      const request = await service.requestExitExam(advisorUserId, studentUserId, {
        courseCode: "CSEN 701",
        reason: "Course is not offered in the next terms.",
      });

      expect(request.status).toBe("pending");
    });

    it("accepts a request when the advisor's plan rows omit the course's season", async () => {
      // The academic term list still contains a summer term, but the advisor's
      // plan has no summer row, so CSEN 701 (summer-only) cannot be placed.
      const deps = exitExamDeps({
        getAcademicTerms: vi.fn(async () => fullWindowTerms),
      });
      const service = createGraduationPlanService(deps);

      const request = await service.requestExitExam(advisorUserId, studentUserId, {
        courseCode: "CSEN 701",
        reason: "No summer term remains in the plan.",
        planTerms: [
          { season: "winter", academicYear: "2026/2027" },
          { season: "spring", academicYear: "2026/2027" },
        ],
      });

      expect(request.status).toBe("pending");
    });

    it("rejects a request when the advisor's plan rows still offer the course's season", async () => {
      const deps = exitExamDeps({
        getAcademicTerms: vi.fn(async () => fullWindowTerms),
      });
      const service = createGraduationPlanService(deps);

      await expect(
        service.requestExitExam(advisorUserId, studentUserId, {
          courseCode: "CSEN 701",
          reason: "No summer term remains in the plan.",
          planTerms: [
            { season: "winter", academicYear: "2026/2027" },
            { season: "spring", academicYear: "2026/2027" },
            { season: "summer", academicYear: "2026/2027" },
          ],
        }),
      ).rejects.toThrow(/can still be placed/);
    });
  });

  describe("listExitExamRequests", () => {
    const requestDoc = {
      _id: "631000000000000000000088",
      studentUserId,
      advisorUserId,
      courseCode: "CSEN 701",
      status: "rejected",
      reason: "Course is not offered in the next terms.",
      responseNote: "Please place the course in Summer 2027 instead.",
      createdAt: new Date("2026-11-08T09:00:00.000Z"),
      updatedAt: new Date("2026-11-08T09:00:00.000Z"),
      decidedAt: new Date("2026-11-09T10:00:00.000Z"),
      decidedBy: "coordinator-1",
    };
    const courses = [
      {
        code: "CSEN 701",
        name: "Distributed Systems",
        creditHours: 4,
        prerequisites: ["CSEN 602"],
        offeringSeasons: ["summer"],
      },
    ];

    it("returns enriched requests for an advisor", async () => {
      const deps = exitExamDeps({
        listExitExamRequestsByStudent: vi.fn(async () => [requestDoc]),
        getCourses: vi.fn(async () => courses),
      });
      const service = createGraduationPlanService(deps);

      const requests = await service.listExitExamRequests(studentUserId, {
        role: "advisor",
        id: advisorUserId,
      });

      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        id: "631000000000000000000088",
        courseCode: "CSEN 701",
        status: "rejected",
        responseNote: "Please place the course in Summer 2027 instead.",
        decidedBy: "coordinator-1",
        createdAt: "2026-11-08T09:00:00.000Z",
        decidedAt: "2026-11-09T10:00:00.000Z",
      });
      expect(requests[0]!.course?.name).toBe("Distributed Systems");
    });

    it("returns enriched requests for a coordinator and the student themself", async () => {
      const deps = exitExamDeps({
        listExitExamRequestsByStudent: vi.fn(async () => [requestDoc]),
        getCourses: vi.fn(async () => courses),
      });
      const service = createGraduationPlanService(deps);

      const coordinatorView = await service.listExitExamRequests(studentUserId, {
        role: "coordinator",
        id: "coordinator-1",
      });
      const selfView = await service.listExitExamRequests(studentUserId, {
        role: "advising-student",
        id: studentUserId,
      });

      expect(coordinatorView).toHaveLength(1);
      expect(selfView).toHaveLength(1);
    });

    it("rejects other roles and unknown students", async () => {
      const service = createGraduationPlanService(exitExamDeps());

      await expect(
        service.listExitExamRequests(studentUserId, { role: "normal-student", id: "other-1" }),
      ).rejects.toThrow(GraduationPlanForbiddenError);

      await expect(
        service.listExitExamRequests("631000000000000000000099", {
          role: "advisor",
          id: advisorUserId,
        }),
      ).rejects.toThrow(GraduationPlanNotFoundError);
    });
  });

  it("exposes failed courses, eligibility and the latest request in the plan context", async () => {
    const deps = exitExamDeps({
      findLatestExitExamRequest: vi.fn(async () => ({
        _id: "631000000000000000000088",
        studentUserId,
        advisorUserId,
        courseCode: "CSEN 701",
        status: "pending",
        reason: "Course is not offered in the next terms.",
        responseNote: null,
        createdAt: new Date("2026-11-08T09:00:00.000Z"),
        updatedAt: new Date("2026-11-08T09:00:00.000Z"),
        decidedAt: null,
        decidedBy: null,
      })),
      getCourses: vi.fn(async () => coursesForContext()),
    });
    const service = createGraduationPlanService(deps);

    const context = await service.getPlanContext(studentUserId, {
      role: "advisor",
      id: advisorUserId,
    });

    expect(context.failedRemainingCourses.map((c) => c.code)).toEqual(["CSEN 701"]);
    expect(context.exitExamEligibility.eligible).toBe(true);
    expect(context.exitExamEligibility.unplaceableReasons.join(" ")).toMatch(/not offered/);
    expect(context.exitExamRequest).toMatchObject({
      id: "631000000000000000000088",
      courseCode: "CSEN 701",
      status: "pending",
    });
    expect(context.exitExamRequest?.course?.name).toBe("Distributed Systems");
  });

  function coursesForContext() {
    return [
      {
        code: "CSEN 701",
        name: "Distributed Systems",
        creditHours: 4,
        prerequisites: ["CSEN 602"],
        offeringSeasons: ["summer"],
      },
    ];
  }
});

describe("Graduation plan service - (Coordinator decision)", () => {
  const coordinatorUserId = "631000000000000000000003";
  const requestId = "631000000000000000000088";

  const pendingRequestDoc = {
    _id: requestId,
    studentUserId,
    advisorUserId,
    courseCode: "CSEN 701",
    status: "pending",
    reason: "Course is not offered in the next Winter, Spring or Summer term.",
    responseNote: null,
    createdAt: new Date("2026-11-08T09:00:00.000Z"),
    updatedAt: new Date("2026-11-08T09:00:00.000Z"),
    decidedAt: null,
    decidedBy: null,
  };

  function decisionDeps(overrides: Record<string, unknown> = {}) {
    return createMockDeps({
      getAccountIdentity: vi.fn(async (id: string) => {
        if (id === coordinatorUserId) {
          return {
            id,
            fullName: "Test Coordinator",
            email: "coordinator@chronos.example",
            role: "coordinator" as const,
            active: true,
          };
        }
        if (id === advisorUserId) {
          return {
            id,
            fullName: "Test Advisor",
            email: "advisor@chronos.example",
            role: "advisor" as const,
            active: true,
          };
        }
        if (id === studentUserId) {
          return {
            id,
            fullName: "Test Advising Student",
            email: "student@chronos.example",
            role: "advising-student" as const,
            active: true,
          };
        }
        return null;
      }),
      findExitExamRequestById: vi.fn(async (id: string) =>
        id === requestId ? pendingRequestDoc : null,
      ),
      decideExitExamRequest: vi.fn(
        async (id: string, studentId: string, doc: Record<string, unknown>) => {
          if (id !== requestId || studentId !== studentUserId) return null;
          return { ...pendingRequestDoc, ...doc, updatedAt: new Date() };
        },
      ),
      getCourses: vi.fn(async () => [
        {
          code: "CSEN 701",
          name: "Distributed Systems",
          creditHours: 4,
          prerequisites: ["CSEN 602"],
          offeringSeasons: ["summer"],
        },
      ]),
      ...overrides,
    });
  }

  it("approves a pending request and records the response note, decision time and decider", async () => {
    const deps = decisionDeps();
    const service = createGraduationPlanService(deps);

    const view = await service.decideExitExam(coordinatorUserId, studentUserId, requestId, {
      decision: "approved",
      responseNote: "  Approved: the course will be covered by an exit exam.  ",
    });

    expect(view.status).toBe("approved");
    expect(view.responseNote).toBe("Approved: the course will be covered by an exit exam.");
    expect(typeof view.decidedAt).toBe("string");
    expect(view.decidedBy).toBe(coordinatorUserId);
    // The view is enriched with the requested course.
    expect(view.courseCode).toBe("CSEN 701");
    expect(view.course?.name).toBe("Distributed Systems");
    expect(deps.decideExitExamRequest).toHaveBeenCalledWith(
      requestId,
      studentUserId,
      expect.objectContaining({
        status: "approved",
        responseNote: "Approved: the course will be covered by an exit exam.",
        decidedBy: coordinatorUserId,
      }),
    );
  });

  it("rejects a pending request with the response note", async () => {
    const deps = decisionDeps();
    const service = createGraduationPlanService(deps);

    const view = await service.decideExitExam(coordinatorUserId, studentUserId, requestId, {
      decision: "rejected",
      responseNote: "Please place the course in a valid term before submitting the plan.",
    });

    expect(view.status).toBe("rejected");
    expect(view.responseNote).toBe(
      "Please place the course in a valid term before submitting the plan.",
    );
    expect(view.decidedBy).toBe(coordinatorUserId);
  });

  it("forbids a non-coordinator (advisor) from deciding", async () => {
    const deps = decisionDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.decideExitExam(advisorUserId, studentUserId, requestId, {
        decision: "approved",
        responseNote: "Approved.",
      }),
    ).rejects.toThrow(GraduationPlanForbiddenError);
    expect(deps.decideExitExamRequest).not.toHaveBeenCalled();
  });

  it("throws not found for a student that is not an advising student", async () => {
    const service = createGraduationPlanService(decisionDeps());

    await expect(
      service.decideExitExam(coordinatorUserId, "631000000000000000000099", requestId, {
        decision: "approved",
        responseNote: "Approved.",
      }),
    ).rejects.toThrow(GraduationPlanNotFoundError);
  });

  it("throws not found when the request does not exist or belongs to another student", async () => {
    const service = createGraduationPlanService(decisionDeps());

    await expect(
      service.decideExitExam(coordinatorUserId, studentUserId, "631000000000000000000077", {
        decision: "approved",
        responseNote: "Approved.",
      }),
    ).rejects.toThrow(GraduationPlanNotFoundError);
  });

  it("throws a validation error when the request has already been decided", async () => {
    const deps = decisionDeps({
      decideExitExamRequest: vi.fn(async () => null),
    });
    const service = createGraduationPlanService(deps);

    await expect(
      service.decideExitExam(coordinatorUserId, studentUserId, requestId, {
        decision: "approved",
        responseNote: "Approved.",
      }),
    ).rejects.toThrow(GraduationPlanValidationError);
  });

  it("throws a validation error for an invalid request id format", async () => {
    const deps = decisionDeps();
    const service = createGraduationPlanService(deps);

    await expect(
      service.decideExitExam(coordinatorUserId, studentUserId, "not-a-request-id", {
        decision: "approved",
        responseNote: "Approved.",
      }),
    ).rejects.toThrow(GraduationPlanValidationError);
    expect(deps.decideExitExamRequest).not.toHaveBeenCalled();
  });
});
