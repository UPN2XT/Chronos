import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { getAllStudents } from "./service.js";
import * as schedules from "../schedules/service.js";

afterEach(() => vi.restoreAllMocks());
describe("getAllStudents roster retrieval and search", () => {
  function setupRosterMocks() {
    const student1Id = "507f1f77bcf86cd799439001";
    const student2Id = "507f1f77bcf86cd799439002";
    const student3Id = "507f1f77bcf86cd799439004";
    const student4Id = "507f1f77bcf86cd799439005";
    const student5Id = "507f1f77bcf86cd799439006";
    const student6Id = "507f1f77bcf86cd799439007";
    const advisorId = "507f1f77bcf86cd799439003";

    vi.spyOn(AccountIdentity, "find").mockImplementation((query) => {
      if (query && "role" in query) {
        return {
          lean: async () => [
            {
              _id: { toString: () => student1Id },
              name: "Omar Ahmed",
              email: "omar.ahmed@student.chronos.example",
              role: "normal-student",
            },
            {
              _id: { toString: () => student2Id },
              name: "Mohamed Salah",
              email: "mohamed.salah@student.chronos.example",
              role: "advising-student",
            },
            {
              _id: { toString: () => student3Id },
              name: "Mariam El-Sayed",
              email: "mariam.elsayed@student.chronos.example",
              role: "normal-student",
            },
            {
              _id: { toString: () => student4Id },
              name: "Farida Hassan",
              email: "farida.hassan@student.chronos.example",
              role: "advising-student",
            },
            {
              _id: { toString: () => student5Id },
              name: "Youssef Ibrahim",
              email: "youssef.ibrahim@student.chronos.example",
              role: "normal-student",
            },
            {
              _id: { toString: () => student6Id },
              name: "Nour Mansour",
              email: "nour.mansour@student.chronos.example",
              role: "advising-student",
            },
          ],
        } as unknown as ReturnType<typeof AccountIdentity.find>;
      }
      if (query && "_id" in query) {
        return {
          lean: async () => [
            {
              _id: { toString: () => advisorId },
              name: "Dr. Ayman Mostafa",
              email: "ayman.mostafa@chronos.example",
              role: "advisor",
            },
          ],
        } as unknown as ReturnType<typeof AccountIdentity.find>;
      }
      return { lean: async () => [] } as unknown as ReturnType<typeof AccountIdentity.find>;
    });

    vi.spyOn(StudentProfile, "find").mockReturnValue({
      lean: async () => [
        {
          userId: student1Id,
          studentId: "64-18492",
          major: "CS",
          currentSemester: 4,
          academicStanding: "good-academic-standing",
          assignedAdvisorId: null,
          currentAcademicTermId: "term-2026-fall",
        },
        {
          userId: student2Id,
          studentId: "64-20419",
          major: "DMET",
          currentSemester: 6,
          academicStanding: "probation",
          assignedAdvisorId: advisorId,
          currentAcademicTermId: "term-2026-fall",
        },
        {
          userId: student3Id,
          studentId: "64-15201",
          major: "CS",
          currentSemester: 6,
          academicStanding: "good-academic-standing",
          assignedAdvisorId: null,
          currentAcademicTermId: "term-2026-fall",
        },
        {
          userId: student4Id,
          studentId: "64-30114",
          major: "IET",
          currentSemester: 5,
          academicStanding: "probation",
          assignedAdvisorId: advisorId,
          currentAcademicTermId: "term-2026-fall",
        },
        {
          userId: student5Id,
          studentId: "64-19823",
          major: "DMET",
          currentSemester: 4,
          academicStanding: "good-academic-standing",
          assignedAdvisorId: null,
          currentAcademicTermId: "term-2026-fall",
        },
        {
          userId: student6Id,
          studentId: "64-27351",
          major: "CS",
          currentSemester: 8,
          academicStanding: "good-academic-standing",
          assignedAdvisorId: advisorId,
          currentAcademicTermId: "term-2026-fall",
        },
      ],
    } as unknown as ReturnType<typeof StudentProfile.find>);

    vi.spyOn(schedules, "getScheduleSummary").mockImplementation(async (userId, role) => {
      const statuses = {
        [student1Id]: "schedule-assigned",
        [student2Id]: "ready-for-student-review",
        [student3Id]: "schedule-assigned",
        [student4Id]: "change-request-pending",
        [student5Id]: "swap-request-open",
        [student6Id]: "draft",
      } as const;
      const blockingSteps: Record<string, string | null> = {
        [student4Id]: "Advisor Review",
        [student5Id]: "Peer Match",
        [student6Id]: "Coordinator Approval",
      };
      const status =
        statuses[userId as keyof typeof statuses] ??
        (role === "normal-student" ? "schedule-assigned" : "draft");
      return {
        status,
        blockingStep: blockingSteps[userId] ?? null,
        updatedAt: "2026-09-30T10:00:00.000Z",
      };
    });

    return { student1Id, student2Id, student3Id, student4Id, student5Id, student6Id, advisorId };
  }

  it("fetches normal and advising students with real profiles, advisors, and schedules", async () => {
    const { student1Id, student2Id, advisorId } = setupRosterMocks();

    const roster = await getAllStudents();

    expect(roster).toHaveLength(6);
    expect(roster[0]).toEqual({
      id: student1Id,
      fullName: "Omar Ahmed",
      email: "omar.ahmed@student.chronos.example",
      studentType: "normal-student",
      studentId: "64-18492",
      major: "CS",
      currentSemester: 4,
      academicStanding: "good-academic-standing",
      assignedAdvisor: null,
      accountStatus: "active",
      schedule: {
        status: "schedule-assigned",
        blockingStep: null,
        updatedAt: "2026-09-30T10:00:00.000Z",
      },
    });

    expect(roster[1]).toEqual({
      id: student2Id,
      fullName: "Mohamed Salah",
      email: "mohamed.salah@student.chronos.example",
      studentType: "advising-student",
      studentId: "64-20419",
      major: "DMET",
      currentSemester: 6,
      academicStanding: "probation",
      assignedAdvisor: {
        id: advisorId,
        fullName: "Dr. Ayman Mostafa",
        email: "ayman.mostafa@chronos.example",
      },
      accountStatus: "active",
      schedule: {
        status: "ready-for-student-review",
        blockingStep: null,
        updatedAt: "2026-09-30T10:00:00.000Z",
      },
    });
  });

  it("searches students by student ID", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "64-18492" });
    expect(results).toHaveLength(1);
    expect(results[0]?.studentId).toBe("64-18492");
    expect(results[0]?.fullName).toBe("Omar Ahmed");

    const partial = await getAllStudents({ search: "20419" });
    expect(partial).toHaveLength(1);
    expect(partial[0]?.studentId).toBe("64-20419");
    expect(partial[0]?.fullName).toBe("Mohamed Salah");

    const withoutHyphen = await getAllStudents({ search: "6415201" });
    expect(withoutHyphen).toHaveLength(1);
    expect(withoutHyphen[0]?.studentId).toBe("64-15201");
    expect(withoutHyphen[0]?.fullName).toBe("Mariam El-Sayed");
  });

  it("searches students by full name case-insensitively", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "OMAR AHMED" });
    expect(results).toHaveLength(1);
    expect(results[0]?.fullName).toBe("Omar Ahmed");

    const bySalah = await getAllStudents({ search: "salah" });
    expect(bySalah).toHaveLength(1);
    expect(bySalah[0]?.fullName).toBe("Mohamed Salah");

    const byMariam = await getAllStudents({ search: "Mariam" });
    expect(byMariam).toHaveLength(1);
    expect(byMariam[0]?.fullName).toBe("Mariam El-Sayed");

    const byHassan = await getAllStudents({ search: "Hassan" });
    expect(byHassan).toHaveLength(1);
    expect(byHassan[0]?.fullName).toBe("Farida Hassan");
  });

  it("searches students by university email", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "omar.ahmed@student.chronos.example" });
    expect(results).toHaveLength(1);
    expect(results[0]?.email).toBe("omar.ahmed@student.chronos.example");

    const partial = await getAllStudents({ search: "mohamed.salah@" });
    expect(partial).toHaveLength(1);
    expect(partial[0]?.email).toBe("mohamed.salah@student.chronos.example");

    const byHandle = await getAllStudents({ search: "youssef.ibrahim" });
    expect(byHandle).toHaveLength(1);
    expect(byHandle[0]?.email).toBe("youssef.ibrahim@student.chronos.example");
  });

  it("returns multiple matching students when query matches multiple records", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "student.chronos.example" });
    expect(results).toHaveLength(6);

    const byMansour = await getAllStudents({ search: "Mansour" });
    expect(byMansour).toHaveLength(1);
    expect(byMansour[0]?.fullName).toBe("Nour Mansour");
  });

  it("returns empty array when search query matches no student", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "nonexistent.student" });
    expect(results).toEqual([]);
  });

  it("returns all students when search query is whitespace or empty", async () => {
    setupRosterMocks();
    const resultsWhitespace = await getAllStudents({ search: "   " });
    expect(resultsWhitespace).toHaveLength(6);

    const resultsEmpty = await getAllStudents({ search: "" });
    expect(resultsEmpty).toHaveLength(6);
  });

  it("handles students with null studentId gracefully", async () => {
    const student1Id = "507f1f77bcf86cd799439001";
    vi.spyOn(AccountIdentity, "find").mockImplementation((query) => {
      if (query && "role" in query) {
        return {
          lean: async () => [
            {
              _id: { toString: () => student1Id },
              name: "Unassigned ID Student",
              email: "unassigned@student.chronos.example",
              role: "normal-student",
            },
          ],
        } as unknown as ReturnType<typeof AccountIdentity.find>;
      }
      return { lean: async () => [] } as unknown as ReturnType<typeof AccountIdentity.find>;
    });

    vi.spyOn(StudentProfile, "find").mockReturnValue({
      lean: async () => [
        {
          userId: student1Id,
          studentId: null,
          major: null,
          currentSemester: null,
          assignedAdvisorId: null,
          currentAcademicTermId: null,
        },
      ],
    } as unknown as ReturnType<typeof StudentProfile.find>);

    vi.spyOn(schedules, "getScheduleSummary").mockImplementation(async () => ({
      status: "schedule-assigned",
      blockingStep: null,
      updatedAt: null,
    }));

    const byId = await getAllStudents({ search: "64-18492" });
    expect(byId).toEqual([]);

    const byName = await getAllStudents({ search: "Unassigned" });
    expect(byName).toHaveLength(1);
    expect(byName[0]?.fullName).toBe("Unassigned ID Student");

    const byEmail = await getAllStudents({ search: "unassigned@student" });
    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]?.email).toBe("unassigned@student.chronos.example");
  });

  it("searches with special characters safely without regex errors", async () => {
    setupRosterMocks();
    const resultsWithDots = await getAllStudents({ search: "student.chronos.example" });
    expect(resultsWithDots).toHaveLength(6);

    const resultsWithSymbols = await getAllStudents({ search: "omar+test[0]" });
    expect(resultsWithSymbols).toEqual([]);
  });

  it("returns all matching students when multiple match the query", async () => {
    setupRosterMocks();
    const results = await getAllStudents({ search: "student.chronos.example" });
    expect(results).toHaveLength(6);
    expect(results.map((s) => s.fullName)).toEqual([
      "Omar Ahmed",
      "Mohamed Salah",
      "Mariam El-Sayed",
      "Farida Hassan",
      "Youssef Ibrahim",
      "Nour Mansour",
    ]);
  });

  describe("Filter students by student type, advisor, major, semester, standing, workflow, blocking step, and account status", () => {
    it("filters students by student type (normal vs advising)", async () => {
      setupRosterMocks();

      const normalStudents = await getAllStudents({ studentType: "normal-student" });
      expect(normalStudents).toHaveLength(3);
      expect(normalStudents.every((s) => s.studentType === "normal-student")).toBe(true);
      expect(normalStudents.map((s) => s.fullName)).toEqual([
        "Omar Ahmed",
        "Mariam El-Sayed",
        "Youssef Ibrahim",
      ]);

      const advisingStudents = await getAllStudents({ studentType: "advising-student" });
      expect(advisingStudents).toHaveLength(3);
      expect(advisingStudents.every((s) => s.studentType === "advising-student")).toBe(true);
      expect(advisingStudents.map((s) => s.fullName)).toEqual([
        "Mohamed Salah",
        "Farida Hassan",
        "Nour Mansour",
      ]);
    });

    it("filters students by assigned Advisor (unassigned, assigned, or specific advisor)", async () => {
      const { advisorId } = setupRosterMocks();

      const unassigned = await getAllStudents({ assignedAdvisor: "unassigned" });
      expect(unassigned).toHaveLength(3);
      expect(unassigned.every((s) => s.assignedAdvisor === null)).toBe(true);

      const assigned = await getAllStudents({ assignedAdvisor: "assigned" });
      expect(assigned).toHaveLength(3);
      expect(assigned.every((s) => s.assignedAdvisor !== null)).toBe(true);

      const byAdvisorId = await getAllStudents({ assignedAdvisor: advisorId });
      expect(byAdvisorId).toHaveLength(3);
      expect(byAdvisorId.every((s) => s.assignedAdvisor?.id === advisorId)).toBe(true);

      const byAdvisorName = await getAllStudents({ assignedAdvisor: "Ayman" });
      expect(byAdvisorName).toHaveLength(3);
      expect(byAdvisorName.every((s) => s.assignedAdvisor?.fullName.includes("Ayman"))).toBe(true);
    });

    it("filters students by major", async () => {
      setupRosterMocks();

      const cs = await getAllStudents({ major: "CS" });
      expect(cs).toHaveLength(3);
      expect(cs.map((s) => s.fullName)).toEqual(["Omar Ahmed", "Mariam El-Sayed", "Nour Mansour"]);

      const dmet = await getAllStudents({ major: "DMET" });
      expect(dmet).toHaveLength(2);
      expect(dmet.map((s) => s.fullName)).toEqual(["Mohamed Salah", "Youssef Ibrahim"]);

      const iet = await getAllStudents({ major: "IET" });
      expect(iet).toHaveLength(1);
      expect(iet[0]?.fullName).toBe("Farida Hassan");

      const none = await getAllStudents({ major: "Architecture" });
      expect(none).toEqual([]);
    });

    it("filters students by current semester", async () => {
      setupRosterMocks();

      const sem4 = await getAllStudents({ currentSemester: 4 });
      expect(sem4).toHaveLength(2);
      expect(sem4.map((s) => s.fullName)).toEqual(["Omar Ahmed", "Youssef Ibrahim"]);

      const sem5 = await getAllStudents({ currentSemester: 5 });
      expect(sem5).toHaveLength(1);
      expect(sem5[0]?.fullName).toBe("Farida Hassan");

      const sem6 = await getAllStudents({ currentSemester: 6 });
      expect(sem6).toHaveLength(2);
      expect(sem6.map((s) => s.fullName)).toEqual(["Mohamed Salah", "Mariam El-Sayed"]);

      const sem8 = await getAllStudents({ currentSemester: 8 });
      expect(sem8).toHaveLength(1);
      expect(sem8[0]?.fullName).toBe("Nour Mansour");
    });

    it("filters students by academic standing", async () => {
      setupRosterMocks();

      const probation = await getAllStudents({ academicStanding: "probation" });
      expect(probation).toHaveLength(2);
      expect(probation.map((s) => s.fullName)).toEqual(["Mohamed Salah", "Farida Hassan"]);

      const goodStanding = await getAllStudents({ academicStanding: "good-academic-standing" });
      expect(goodStanding).toHaveLength(4);
      expect(goodStanding.map((s) => s.fullName)).toEqual([
        "Omar Ahmed",
        "Mariam El-Sayed",
        "Youssef Ibrahim",
        "Nour Mansour",
      ]);
    });

    it("filters students by workflow status", async () => {
      setupRosterMocks();

      const assigned = await getAllStudents({ workflowStatus: "schedule-assigned" });
      expect(assigned).toHaveLength(2);
      expect(assigned.map((s) => s.fullName)).toEqual(["Omar Ahmed", "Mariam El-Sayed"]);

      const review = await getAllStudents({ workflowStatus: "ready-for-student-review" });
      expect(review).toHaveLength(1);
      expect(review[0]?.fullName).toBe("Mohamed Salah");

      const changeReq = await getAllStudents({ workflowStatus: "change-request-pending" });
      expect(changeReq).toHaveLength(1);
      expect(changeReq[0]?.fullName).toBe("Farida Hassan");

      const swapOpen = await getAllStudents({ workflowStatus: "swap-request-open" });
      expect(swapOpen).toHaveLength(1);
      expect(swapOpen[0]?.fullName).toBe("Youssef Ibrahim");

      const draft = await getAllStudents({ workflowStatus: "draft" });
      expect(draft).toHaveLength(1);
      expect(draft[0]?.fullName).toBe("Nour Mansour");
    });

    it("filters students by blocking step", async () => {
      setupRosterMocks();

      const noBlock = await getAllStudents({ blockingStep: "none" });
      expect(noBlock).toHaveLength(3);
      expect(noBlock.every((s) => s.schedule.blockingStep === null)).toBe(true);

      const hasBlock = await getAllStudents({ blockingStep: "blocked" });
      expect(hasBlock).toHaveLength(3);
      expect(hasBlock.every((s) => Boolean(s.schedule.blockingStep))).toBe(true);

      const advisorReview = await getAllStudents({ blockingStep: "Advisor Review" });
      expect(advisorReview).toHaveLength(1);
      expect(advisorReview[0]?.fullName).toBe("Farida Hassan");

      const coordApproval = await getAllStudents({ blockingStep: "Coordinator" });
      expect(coordApproval).toHaveLength(1);
      expect(coordApproval[0]?.fullName).toBe("Nour Mansour");
    });

    it("filters students by account status (active vs inactive)", async () => {
      const student1Id = "507f1f77bcf86cd799439001";
      const student2Id = "507f1f77bcf86cd799439002";

      vi.spyOn(AccountIdentity, "find").mockImplementation((query) => {
        if (query && "role" in query) {
          return {
            lean: async () => [
              {
                _id: { toString: () => student1Id },
                name: "Active Student",
                email: "active@student.chronos.example",
                role: "normal-student",
                active: true,
              },
              {
                _id: { toString: () => student2Id },
                name: "Inactive Student",
                email: "inactive@student.chronos.example",
                role: "normal-student",
                active: false,
              },
            ],
          } as unknown as ReturnType<typeof AccountIdentity.find>;
        }
        return { lean: async () => [] } as unknown as ReturnType<typeof AccountIdentity.find>;
      });

      vi.spyOn(StudentProfile, "find").mockReturnValue({
        lean: async () => [
          {
            userId: student1Id,
            studentId: "64-10001",
            major: "CS",
            currentSemester: 4,
            academicStanding: "good-academic-standing",
            enrollmentStatus: "inactive",
            assignedAdvisorId: null,
            currentAcademicTermId: null,
          },
          {
            userId: student2Id,
            studentId: "64-10002",
            major: "CS",
            currentSemester: 4,
            academicStanding: "good-academic-standing",
            enrollmentStatus: "active",
            assignedAdvisorId: null,
            currentAcademicTermId: null,
          },
        ],
      } as unknown as ReturnType<typeof StudentProfile.find>);

      vi.spyOn(schedules, "getScheduleSummary").mockResolvedValue({
        status: "schedule-assigned",
        blockingStep: null,
        updatedAt: null,
      });

      const activeOnly = await getAllStudents({ accountStatus: "active" });
      expect(activeOnly).toHaveLength(1);
      expect(activeOnly[0]?.fullName).toBe("Active Student");
      expect(activeOnly[0]?.accountStatus).toBe("active");

      const inactiveOnly = await getAllStudents({ accountStatus: "inactive" });
      expect(inactiveOnly).toHaveLength(1);
      expect(inactiveOnly[0]?.fullName).toBe("Inactive Student");
      expect(inactiveOnly[0]?.accountStatus).toBe("inactive");
    });

    it("combines multiple filter criteria concurrently (AND logic)", async () => {
      setupRosterMocks();

      const filtered = await getAllStudents({
        studentType: "advising-student",
        major: "DMET",
        academicStanding: "probation",
      });
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.fullName).toBe("Mohamed Salah");

      const csSem4 = await getAllStudents({
        major: "CS",
        currentSemester: 4,
        academicStanding: "good-academic-standing",
      });
      expect(csSem4).toHaveLength(1);
      expect(csSem4[0]?.fullName).toBe("Omar Ahmed");

      const noMatch = await getAllStudents({
        studentType: "normal-student",
        academicStanding: "probation",
      });
      expect(noMatch).toEqual([]);
    });

    it("combines text search with filter criteria", async () => {
      setupRosterMocks();

      const searchAndMajor = await getAllStudents({
        search: "Mariam",
        major: "CS",
      });
      expect(searchAndMajor).toHaveLength(1);
      expect(searchAndMajor[0]?.fullName).toBe("Mariam El-Sayed");

      const searchAndWrongMajor = await getAllStudents({
        search: "Mariam",
        major: "DMET",
      });
      expect(searchAndWrongMajor).toEqual([]);
    });
  });
});
