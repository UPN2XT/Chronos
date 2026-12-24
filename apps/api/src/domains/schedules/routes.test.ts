import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import { DraftNotReadyError, type assignStandardScheduleGroup } from "./service.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
});

async function start(
  session: unknown,
  scheduleHelpers?: {
    getStudentSchedule?: any;
    getRegisteredCourseDetails?: any;
  },
) {
  const auth = { api: { getSession: async () => session } } as unknown as Auth;

  const service = {
    getWeeklySchedule: vi.fn(),
    listStudents: vi.fn(async () => []),
  };

  const assignGroup = vi.fn<typeof assignStandardScheduleGroup>();

  server = createApp(auth, {
    schedules: service,
    assignStandardScheduleGroup: assignGroup,
    ...(scheduleHelpers ? { scheduleHelpers } : {}),
  }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  return {
    service,
    assignGroup,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules`,
  };
}

describe("schedule HTTP boundary", () => {
  it.each([null, { user: { role: "advisor", email: "advisor@chronos.example", active: false } }])(
    "rejects missing or inactive sessions",
    async (session) => {
      const { service, assignGroup, url } = await start(session);

      for (const path of ["/me", "/students", "/students/c31000000000000000000001"])
        expect((await fetch(url + path)).status).toBe(401);
      expect(
        (
          await fetch(url + "/students/c31000000000000000000001/draft-courses/CSEN%20501", {
            method: "DELETE",
            headers: { origin: "http://localhost:5173", "content-type": "application/json" },
            body: JSON.stringify({ expectedRevision: 1 }),
          })
        ).status,
      ).toBe(401);

      expect(service.getWeeklySchedule).not.toHaveBeenCalled();
      expect(service.listStudents).not.toHaveBeenCalled();
      expect(assignGroup).not.toHaveBeenCalled();
    },
  );

  it("ignores supplied target IDs on the own-schedule endpoint", async () => {
    const user = {
      id: "self",
      name: "Student",
      email: "student@student.chronos.example",
      role: "normal-student",
      active: true,
    };

    const { service, url } = await start({ user });

    service.getWeeklySchedule.mockResolvedValue({
      student: {
        id: "self",
        fullName: "Student",
        studentId: null,
        studentType: "normal-student",
      },
      availability: "no-schedule",
      schedule: null,
    });

    expect((await fetch(`${url}/me?studentId=other`)).status).toBe(200);
    expect(service.getWeeklySchedule).toHaveBeenCalledWith(user, "self");
  });

  it("validates student identifiers and exposes no student-specific mutation route", async () => {
    const user = {
      id: "staff",
      name: "Staff",
      email: "staff@chronos.example",
      role: "administrator",
      active: true,
    };

    const { service, url } = await start({ user });

    expect((await fetch(`${url}/students/invalid`)).status).toBe(400);

    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      expect(
        (
          await fetch(`${url}/students/c31000000000000000000001`, {
            method,
          })
        ).status,
      ).toBe(404);

    expect(service.getWeeklySchedule).not.toHaveBeenCalled();
  });

  it("allows a coordinator to assign a normal student to a standard schedule group", async () => {
    const user = {
      id: "coordinator-1",
      name: "Coordinator",
      email: "coordinator@chronos.example",
      role: "coordinator",
      active: true,
    };

    const { assignGroup, url } = await start({ user });

    assignGroup.mockResolvedValue({
      studentUserId: "student-1",
      academicTermId: "term-1",
      kind: "standard",
      revision: 1,
      standardTemplateId: "template-1",
      groupNumber: "1",
      requiredCourseCodes: ["CSEN 501"],
      assignments: [],
    } as never);

    const response = await fetch(`${url}/standard-group`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        studentUserId: "student-1",
        academicTermId: "term-1",
        groupNumber: "1",
      }),
    });

    expect(response.status).toBe(200);

    expect(assignGroup).toHaveBeenCalledWith("student-1", "term-1", "1", "coordinator-1");

    expect(assignGroup).toHaveBeenCalledOnce();
  });

  it.each(["administrator", "advisor"])(
    "rejects a %s from assigning a standard schedule group",
    async (role) => {
      const user = {
        id: "user-1",
        name: "User",
        email: "user@chronos.example",
        role,
        active: true,
      };

      const { assignGroup, url } = await start({ user });

      const response = await fetch(`${url}/standard-group`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          studentUserId: "student-1",
          academicTermId: "term-1",
          groupNumber: "1",
        }),
      });

      expect(response.status).toBe(403);

      expect(await response.json()).toEqual({
        message: "Coordinator access required.",
      });

      expect(assignGroup).not.toHaveBeenCalled();
    },
  );

  it.each([
    {},
    { studentUserId: "student-1" },
    { studentUserId: "student-1", academicTermId: "term-1" },
    { studentUserId: "", academicTermId: "term-1", groupNumber: "1" },
    { studentUserId: "student-1", academicTermId: "", groupNumber: "1" },
    { studentUserId: "student-1", academicTermId: "term-1", groupNumber: "" },
  ])("rejects an invalid standard schedule group assignment body", async (body) => {
    const user = {
      id: "coordinator-1",
      name: "Coordinator",
      email: "coordinator@chronos.example",
      role: "coordinator",
      active: true,
    };

    const { assignGroup, url } = await start({ user });

    const response = await fetch(`${url}/standard-group`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      message: "Invalid schedule group assignment.",
    });

    expect(assignGroup).not.toHaveBeenCalled();
  });

  describe("student schedule inspection", () => {
    const mockSchedule = {
      studentUserId: "student-1",
      studentId: "64-1000",
      studentName: "Amira Tarek",
      studentRole: "normal-student",
      academicTermId: "2024-2025-spring",
      scheduleGroupId: "CS-01",
      status: "schedule-assigned",
      totalCreditHours: 7,
      registeredCourses: [
        {
          courseCode: "CSEN 501",
          courseTitle: "Database Systems",
          creditHours: 4,
          courseType: "core",
          lecture: {
            type: "lecture",
            groupNumber: "L1",
            day: "Sunday",
            startTime: "08:30",
            endTime: "10:00",
            room: "H1",
            instructor: "Dr. Mohamed",
          },
          tutorial: {
            type: "tutorial",
            groupNumber: "T1",
            day: "Monday",
            startTime: "10:15",
            endTime: "11:45",
            room: "C3.201",
            instructor: "Eng. Salma",
          },
          lab: {
            type: "lab",
            groupNumber: "Lab1",
            day: "Tuesday",
            startTime: "12:00",
            endTime: "13:30",
            room: "C3.104",
            instructor: "Eng. Kareem",
          },
          slots: [],
        },
      ],
    };

    it.each(["normal-student", "advising-student"] as const)(
      "allows %s to access their own registered schedule via /schedules/my-schedule",
      async (role) => {
        const user = {
          id: "student-1",
          name: "Amira Tarek",
          email: `${role}@student.chronos.example`,
          role,
          active: true,
        };

        const getStudentSchedule = vi.fn(async () => ({ ...mockSchedule, studentRole: role }));
        const { url } = await start({ user }, { getStudentSchedule });

        const response = await fetch(`${url}/my-schedule`);
        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.studentUserId).toBe("student-1");
        expect(data.registeredCourses).toHaveLength(1);
        expect(data.registeredCourses[0].courseCode).toBe("CSEN 501");
        expect(getStudentSchedule).toHaveBeenCalledWith(
          expect.objectContaining({ id: "student-1" }),
        );
      },
    );

    it("rejects non-student roles attempting to access /schedules/my-schedule", async () => {
      const user = {
        id: "staff-1",
        name: "Staff",
        email: "staff@chronos.example",
        role: "coordinator",
        active: true,
      };

      const getStudentSchedule = vi.fn();
      const { url } = await start({ user }, { getStudentSchedule });

      const response = await fetch(`${url}/my-schedule`);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: "Only students have access to their registered schedule.",
      });
      expect(getStudentSchedule).not.toHaveBeenCalled();
    });

    it("returns 403 DRAFT_NOT_READY when advising student schedule is in draft", async () => {
      const user = {
        id: "advising-1",
        name: "Advising Student",
        email: "advising@student.chronos.example",
        role: "advising-student",
        active: true,
      };

      const getStudentSchedule = vi.fn(async () => {
        throw new DraftNotReadyError(
          "Your schedule draft is currently in progress and will become available once marked Ready for Student Review.",
        );
      });
      const { url } = await start({ user }, { getStudentSchedule });

      const response = await fetch(`${url}/my-schedule`);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message:
          "Your schedule draft is currently in progress and will become available once marked Ready for Student Review.",
        code: "DRAFT_NOT_READY",
      });
    });

    it("returns course details via /schedules/my-schedule/courses/:courseCode", async () => {
      const user = {
        id: "student-1",
        name: "Amira Tarek",
        email: "student@student.chronos.example",
        role: "normal-student",
        active: true,
      };

      const course = mockSchedule.registeredCourses[0];
      const getRegisteredCourseDetails = vi.fn(async () => course);
      const { url } = await start({ user }, { getRegisteredCourseDetails });

      const response = await fetch(`${url}/my-schedule/courses/CSEN%20501`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(course);
      expect(getRegisteredCourseDetails).toHaveBeenCalledWith(
        expect.objectContaining({ id: "student-1" }),
        "CSEN 501",
      );
    });

    it("returns 404 when requested course is not found in schedule", async () => {
      const user = {
        id: "student-1",
        name: "Amira Tarek",
        email: "student@student.chronos.example",
        role: "normal-student",
        active: true,
      };

      const getRegisteredCourseDetails = vi.fn(async () => null);
      const { url } = await start({ user }, { getRegisteredCourseDetails });

      const response = await fetch(`${url}/my-schedule/courses/UNKNOWN`);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: 'Registered course "UNKNOWN" not found.',
      });
    });
  });
});
