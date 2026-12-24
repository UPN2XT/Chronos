import { describe, expect, it, vi } from "vitest";
import {
  createExtraCreditHoursService,
  ExtraCreditHoursRequestError,
  type ExtraCreditHoursDeps,
} from "./extra-credit-hours.js";

const advisor = { id: "bbbbbbbbbbbbbbbbbbbbbbbb", role: "advisor" };
const studentId = "aaaaaaaaaaaaaaaaaaaaaaaa";

const catalogue = [
  { code: "CSEN 401", name: "Networks", creditHours: 3 },
  { code: "CSEN 301", name: "Algorithms", creditHours: 2 },
  { code: "MATH 201", name: "Mathematics", creditHours: 4 },
];

function setup(
  overrides: {
    standing?: "good-academic-standing" | "probation" | null;
    semester?: number | null;
    studentType?: "advising-student" | "normal-student";
    currentHours?: number;
    scheduled?: string[];
    graduating?: boolean;
    prior?: string[];
    termId?: string | null;
    found?: boolean;
    assigned?: boolean;
  } = {},
) {
  const createRequest = vi.fn(async () => ({
    id: "request-1",
    submittedAt: new Date("2026-11-06T08:00:00.000Z"),
  }));
  const isAssignedAdvisor = vi.fn(async () => overrides.assigned !== false);
  const deps: ExtraCreditHoursDeps = {
    getStudent: vi.fn(async () =>
      overrides.found === false
        ? null
        : {
            id: studentId,
            fullName: "Nour Adel",
            studentId: "64-10002",
            studentType: overrides.studentType ?? "advising-student",
            major: "CS",
            currentSemester: overrides.semester === undefined ? 5 : overrides.semester,
            currentAcademicTermId: overrides.termId === undefined ? "term-1" : overrides.termId,
          },
    ),
    getProfile: vi.fn(async () => ({
      academicStanding:
        overrides.standing === undefined ? "good-academic-standing" : overrides.standing,
      currentSemester: overrides.semester === undefined ? 5 : overrides.semester,
    })),
    isAssignedAdvisor,
    getCreditLoad: vi.fn(async () => ({
      academicTermId: overrides.termId === undefined ? "term-1" : overrides.termId,
      totalCreditHours: overrides.currentHours ?? 30,
      courseCodes: overrides.scheduled ?? ["CSEN 101"],
    })),
    hasAcceptedPlan: vi.fn(async () => overrides.graduating ?? false),
    getCourses: vi.fn(async (codes: readonly string[]) =>
      catalogue.filter((course) => codes.includes(course.code)),
    ),
    listCourses: vi.fn(async () =>
      catalogue.map((course) => ({
        ...course,
        id: course.code,
        courseType: "core" as const,
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter" as const],
        prerequisites: [],
      })),
    ),
    listPriorCourseCodes: vi.fn(async () => overrides.prior ?? ["CSEN 301"]),
    createRequest,
  };
  return {
    service: createExtraCreditHoursService(deps),
    createRequest,
    isAssignedAdvisor,
    deps,
  };
}

async function request(
  service: ReturnType<typeof setup>["service"],
  courseCodes: string[],
  requestedHours: number,
  caller = advisor,
) {
  return service.createRequest(caller, { studentId, courseCodes, requestedHours });
}

describe("Extra credit hours request", () => {
  it("offers only unscheduled catalogue courses while preserving repeat classification", async () => {
    const { service } = setup({
      currentHours: 2,
      scheduled: ["csen 401"],
      prior: ["CSEN 301"],
    });

    const context = await service.getContext(advisor, studentId);

    expect(context.courses.map((course) => course.courseCode)).toEqual(["CSEN 301", "MATH 201"]);
    expect(context.courses[0]).toMatchObject({
      courseCode: "CSEN 301",
      classification: "repeated",
      pricePerHour: 1000,
    });
    expect(context.courses[1]).toMatchObject({
      courseCode: "MATH 201",
      classification: "new",
      pricePerHour: 800,
    });
  });

  it("denies context for an Advising Student assigned to another Advisor", async () => {
    const { service } = setup({ assigned: false });
    await expect(service.getContext(advisor, studentId)).rejects.toMatchObject({
      status: 403,
      message: "This advising student is outside your permitted scope.",
    });
  });

  it("denies create for an Advising Student assigned to another Advisor", async () => {
    const { service, createRequest } = setup({ currentHours: 28, assigned: false });
    await expect(request(service, ["CSEN 401"], 3)).rejects.toMatchObject({
      status: 403,
      message: "This advising student is outside your permitted scope.",
    });
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("allows context when the Advisor is assigned to the Advising Student", async () => {
    const { service, isAssignedAdvisor } = setup({ currentHours: 28 });
    const context = await service.getContext(advisor, studentId);
    expect(context.studentId).toBe(studentId);
    expect(isAssignedAdvisor).toHaveBeenCalledWith(advisor.id, studentId);
  });

  it("lets an Advisor request hours for the selected advising student", async () => {
    const { service, createRequest } = setup({ currentHours: 28 });
    const created = await request(service, ["CSEN 401"], 3);
    expect(created).toMatchObject({
      studentId,
      advisorId: advisor.id,
      academicTermId: "term-1",
      status: "pending",
      requestedHours: 3,
      totalCost: 2400,
      courses: [
        {
          courseCode: "CSEN 401",
          creditHours: 3,
          classification: "new",
          pricePerHour: 800,
          subtotal: 2400,
        },
      ],
    });
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        studentUserId: studentId,
        advisorUserId: advisor.id,
        status: "pending",
        requestedHours: 3,
        totalCost: 2400,
      }),
    );
  });

  it("rejects a normal student and does not create a request", async () => {
    const { service, createRequest } = setup({ studentType: "normal-student" });
    await expect(request(service, ["CSEN 401"], 3)).rejects.toMatchObject({ status: 404 });
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("rejects a missing student", async () => {
    const { service, createRequest } = setup({ found: false });
    await expect(request(service, ["CSEN 401"], 3)).rejects.toMatchObject({ status: 404 });
    expect(createRequest).not.toHaveBeenCalled();
  });

  it.each(["coordinator", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { service, createRequest } = setup();
      await expect(
        request(service, ["CSEN 401"], 3, { id: advisor.id, role }),
      ).rejects.toMatchObject({
        status: 403,
      });
      expect(createRequest).not.toHaveBeenCalled();
    },
  );

  it("rejects a probation student without creating a request", async () => {
    const { service, createRequest } = setup({ standing: "probation" });
    await expect(request(service, ["CSEN 401"], 3)).rejects.toThrow(
      "Probation students cannot receive extra credit hours.",
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("accepts exactly three hours above the standard allowance", async () => {
    const { service } = setup({ currentHours: 30, semester: 5 });
    await expect(request(service, ["CSEN 401"], 3)).resolves.toMatchObject({
      requestedHours: 3,
      maximumTotalHours: 33,
    });
  });

  it("rejects hours above the standard allowance plus three", async () => {
    const { service, createRequest } = setup({ currentHours: 30, semester: 5 });
    await expect(request(service, ["MATH 201"], 4)).rejects.toThrow(
      /standard allowance by more than 3 hours/,
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("lets a graduating student exceed the standard allowance up to 34", async () => {
    const { service } = setup({ currentHours: 30, semester: 5, graduating: true });
    await expect(request(service, ["MATH 201"], 4)).resolves.toMatchObject({
      maximumTotalHours: 34,
      totalCost: 3200,
    });
  });

  it("rejects a graduating student above 34 total hours", async () => {
    const { service, createRequest } = setup({ currentHours: 31, semester: 5, graduating: true });
    await expect(request(service, ["MATH 201"], 4)).rejects.toThrow(/34 total hours/);
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("accepts exactly 34 total hours when that is the binding cap", async () => {
    const { service } = setup({ currentHours: 31, semester: 3, graduating: false });
    await expect(request(service, ["CSEN 401"], 3)).resolves.toMatchObject({
      maximumTotalHours: 34,
    });
  });

  it("rejects any eligible student above 34 total hours", async () => {
    const { service, createRequest } = setup({ currentHours: 31, semester: 3 });
    await expect(request(service, ["MATH 201"], 4)).rejects.toThrow(/34 total hours/);
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("rejects hours that do not match the selected course credits", async () => {
    const { service, createRequest } = setup({ currentHours: 20 });
    await expect(request(service, ["CSEN 401"], 2)).rejects.toThrow(
      /equal the selected courses' credit hours/,
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("still rejects a scheduled course when the context UI is bypassed", async () => {
    const { service, createRequest } = setup({
      currentHours: 20,
      scheduled: ["csen 401"],
    });
    await expect(request(service, ["CSEN 401"], 3)).rejects.toThrow(
      "Course CSEN 401 is already on the current schedule.",
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("rejects an unknown course", async () => {
    const { service, createRequest } = setup({ currentHours: 20 });
    await expect(request(service, ["NOPE 999"], 3)).rejects.toThrow(/was not found/);
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("prices a repeated course at 1000 EGP per hour and a new course at 800", async () => {
    const { service } = setup({ currentHours: 20, prior: ["CSEN 301"] });
    const created = await request(service, ["CSEN 301", "CSEN 401"], 5);
    expect(created.courses).toEqual([
      expect.objectContaining({
        courseCode: "CSEN 301",
        classification: "repeated",
        pricePerHour: 1000,
        subtotal: 2000,
      }),
      expect.objectContaining({
        courseCode: "CSEN 401",
        classification: "new",
        pricePerHour: 800,
        subtotal: 2400,
      }),
    ]);
    expect(created.totalCost).toBe(4400);
    expect(created.requestedHours).toBe(5);
  });

  it("does not create a request when course lookup fails", async () => {
    const { service, createRequest } = setup({ currentHours: 20 });
    await expect(request(service, ["MISSING 1"], 3)).rejects.toBeInstanceOf(
      ExtraCreditHoursRequestError,
    );
    expect(createRequest).not.toHaveBeenCalled();
  });
});
