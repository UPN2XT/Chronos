import { describe, expect, it, vi } from "vitest";
import { createExtraCreditHoursService } from "./extra-credit-hours.js";
import { extraHoursRequestHistory } from "./extra-hours-history.js";

const studentA = { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" };
const studentB = { id: "student-b", fullName: "Omar Example", studentId: "64-99999" };

function record(input: {
  id: string;
  studentUserId: string;
  status: "pending" | "awaiting-payment-choice" | "deferred";
  requestedHours?: number | null;
}) {
  return {
    id: input.id,
    studentUserId: input.studentUserId,
    advisorUserId: "advisor-1",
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
    settlementStatus: null,
    eligibilitySnapshot: {
      academicStanding: "good-academic-standing" as const,
      currentCreditHours: 28,
      standardAllowance: 30,
      graduatingWithinOneYear: false,
      allowedExtraHours: 3,
      requestedHours: input.requestedHours === undefined ? 3 : (input.requestedHours ?? 3),
      resultingTotalHours: 31,
      maximumTotalHours: 33,
      absoluteMaximumHours: 34,
      withinAbsoluteMaximum: true,
      eligible: true,
    },
    responseNote: null,
    decidedAt: null,
    submittedAt: new Date("2026-11-06T08:00:00.000Z"),
    requestHistory: extraHoursRequestHistory(input),
  };
}

function serviceFor(students: (typeof studentA)[], records: ReturnType<typeof record>[]) {
  const createRequest = vi.fn();
  const listRequests = vi.fn(async () => records);
  const service = createExtraCreditHoursService(
    { createRequest },
    {
      findStudentsByStudentId: async () => students,
      getIdentity: async () => ({
        id: "advisor-1",
        fullName: "Dr. Nour",
        email: "nour@chronos.example",
        role: "advisor",
        active: true,
      }),
      listRequests,
    },
  );
  return { service, createRequest, listRequests };
}

describe("Extra-hours search", () => {
  it("returns every stored request for the resolved student and no one else", async () => {
    const pending = record({ id: "pending", studentUserId: studentA.id, status: "pending" });
    const deferred = record({ id: "deferred", studentUserId: studentA.id, status: "deferred" });
    const other = record({
      id: "other",
      studentUserId: studentB.id,
      status: "awaiting-payment-choice",
    });
    const { service, createRequest, listRequests } = serviceFor(
      [studentA],
      [pending, deferred, other],
    );

    const results = await service.searchByStudentId("64-12345");

    expect(listRequests).toHaveBeenCalledWith([studentA.id], {});
    expect(results.map((result) => result.id)).toEqual(["pending", "deferred"]);
    expect(results.map((result) => result.status)).toEqual(["pending", "deferred"]);
    expect(results.every((result) => result.student.studentId === "64-12345")).toBe(true);
    expect(results[0]).toMatchObject({
      advisor: { id: "advisor-1", fullName: "Dr. Nour" },
      requestedHours: 3,
      totalCost: 2400,
      courses: [{ courseCode: "CSEN 401", classification: "new", pricePerHour: 800 }],
    });
    expect(pending.status).toBe("pending");
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("returns an empty list when the student ID is unknown or has no requests", async () => {
    const missing = serviceFor([], []);
    expect(await missing.service.searchByStudentId("64-00000")).toEqual([]);
    expect(missing.listRequests).not.toHaveBeenCalled();

    const empty = serviceFor([studentA], []);
    expect(await empty.service.searchByStudentId("64-12345")).toEqual([]);
    expect(empty.createRequest).not.toHaveBeenCalled();
  });

  it("uses the stored course hours when an older request has no requested-hours field", async () => {
    const stored = record({
      id: "legacy",
      studentUserId: studentA.id,
      status: "awaiting-payment-choice",
      requestedHours: null,
    });
    const { service } = serviceFor([studentA], [stored]);
    const [result] = await service.searchByStudentId("64-12345");
    expect(result?.requestedHours).toBe(3);
    expect(result?.status).toBe("awaiting-payment-choice");
  });
});
