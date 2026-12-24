import { describe, expect, it, vi } from "vitest";
import { createExtraCreditHoursService, type ExtraCreditHoursDeps } from "./extra-credit-hours.js";

const coordinator = { id: "cccccccccccccccccccccccc", role: "coordinator" };
const studentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const requestId = "dddddddddddddddddddddddd";

const newCourse = {
  courseCode: "CSEN 401",
  courseName: "Networks",
  creditHours: 3,
  classification: "new" as const,
  pricePerHour: 800,
  subtotal: 2400,
};

function pendingRequest(
  overrides: Partial<{
    status: "pending" | "awaiting-payment-choice" | "deferred" | "rejected";
    courses: Array<{
      courseCode: string;
      courseName: string;
      creditHours: number;
      classification: "repeated" | "new";
      pricePerHour: number;
      subtotal: number;
    }>;
    requestedHours: number;
    totalCost: number;
    academicTermId: string;
  }> = {},
) {
  return {
    id: requestId,
    studentUserId: studentId,
    academicTermId: "term-1",
    status: "pending" as const,
    courses: [newCourse],
    requestedHours: 3,
    totalCost: 2400,
    responseNote: null,
    decidedAt: null,
    approvedAt: null,
    ...overrides,
  };
}

function setup(
  request: ReturnType<typeof pendingRequest> | null = pendingRequest(),
  options: {
    standing?: "good-academic-standing" | "probation";
    currentHours?: number;
    scheduled?: string[];
    graduating?: boolean;
    prior?: string[];
    termId?: string | null;
    catalogueHours?: number;
    claim?: "once" | "conflict";
  } = {},
) {
  const createRequest = vi.fn();
  let claims = 0;
  const claimDecision = vi.fn(
    async (
      _id: string,
      write: {
        status: "awaiting-payment-choice" | "rejected";
        responseNote: string;
        decidedAt: Date;
        approvedAt?: Date;
      },
    ) => {
      claims += 1;
      if (options.claim === "conflict" || claims > 1) return null;
      return {
        ...(request ?? pendingRequest()),
        status: write.status,
        responseNote: write.responseNote,
        decidedAt: write.decidedAt,
        approvedAt: write.approvedAt ?? null,
      };
    },
  );
  const deps: ExtraCreditHoursDeps = {
    getStudent: vi.fn(async () => ({
      id: studentId,
      fullName: "Nour Adel",
      studentId: "64-10002",
      studentType: "advising-student" as const,
      major: "CS",
      currentSemester: 5,
      currentAcademicTermId: options.termId === undefined ? "term-1" : options.termId,
    })),
    getProfile: vi.fn(async () => ({
      academicStanding: options.standing ?? "good-academic-standing",
      currentSemester: 5,
    })),
    isAssignedAdvisor: vi.fn(async () => true),
    getCreditLoad: vi.fn(async () => ({
      academicTermId: options.termId === undefined ? "term-1" : options.termId,
      totalCreditHours: options.currentHours ?? 28,
      courseCodes: options.scheduled ?? ["CSEN 101"],
    })),
    hasAcceptedPlan: vi.fn(async () => options.graduating ?? false),
    getCourses: vi.fn(async () => [
      {
        code: "CSEN 401",
        name: "Networks",
        creditHours: options.catalogueHours ?? 3,
      },
    ]),
    listCourses: vi.fn(async () => []),
    listPriorCourseCodes: vi.fn(async () => options.prior ?? []),
    createRequest,
  };
  const service = createExtraCreditHoursService(
    deps,
    {},
    { findRequest: vi.fn(async () => request), claimDecision },
  );
  return { service, claimDecision, createRequest, deps };
}

describe("Extra-hours decision", () => {
  it("approves a pending request, stores the trimmed note, and leaves settlement unset", async () => {
    const { service, claimDecision, createRequest } = setup();
    const result = await service.decideRequest(coordinator, requestId, {
      decision: "approved",
      responseNote: "  Eligibility and cost confirmed.  ",
    });
    expect(result).toMatchObject({
      id: requestId,
      status: "awaiting-payment-choice",
      decision: "approved",
      responseNote: "Eligibility and cost confirmed.",
      settlementOption: null,
      settlementStatus: null,
    });
    expect(result.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(claimDecision).toHaveBeenCalledWith(
      requestId,
      expect.objectContaining({
        status: "awaiting-payment-choice",
        responseNote: "Eligibility and cost confirmed.",
        approvedAt: expect.any(Date),
      }),
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("rejects a pending request without making it available for settlement", async () => {
    const { service, claimDecision, deps } = setup();
    const result = await service.decideRequest(coordinator, requestId, {
      decision: "rejected",
      responseNote: "The selected hours are not approved.",
    });
    expect(result).toMatchObject({
      status: "rejected",
      decision: "rejected",
      responseNote: "The selected hours are not approved.",
      settlementOption: null,
      settlementStatus: null,
    });
    const write = claimDecision.mock.calls[0]?.[1];
    expect(write).toMatchObject({ status: "rejected" });
    expect(write).not.toHaveProperty("approvedAt");
    expect(deps.getCreditLoad).not.toHaveBeenCalled();
  });

  it("rejects a blank, whitespace-only, or oversized note before writing", async () => {
    const { service, claimDecision } = setup();
    await expect(
      service.decideRequest(coordinator, requestId, { decision: "approved", responseNote: "   " }),
    ).rejects.toMatchObject({ status: 400, message: "Enter a response note." });
    await expect(
      service.decideRequest(coordinator, requestId, {
        decision: "rejected",
        responseNote: "x".repeat(501),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(claimDecision).not.toHaveBeenCalled();
  });

  it.each(["awaiting-payment-choice", "deferred", "rejected"] as const)(
    "does not decide a request that is already %s",
    async (status) => {
      const { service, claimDecision } = setup(pendingRequest({ status }));
      await expect(
        service.decideRequest(coordinator, requestId, {
          decision: status === "rejected" ? "approved" : "rejected",
          responseNote: "Second decision.",
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: "This extra-hours request has already been decided.",
      });
      expect(claimDecision).not.toHaveBeenCalled();
    },
  );

  it("rejects a stale second decision when the pending claim loses", async () => {
    const { service } = setup(pendingRequest(), { claim: "conflict" });
    await expect(
      service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Too late.",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { service, claimDecision } = setup();
      await expect(
        service.decideRequest({ id: coordinator.id, role }, requestId, {
          decision: "approved",
          responseNote: "Not allowed.",
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(claimDecision).not.toHaveBeenCalled();
    },
  );

  it("rejects a malformed identifier and a missing request", async () => {
    const malformed = setup();
    await expect(
      malformed.service.decideRequest(coordinator, "not-an-id", {
        decision: "rejected",
        responseNote: "Missing.",
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(malformed.claimDecision).not.toHaveBeenCalled();

    const missing = setup(null);
    await expect(
      missing.service.decideRequest(coordinator, requestId, {
        decision: "rejected",
        responseNote: "Missing.",
      }),
    ).rejects.toMatchObject({ status: 404, message: "Extra-hours request not found." });
    expect(missing.claimDecision).not.toHaveBeenCalled();
  });

  it("leaves the request pending when probation, load, graduation, or the 34-hour cap fails", async () => {
    const probation = setup(pendingRequest(), { standing: "probation" });
    await expect(
      probation.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Check probation.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /Probation/ });
    expect(probation.claimDecision).not.toHaveBeenCalled();

    const allowance = setup(pendingRequest(), { currentHours: 31 });
    await expect(
      allowance.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Check allowance.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /standard allowance/ });

    const cap = setup(pendingRequest(), { graduating: true, currentHours: 32 });
    await expect(
      cap.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Check the cap.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /34 total hours/ });
  });

  it("leaves the request pending when a selected course is now scheduled or its hours changed", async () => {
    const scheduled = setup(pendingRequest(), { scheduled: ["csen 401"] });
    await expect(
      scheduled.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Already scheduled.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /already on the current schedule/ });
    expect(scheduled.claimDecision).not.toHaveBeenCalled();

    const hours = setup(pendingRequest(), { catalogueHours: 4 });
    await expect(
      hours.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Hours changed.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /credit hours/ });
    expect(hours.claimDecision).not.toHaveBeenCalled();
  });

  it("confirms repeated and new prices and rejects a changed classification", async () => {
    const repeated = pendingRequest({
      courses: [
        {
          ...newCourse,
          classification: "repeated",
          pricePerHour: 1000,
          subtotal: 3000,
        },
      ],
      totalCost: 3000,
    });
    const matching = setup(repeated, { prior: ["CSEN 401"] });
    await expect(
      matching.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Repeated price confirmed.",
      }),
    ).resolves.toMatchObject({ status: "awaiting-payment-choice" });

    const changed = setup(pendingRequest(), { prior: ["CSEN 401"] });
    await expect(
      changed.service.decideRequest(coordinator, requestId, {
        decision: "approved",
        responseNote: "Classification changed.",
      }),
    ).rejects.toMatchObject({ status: 409, message: /itemized cost/ });
    expect(changed.claimDecision).not.toHaveBeenCalled();
  });
});
