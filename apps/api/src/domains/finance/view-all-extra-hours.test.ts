import { describe, expect, it, vi } from "vitest";
import {
  ABSOLUTE_MAXIMUM_HOURS,
  createExtraCreditHoursService,
  eligibilitySnapshotFromEvaluation,
  toCoordinatorEligibility,
  type ExtraHoursEligibilitySnapshot,
} from "./extra-credit-hours.js";
import { KNOWN_DEMO_ELIGIBILITY_HOURS } from "./extra-hours-eligibility-migration.js";
import { extraHoursRequestHistory } from "./extra-hours-history.js";
import {
  coordinatorExtraHoursRequestSchema,
  extraCreditHoursSearchQuerySchema,
  extraHoursEligibilitySnapshotSchema,
} from "./contract.js";

const studentA = { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" };
const studentB = { id: "student-b", fullName: "Omar Example", studentId: "64-99999" };

const snapshotA: ExtraHoursEligibilitySnapshot = eligibilitySnapshotFromEvaluation({
  academicStanding: "good-academic-standing",
  currentCreditHours: 28,
  standardAllowance: 30,
  graduatingWithinOneYear: false,
  maximumTotalHours: 33,
  requestedHours: 3,
});

const snapshotB: ExtraHoursEligibilitySnapshot = eligibilitySnapshotFromEvaluation({
  academicStanding: "good-academic-standing",
  currentCreditHours: 30,
  standardAllowance: 30,
  graduatingWithinOneYear: true,
  maximumTotalHours: ABSOLUTE_MAXIMUM_HOURS,
  requestedHours: 4,
});

function record(input: {
  id: string;
  studentUserId: string;
  advisorUserId?: string | null;
  status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "rejected";
  settlementStatus?: "outstanding" | "settled" | "cancelled" | null;
  requestedHours?: number | null;
  submittedAt?: Date;
  eligibilitySnapshot?:
    | ExtraHoursEligibilitySnapshot
    | Partial<ExtraHoursEligibilitySnapshot>
    | null;
}) {
  return {
    id: input.id,
    studentUserId: input.studentUserId,
    advisorUserId: input.advisorUserId === undefined ? "advisor-1" : input.advisorUserId,
    academicTermId: "term-1",
    status: input.status,
    courses: [
      {
        courseCode: "CSEN 401",
        courseName: "Algorithms",
        creditHours: 3,
        classification: "new" as const,
        pricePerHour: 800,
        subtotal: 2400,
      },
    ],
    requestedHours: input.requestedHours === undefined ? 3 : input.requestedHours,
    totalCost: 2400,
    settlementStatus: input.settlementStatus ?? null,
    eligibilitySnapshot:
      input.eligibilitySnapshot === undefined ? snapshotA : input.eligibilitySnapshot,
    responseNote: input.status === "rejected" ? "Not approved." : null,
    decidedAt: input.status === "pending" ? null : new Date("2026-11-07T10:00:00.000Z"),
    submittedAt: input.submittedAt ?? new Date("2026-11-06T08:00:00.000Z"),
    requestHistory: extraHoursRequestHistory({
      status: input.status,
      responseNote: input.status === "rejected" ? "Not approved." : null,
      decidedAt: input.status === "pending" ? null : new Date("2026-11-07T10:00:00.000Z"),
      approvedAt:
        input.status === "pending" || input.status === "rejected"
          ? null
          : new Date("2026-11-07T10:00:00.000Z"),
    }),
  };
}

function serviceFor(input: {
  byStudentId?: (typeof studentA)[];
  byUserIds?: (typeof studentA)[];
  records: ReturnType<typeof record>[];
  identities?: Record<string, string | null>;
}) {
  const createRequest = vi.fn();
  const listRequests = vi.fn(async () => input.records);
  const service = createExtraCreditHoursService(
    { createRequest },
    {
      findStudentsByStudentId: async () => input.byStudentId ?? [],
      findStudentsByUserIds: async () => input.byUserIds ?? [],
      getIdentity: async (id) => ({
        id,
        fullName: input.identities?.[id] ?? "Dr. Nour",
        email: `${id}@chronos.example`,
        role: "advisor",
        active: true,
      }),
      listRequests,
    },
  );
  return { service, createRequest, listRequests };
}

describe("Eligibility snapshot", () => {
  it("captures canonical academic eligibility facts for a non-probation student", () => {
    expect(snapshotA).toEqual({
      academicStanding: "good-academic-standing",
      currentCreditHours: 28,
      standardAllowance: 30,
      graduatingWithinOneYear: false,
      allowedExtraHours: 3,
      requestedHours: 3,
      resultingTotalHours: 31,
      maximumTotalHours: 33,
      absoluteMaximumHours: ABSOLUTE_MAXIMUM_HOURS,
      withinAbsoluteMaximum: true,
      eligible: true,
    });
    expect(extraHoursEligibilitySnapshotSchema.parse(snapshotA)).toEqual(snapshotA);
  });

  it("defines fixture hours for every known Chronos demo ExtraHoursRequest key", () => {
    expect(Object.keys(KNOWN_DEMO_ELIGIBILITY_HOURS).length).toBeGreaterThanOrEqual(6);
    for (const hours of Object.values(KNOWN_DEMO_ELIGIBILITY_HOURS)) {
      expect(hours).toBeGreaterThan(0);
    }
  });

  it("maps complete, partial, and missing stored evidence without inventing values", () => {
    expect(toCoordinatorEligibility(snapshotA)).toEqual({ recorded: true, ...snapshotA });
    expect(
      toCoordinatorEligibility({
        currentCreditHours: 28,
        requestedHours: 3,
      }),
    ).toEqual({
      recorded: false,
      academicStanding: null,
      currentCreditHours: 28,
      standardAllowance: null,
      graduatingWithinOneYear: null,
      allowedExtraHours: null,
      requestedHours: 3,
      resultingTotalHours: null,
      maximumTotalHours: null,
      absoluteMaximumHours: null,
      withinAbsoluteMaximum: null,
      eligible: null,
    });
    expect(toCoordinatorEligibility(null)).toMatchObject({
      recorded: false,
      eligible: null,
      currentCreditHours: null,
    });
  });
});

describe("View all extra-hours requests", () => {
  it("lists every matching request including historical rows without snapshots", async () => {
    const pending = record({ id: "pending", studentUserId: studentA.id, status: "pending" });
    const deferred = record({
      id: "deferred",
      studentUserId: studentB.id,
      advisorUserId: "advisor-2",
      status: "deferred",
      settlementStatus: "outstanding",
      requestedHours: 4,
      eligibilitySnapshot: snapshotB,
      submittedAt: new Date("2026-11-05T08:00:00.000Z"),
    });
    const historical = record({
      id: "historical",
      studentUserId: studentA.id,
      advisorUserId: "advisor-2",
      status: "pending",
      eligibilitySnapshot: null,
    });
    const partial = record({
      id: "partial",
      studentUserId: studentB.id,
      status: "paid",
      settlementStatus: "settled",
      eligibilitySnapshot: { currentCreditHours: 27, requestedHours: 3 },
    });
    const rejected = record({
      id: "rejected",
      studentUserId: studentA.id,
      status: "rejected",
    });
    const { service, createRequest, listRequests } = serviceFor({
      byUserIds: [studentA, studentB],
      records: [pending, deferred, historical, partial, rejected],
      identities: { "advisor-1": "Dr. Nour", "advisor-2": "Dr. Samir" },
    });

    const results = await service.searchByStudentId(undefined);

    expect(listRequests).toHaveBeenCalledWith(null, {});
    expect(results).toHaveLength(5);
    expect(results.map((result) => result.id)).toEqual([
      "pending",
      "deferred",
      "historical",
      "partial",
      "rejected",
    ]);
    expect(results[0]?.eligibility).toEqual({ recorded: true, ...snapshotA });
    expect(results[1]?.eligibility).toEqual({ recorded: true, ...snapshotB });
    expect(results[2]?.eligibility).toMatchObject({
      recorded: false,
      eligible: null,
      currentCreditHours: null,
    });
    expect(results[3]?.eligibility).toMatchObject({
      recorded: false,
      currentCreditHours: 27,
      requestedHours: 3,
      eligible: null,
    });
    expect(results[4]?.eligibility).toEqual({ recorded: true, ...snapshotA });
    for (const result of results) {
      expect(coordinatorExtraHoursRequestSchema.parse(result).eligibility).toEqual(
        result.eligibility,
      );
    }
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("keeps each request's own eligibility snapshot and does not cross-assign students", async () => {
    const first = record({
      id: "first",
      studentUserId: studentA.id,
      status: "pending",
      eligibilitySnapshot: snapshotA,
    });
    const second = record({
      id: "second",
      studentUserId: studentB.id,
      advisorUserId: "advisor-2",
      status: "pending",
      requestedHours: 4,
      eligibilitySnapshot: snapshotB,
    });
    const { service } = serviceFor({
      byUserIds: [studentA, studentB],
      records: [first, second],
    });
    const results = await service.searchByStudentId();
    expect(results[0]?.eligibility).toEqual({ recorded: true, ...snapshotA });
    expect(results[1]?.eligibility).toEqual({ recorded: true, ...snapshotB });
  });

  it("returns an empty collection only when no requests exist", async () => {
    const { service, listRequests } = serviceFor({ byUserIds: [], records: [] });
    expect(await service.searchByStudentId()).toEqual([]);
    expect(listRequests).toHaveBeenCalledWith(null, {});
  });

  it("accepts an empty query for the all-request view and still validates student IDs", () => {
    expect(extraCreditHoursSearchQuerySchema.parse({})).toEqual({});
    expect(extraCreditHoursSearchQuerySchema.parse({ studentId: " 64-12345 " })).toEqual({
      studentId: "64-12345",
    });
    expect(() => extraCreditHoursSearchQuerySchema.parse({ studentId: "64-123" })).toThrow(
      /XX-XXXX/,
    );
  });

  it("finds historical and current requests for a student ID search", async () => {
    const current = record({ id: "current", studentUserId: studentA.id, status: "pending" });
    const historical = record({
      id: "historical",
      studentUserId: studentA.id,
      status: "deferred",
      settlementStatus: "outstanding",
      eligibilitySnapshot: null,
    });
    const other = record({ id: "other", studentUserId: studentB.id, status: "pending" });
    const { service, listRequests } = serviceFor({
      byStudentId: [studentA],
      byUserIds: [studentA],
      records: [current, historical],
    });
    const results = await service.searchByStudentId("64-12345");
    expect(listRequests).toHaveBeenCalledWith([studentA.id], {});
    expect(results.map((result) => result.id)).toEqual(["current", "historical"]);
    expect(results.find((result) => result.id === "historical")?.eligibility.recorded).toBe(false);
    expect(other.id).toBe("other");
  });

  it("filters mixed historical and current requests without dropping either", async () => {
    const approvedCurrent = record({
      id: "approved-current",
      studentUserId: studentA.id,
      status: "paid",
      settlementStatus: "settled",
    });
    const approvedHistorical = record({
      id: "approved-historical",
      studentUserId: studentA.id,
      status: "deferred",
      settlementStatus: "outstanding",
      eligibilitySnapshot: null,
    });
    const { service, listRequests } = serviceFor({
      byStudentId: [studentA],
      records: [approvedCurrent, approvedHistorical],
    });
    const results = await service.searchByStudentId("64-12345", { decision: "approved" });
    expect(listRequests).toHaveBeenCalledWith([studentA.id], { decision: "approved" });
    expect(results).toHaveLength(2);
    expect(results.map((result) => result.id)).toEqual(["approved-current", "approved-historical"]);
  });

  it("keeps pending historical requests visible for decision actions", async () => {
    const historicalPending = record({
      id: "historical-pending",
      studentUserId: studentA.id,
      status: "pending",
      eligibilitySnapshot: null,
    });
    const { service } = serviceFor({
      byUserIds: [studentA],
      records: [historicalPending],
    });
    const [result] = await service.searchByStudentId();
    expect(result?.id).toBe("historical-pending");
    expect(result?.status).toBe("pending");
    expect(result?.decision).toBe("pending");
    expect(result?.eligibility.recorded).toBe(false);
  });
});

describe("Submission eligibility persistence via create", () => {
  const advisor = { id: "bbbbbbbbbbbbbbbbbbbbbbbb", role: "advisor" };
  const studentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const catalogue = [
    { code: "CSEN 401", name: "Networks", creditHours: 3 },
    { code: "MATH 201", name: "Mathematics", creditHours: 4 },
  ];

  it("persists eligibilitySnapshot on every create and lists that exact evidence", async () => {
    let persistedSnapshot: ExtraHoursEligibilitySnapshot | undefined;
    const createRequest = vi.fn(
      async (doc: { eligibilitySnapshot: ExtraHoursEligibilitySnapshot }) => {
        persistedSnapshot = doc.eligibilitySnapshot;
        return {
          id: "request-1",
          submittedAt: new Date("2026-11-06T08:00:00.000Z"),
        };
      },
    );
    const service = createExtraCreditHoursService({
      getStudent: vi.fn(async () => ({
        id: studentId,
        fullName: "Nour Adel",
        studentId: "64-10002",
        studentType: "advising-student" as const,
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: "term-1",
      })),
      getProfile: vi.fn(async () => ({
        academicStanding: "good-academic-standing" as const,
        currentSemester: 5,
      })),
      isAssignedAdvisor: vi.fn(async () => true),
      getCreditLoad: vi.fn(async () => ({
        academicTermId: "term-1",
        totalCreditHours: 28,
        courseCodes: ["CSEN 101"],
      })),
      hasAcceptedPlan: vi.fn(async () => false),
      getCourses: vi.fn(async (codes: readonly string[]) =>
        catalogue.filter((course) => codes.includes(course.code)),
      ),
      listCourses: vi.fn(async () => catalogue),
      listPriorCourseCodes: vi.fn(async () => []),
      createRequest,
    });
    await service.createRequest(advisor, {
      studentId,
      courseCodes: ["CSEN 401"],
      requestedHours: 3,
    });
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        eligibilitySnapshot: expect.objectContaining({
          currentCreditHours: 28,
          requestedHours: 3,
          resultingTotalHours: 31,
          maximumTotalHours: 33,
          eligible: true,
        }),
      }),
    );

    const listService = createExtraCreditHoursService(
      { createRequest: vi.fn() },
      {
        findStudentsByStudentId: async () => [],
        findStudentsByUserIds: async () => [
          { id: studentId, fullName: "Nour Adel", studentId: "64-10002" },
        ],
        getIdentity: async (id) => ({
          id,
          fullName: "Dr. Nour",
          email: "advisor@chronos.example",
          role: "advisor",
          active: true,
        }),
        listRequests: async () => [
          {
            id: "request-1",
            studentUserId: studentId,
            advisorUserId: advisor.id,
            academicTermId: "term-1",
            status: "pending" as const,
            courses: [
              {
                courseCode: "CSEN 401",
                courseName: "Networks",
                creditHours: 3,
                classification: "new" as const,
                pricePerHour: 800,
                subtotal: 2400,
              },
            ],
            requestedHours: 3,
            totalCost: 2400,
            settlementStatus: null,
            eligibilitySnapshot: persistedSnapshot!,
            responseNote: null,
            decidedAt: null,
            submittedAt: new Date("2026-11-06T08:00:00.000Z"),
            requestHistory: extraHoursRequestHistory({ status: "pending" }),
          },
        ],
      },
    );
    const [listed] = await listService.searchByStudentId();
    expect(listed?.eligibility).toEqual({ recorded: true, ...snapshotA });
    expect(listed?.eligibility).not.toMatchObject({
      currentCreditHours: 32,
      graduatingWithinOneYear: true,
    });
  });

  it("requires createRequest to receive eligibilitySnapshot", async () => {
    const createRequest = vi.fn(async () => ({
      id: "request-1",
      submittedAt: new Date("2026-11-06T08:00:00.000Z"),
    }));
    const service = createExtraCreditHoursService({
      getStudent: vi.fn(async () => ({
        id: studentId,
        fullName: "Nour Adel",
        studentId: "64-10002",
        studentType: "advising-student" as const,
        major: "CS",
        currentSemester: 5,
        currentAcademicTermId: "term-1",
      })),
      getProfile: vi.fn(async () => ({
        academicStanding: "good-academic-standing" as const,
        currentSemester: 5,
      })),
      isAssignedAdvisor: vi.fn(async () => true),
      getCreditLoad: vi.fn(async () => ({
        academicTermId: "term-1",
        totalCreditHours: 28,
        courseCodes: ["CSEN 101"],
      })),
      hasAcceptedPlan: vi.fn(async () => false),
      getCourses: vi.fn(async (codes: readonly string[]) =>
        catalogue.filter((course) => codes.includes(course.code)),
      ),
      listCourses: vi.fn(async () => catalogue),
      listPriorCourseCodes: vi.fn(async () => []),
      createRequest,
    });
    await service.createRequest(advisor, {
      studentId,
      courseCodes: ["CSEN 401"],
      requestedHours: 3,
    });
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({ eligibilitySnapshot: snapshotA }),
    );
  });

  it("does not change an existing submission snapshot when current student state changes", async () => {
    const { service } = serviceFor({
      byUserIds: [studentA],
      records: [
        record({
          id: "immutable",
          studentUserId: studentA.id,
          status: "pending",
          eligibilitySnapshot: snapshotA,
        }),
      ],
    });
    const [listed] = await service.searchByStudentId();
    expect(listed?.eligibility).toEqual({ recorded: true, ...snapshotA });
    expect(listed?.eligibility).not.toMatchObject({
      currentCreditHours: 99,
      graduatingWithinOneYear: true,
    });
  });
});
