import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request, type Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import type { AdvisingStudent } from "./service.js";

vi.mock("../accounts/roster-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../accounts/roster-service.js")>()),
  getAllStudents: vi.fn(),
  searchAdvisingStudents: vi.fn(),
  findStudentUserIdsByProfile: vi.fn(),
  listAdvisingStudentMajors: vi.fn(),
}));

vi.mock("../accounts/advisor-assignment-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../accounts/advisor-assignment-service.js")>()),
  listActiveAdvisors: vi.fn(),
}));

import {
  findStudentUserIdsByProfile,
  getAllStudents,
  listActiveAdvisors,
  listAdvisingStudentMajors,
  searchAdvisingStudents,
} from "../accounts/service.js";
import { MandatoryCourseRemovalRequest } from "./model.js";
import { filterAdvisingStudents, getAdvisingStudentFilterOptions } from "./service.js";

const myId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const otherAdvisorId = "bbbbbbbbbbbbbbbbbbbbbbbb";

function student(
  id: string,
  status: AdvisingStudent["schedule"]["status"] = "not-started",
  advisorId: string | null = myId,
): AdvisingStudent {
  return {
    id,
    fullName: `Student ${id}`,
    email: `${id}@student.chronos.example`,
    studentType: "advising-student",
    studentId: "64-12345",
    major: "CS",
    currentSemester: 5,
    academicStanding: "probation",
    assignedAdvisor: advisorId
      ? { id: advisorId, fullName: "Dr. Advisor", email: "advisor@chronos.example" }
      : null,
    accountStatus: "active",
    schedule: { status, blockingStep: null, updatedAt: null },
  };
}

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

async function start(
  role: string | null,
  advising: NonNullable<NonNullable<Parameters<typeof createApp>[1]>["advising"]>,
) {
  const user = role
    ? {
        id: myId,
        name: "Dr. Ayman Mostafa",
        email: role.endsWith("student") ? "user@student.chronos.example" : "user@chronos.example",
        role,
        active: true,
      }
    : null;
  const auth = {
    api: { getSession: async () => (user ? { user } : null) },
  } as unknown as Auth;
  server = createApp(auth, { advising }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return (path: string) =>
    new Promise<{ status: number; json: () => Promise<unknown> }>((resolve, reject) => {
      const outgoing = request({ host: "127.0.0.1", port, path }, (incoming) => {
        let responseBody = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk: string) => {
          responseBody += chunk;
        });
        incoming.on("end", () => {
          resolve({
            status: incoming.statusCode ?? 0,
            json: async () => JSON.parse(responseBody) as unknown,
          });
        });
      });
      outgoing.on("error", reject);
      outgoing.end();
    });
}

function routeServices() {
  return {
    getAdvisingStudents: vi.fn(async () => [student("all-1"), student("all-2")]),
    searchAdvisingStudentRoster: vi.fn(async () => [student("search-1")]),
    filterAdvisingStudents: vi.fn(async () => [student("filtered-1")]),
    getAdvisingStudentFilterOptions: vi.fn(async () => ({
      advisors: [{ id: myId, fullName: "Dr. Ayman Mostafa", email: "ayman@chronos.example" }],
      majors: ["CS"],
      advisingReasons: ["probation" as const],
      scheduleStatuses: ["not-started" as const],
      pendingRequestTypes: ["mandatory-course-removal" as const],
    })),
  };
}

describe("Advising student filters over HTTP", () => {
  it("keeps the unfiltered list when no filter is selected", async () => {
    const services = routeServices();
    const get = await start("advisor", services);
    const response = await get("/api/advising/students");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([student("all-1"), student("all-2")]);
    expect(services.getAdvisingStudents).toHaveBeenCalledOnce();
    expect(services.filterAdvisingStudents).not.toHaveBeenCalled();
  });

  it("keeps the search path when only a search is given", async () => {
    const services = routeServices();
    const get = await start("advisor", services);
    await get("/api/advising/students?q=Mariam");
    expect(services.searchAdvisingStudentRoster).toHaveBeenCalledWith("Mariam");
    expect(services.filterAdvisingStudents).not.toHaveBeenCalled();
  });

  it.each([
    ["assignedAdvisorId", myId],
    ["assignedAdvisorId", otherAdvisorId],
    ["major", "DMET"],
    ["advisingReason", "failed-courses"],
    ["scheduleStatus", "ready-for-student-review"],
    ["pendingRequestType", "mandatory-course-removal"],
  ])("passes the %s filter (%s) to the filter service", async (name, value) => {
    const services = routeServices();
    const get = await start("advisor", services);
    const response = await get(`/api/advising/students?${name}=${encodeURIComponent(value)}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([student("filtered-1")]);
    expect(services.filterAdvisingStudents).toHaveBeenCalledWith({ [name]: value });
    expect(services.getAdvisingStudents).not.toHaveBeenCalled();
  });

  it("passes every combined filter together with the search", async () => {
    const services = routeServices();
    const get = await start("advisor", services);
    const query = new URLSearchParams({
      q: " Mariam ",
      assignedAdvisorId: otherAdvisorId,
      major: "CS",
      advisingReason: "probation",
      scheduleStatus: "draft",
      pendingRequestType: "mandatory-course-removal",
    });
    await get(`/api/advising/students?${query}`);
    expect(services.filterAdvisingStudents).toHaveBeenCalledWith({
      q: "Mariam",
      assignedAdvisorId: otherAdvisorId,
      major: "CS",
      advisingReason: "probation",
      scheduleStatus: "draft",
      pendingRequestType: "mandatory-course-removal",
    });
  });

  it("returns an empty list normally when no student matches", async () => {
    const services = { ...routeServices(), filterAdvisingStudents: vi.fn(async () => []) };
    const get = await start("advisor", services);
    const response = await get("/api/advising/students?major=IET&scheduleStatus=processed");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it.each([
    ["assignedAdvisorId=not-an-id", "Select a valid advisor."],
    ["major=", "Select a valid major."],
    [`major=${"x".repeat(101)}`, "Select a valid major."],
    ["advisingReason=lazy", "Select a valid advising reason."],
    ["scheduleStatus=swap-completed", "Select a valid schedule status."],
    ["scheduleStatus=not-assigned", "Select a valid schedule status."],
    ["pendingRequestType=slot-change", "Select a valid pending-request type."],
    ["major=CS&major=DMET", "Select a valid major."],
    [`q=${"a".repeat(101)}`, "Invalid advising student search."],
  ])("rejects %s with 400", async (query, message) => {
    const services = routeServices();
    const get = await start("advisor", services);
    const response = await get(`/api/advising/students?${query}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message });
    expect(services.filterAdvisingStudents).not.toHaveBeenCalled();
    expect(services.getAdvisingStudents).not.toHaveBeenCalled();
  });

  it.each(["administrator", "coordinator", "normal-student", "advising-student"])(
    "forbids %s from filtering advising students or reading filter options",
    async (role) => {
      const services = routeServices();
      const get = await start(role, services);
      expect((await get(`/api/advising/students?assignedAdvisorId=${myId}`)).status).toBe(403);
      expect((await get("/api/advising/student-filter-options")).status).toBe(403);
      expect(services.filterAdvisingStudents).not.toHaveBeenCalled();
      expect(services.getAdvisingStudentFilterOptions).not.toHaveBeenCalled();
    },
  );

  it("requires authentication for filtering and filter options", async () => {
    const services = routeServices();
    const get = await start(null, services);
    expect((await get("/api/advising/students?major=CS")).status).toBe(401);
    expect((await get("/api/advising/student-filter-options")).status).toBe(401);
    expect(services.filterAdvisingStudents).not.toHaveBeenCalled();
  });

  it("gives Advisors the filter options", async () => {
    const services = routeServices();
    const get = await start("advisor", services);
    const response = await get("/api/advising/student-filter-options");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(await services.getAdvisingStudentFilterOptions());
  });
});

describe("FilterAdvisingStudents", () => {
  let pendingDistinct: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    pendingDistinct = vi
      .spyOn(MandatoryCourseRemovalRequest, "distinct")
      .mockResolvedValue(["s2", "s3"] as never);
    vi.mocked(getAllStudents).mockImplementation(async (filter) =>
      (filter?.userIds ?? ["s1", "s2", "s3"]).map((id) => student(id)),
    );
  });

  it("returns the unfiltered advising list when nothing is selected", async () => {
    await filterAdvisingStudents({});
    expect(getAllStudents).toHaveBeenCalledWith({ studentType: "advising-student" });
    expect(findStudentUserIdsByProfile).not.toHaveBeenCalled();
    expect(pendingDistinct).not.toHaveBeenCalled();
  });

  it("matches profile filters through the accounts service", async () => {
    vi.mocked(findStudentUserIdsByProfile).mockResolvedValue(["s1", "s3"]);
    const result = await filterAdvisingStudents({
      assignedAdvisorId: otherAdvisorId,
      major: "CS",
      advisingReason: "probation",
    });
    expect(findStudentUserIdsByProfile).toHaveBeenCalledWith({
      assignedAdvisorId: otherAdvisorId,
      major: "CS",
      advisingReason: "probation",
    });
    expect(getAllStudents).toHaveBeenCalledWith({
      studentType: "advising-student",
      userIds: ["s1", "s3"],
    });
    expect(result.map((s) => s.id)).toEqual(["s1", "s3"]);
  });

  it("finds students with a pending mandatory-course removal request", async () => {
    const result = await filterAdvisingStudents({
      pendingRequestType: "mandatory-course-removal",
    });
    expect(pendingDistinct).toHaveBeenCalledWith("studentUserId", { status: "pending" });
    expect(result.map((s) => s.id)).toEqual(["s2", "s3"]);
  });

  it("filters by the existing derived schedule status", async () => {
    vi.mocked(getAllStudents).mockResolvedValue([
      student("s1", "draft"),
      student("s2", "ready-for-student-review"),
      student("s3", "ready-for-student-review"),
    ]);
    const result = await filterAdvisingStudents({ scheduleStatus: "ready-for-student-review" });
    expect(result.map((s) => s.id)).toEqual(["s2", "s3"]);
  });

  it("combines every selected filter with AND semantics", async () => {
    vi.mocked(findStudentUserIdsByProfile).mockResolvedValue(["s1", "s2", "s3"]);
    vi.mocked(getAllStudents).mockImplementation(async (filter) =>
      (filter?.userIds ?? []).map((id) => student(id, id === "s3" ? "draft" : "processed")),
    );
    const result = await filterAdvisingStudents({
      assignedAdvisorId: myId,
      major: "CS",
      pendingRequestType: "mandatory-course-removal",
      scheduleStatus: "processed",
    });
    expect(getAllStudents).toHaveBeenCalledWith({
      studentType: "advising-student",
      userIds: ["s2", "s3"],
    });
    expect(result.map((s) => s.id)).toEqual(["s2"]);
  });

  it("returns no students without loading the roster when the filters share no student", async () => {
    vi.mocked(findStudentUserIdsByProfile).mockResolvedValue(["s1"]);
    const result = await filterAdvisingStudents({
      major: "CS",
      pendingRequestType: "mandatory-course-removal",
    });
    expect(result).toEqual([]);
    expect(getAllStudents).not.toHaveBeenCalled();
  });

  it("restricts the search results to the selected filters", async () => {
    vi.mocked(searchAdvisingStudents).mockResolvedValue([student("s1"), student("s2")]);
    const result = await filterAdvisingStudents({
      q: "Student",
      pendingRequestType: "mandatory-course-removal",
    });
    expect(searchAdvisingStudents).toHaveBeenCalledWith("Student");
    expect(result.map((s) => s.id)).toEqual(["s2"]);
  });
});

describe("Filter options", () => {
  it("lists real Advisors, stored majors and the existing enumerations", async () => {
    const advisors = [
      { id: myId, fullName: "Dr. Ayman Mostafa", email: "ayman@chronos.example" },
      { id: otherAdvisorId, fullName: "Dr. Salma Adel", email: "salma@chronos.example" },
    ];
    vi.mocked(listActiveAdvisors).mockResolvedValue(advisors);
    vi.mocked(listAdvisingStudentMajors).mockResolvedValue(["CS", "DMET"]);
    expect(await getAdvisingStudentFilterOptions()).toEqual({
      advisors,
      majors: ["CS", "DMET"],
      advisingReasons: [
        "probation",
        "failed-courses",
        "unattended-courses",
        "undeclared-major",
        "transfer",
      ],
      scheduleStatuses: [
        "not-started",
        "draft",
        "ready-for-student-review",
        "change-request-pending",
        "pending-approval",
        "awaiting-payment-choice",
        "deferred-to-next-installment",
        "ready-to-process",
        "processed",
        "reopened",
      ],
      pendingRequestTypes: ["mandatory-course-removal"],
    });
  });
});
