import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "./model.js";
import {
  assignStandardScheduleGroup,
  findReleasedScheduleStageForCourse,
  findScheduleCourseCodeReference,
  getScheduleSummary,
} from "./service.js";
import * as accountService from "../accounts/service.js";
import * as offeringService from "../offerings/service.js";
import * as courseService from "../courses/service.js";

afterEach(() => vi.restoreAllMocks());

describe("current-term schedule summary", () => {
  it("looks up only the student's current term and derives status from its actions", async () => {
    const find = vi.spyOn(ScheduleWorkflow, "findOne").mockReturnValue({
      lean: async () => ({
        actions: [
          { action: "draft", occurredAt: new Date("2026-09-29T12:00:00Z") },
          { action: "ready-for-student-review", occurredAt: new Date("2026-09-30T09:00:00Z") },
        ],
      }),
    } as unknown as ReturnType<typeof ScheduleWorkflow.findOne>);

    expect(await getScheduleSummary("student-1", "advising-student", "term-1")).toEqual({
      status: "ready-for-student-review",
      blockingStep: null,
      updatedAt: "2026-09-30T09:00:00.000Z",
    });

    expect(find).toHaveBeenCalledWith({
      studentUserId: "student-1",
      academicTermId: "term-1",
    });
  });

  it.each(["normal-student", "advising-student"] as const)(
    "does not read another term when a %s has no current term",
    async (role) => {
      const find = vi.spyOn(ScheduleWorkflow, "findOne");

      expect(await getScheduleSummary("student-1", role, null)).toEqual({
        status: role === "normal-student" ? "not-assigned" : "not-started",
        blockingStep: null,
        updatedAt: null,
      });

      expect(find).not.toHaveBeenCalled();
    },
  );

  it("returns the initial status when the current term has no workflow", async () => {
    vi.spyOn(ScheduleWorkflow, "findOne").mockReturnValue({
      lean: async () => null,
    } as unknown as ReturnType<typeof ScheduleWorkflow.findOne>);

    expect(await getScheduleSummary("student-1", "normal-student", "term-1")).toEqual({
      status: "not-assigned",
      blockingStep: null,
      updatedAt: null,
    });
  });
});

describe("course-code references", () => {
  function stubExists(matches: { templates?: string; students?: string }) {
    const answer = (filter: object, model: "templates" | "students") =>
      Promise.resolve(
        Object.keys(filter)[0] === matches[model] ? { _id: "reference" } : null,
      ) as never;

    const templates = vi
      .spyOn(StandardScheduleTemplate, "exists")
      .mockImplementation((filter) => answer(filter, "templates"));

    const students = vi
      .spyOn(StudentSchedule, "exists")
      .mockImplementation((filter) => answer(filter, "students"));

    return { templates, students };
  }

  it.each([
    [{ templates: "assignments.courseCode" }, "standard-schedule-template"],
    [{ students: "requiredCourseCodes" }, "student-schedule-required-courses"],
    [{ students: "assignments.courseCode" }, "student-schedule-assignments"],
  ] as const)("reports a code referenced by %o", async (matches, expected) => {
    stubExists(matches);
    expect(await findScheduleCourseCodeReference("CSEN 102")).toBe(expected);
  });

  it("queries only template and student schedule course-code fields", async () => {
    const { templates, students } = stubExists({});

    expect(await findScheduleCourseCodeReference("CSEN 102")).toBeNull();

    expect(templates).toHaveBeenCalledWith({
      "assignments.courseCode": "CSEN 102",
    });

    expect(students).toHaveBeenCalledWith({
      requiredCourseCodes: "CSEN 102",
    });

    expect(students).toHaveBeenCalledWith({
      "assignments.courseCode": "CSEN 102",
    });
  });
});

describe("released schedules using a course offering", () => {
  const chain = (value: unknown) => ({
    select: () => ({
      session: () => ({
        lean: async () => value,
      }),
    }),
  });

  const schedule = (studentUserId: string, kind = "advising", revision = 1) => ({
    _id: { toString: () => `schedule-${studentUserId}` },
    studentUserId,
    kind,
    revision,
  });

  const act = (studentUserId: string, action: string, extra: object = {}) => ({
    action,
    sourceId: `schedule-${studentUserId}`,
    revision: 1,
    actorRole: "advisor",
    ...extra,
  });

  function stub(schedules: unknown[], workflows: { studentUserId: string; actions: unknown[] }[]) {
    const students = vi.spyOn(StudentSchedule, "find").mockReturnValue(chain(schedules) as never);

    const flows = vi.spyOn(ScheduleWorkflow, "find").mockReturnValue(chain(workflows) as never);

    return { students, flows };
  }

  it("returns null without reading workflows when no schedule assigns the course", async () => {
    const { students, flows } = stub([], []);

    expect(await findReleasedScheduleStageForCourse("term-1", "CSEN 501")).toBeNull();

    expect(students).toHaveBeenCalledWith({
      academicTermId: "term-1",
      "assignments.courseCode": "CSEN 501",
    });

    expect(flows).not.toHaveBeenCalled();
  });

  it("reads workflows only for the matching students in the same term", async () => {
    const { flows } = stub([schedule("s1")], [{ studentUserId: "s1", actions: [] }]);

    await findReleasedScheduleStageForCourse("term-1", "CSEN 501");

    expect(flows).toHaveBeenCalledWith({
      academicTermId: "term-1",
      studentUserId: { $in: ["s1"] },
    });
  });

  it.each([
    [
      "a processed advising schedule",
      [act("s1", "draft"), act("s1", "ready-for-student-review"), act("s1", "processed")],
      "processed",
    ],
    [
      "an advising schedule Ready for Student Review",
      [act("s1", "draft"), act("s1", "ready-for-student-review")],
      "review-ready",
    ],
    [
      "a review-ready schedule with a pending change request",
      [act("s1", "ready-for-student-review"), act("s1", "change-request-pending")],
      "review-ready",
    ],
    ["an unreleased draft", [act("s1", "draft")], null],
    ["a schedule reopened after processing", [act("s1", "processed"), act("s1", "reopened")], null],
    ["a release for an older schedule revision", [act("s1", "processed", { revision: 0 })], null],
    [
      "a release by a non-staff actor",
      [act("s1", "processed", { actorRole: "administrator" })],
      null,
    ],
    ["no workflow actions", [], null],
  ] as const)("classifies %s", async (_label, actions, expected) => {
    stub([schedule("s1")], [{ studentUserId: "s1", actions: [...actions] }]);

    expect(await findReleasedScheduleStageForCourse("term-1", "CSEN 501")).toBe(expected);
  });

  it("treats an assigned standard schedule as processed", async () => {
    stub(
      [schedule("n1", "standard")],
      [
        {
          studentUserId: "n1",
          actions: [
            act("n1", "schedule-assigned", {
              actorRole: "coordinator",
            }),
          ],
        },
      ],
    );

    expect(await findReleasedScheduleStageForCourse("term-1", "CSEN 501")).toBe("processed");
  });

  it("reports processed when both active and processed schedules use the course", async () => {
    stub(
      [schedule("s1"), schedule("s2")],
      [
        {
          studentUserId: "s1",
          actions: [act("s1", "ready-for-student-review")],
        },
        {
          studentUserId: "s2",
          actions: [act("s2", "processed")],
        },
      ],
    );

    expect(await findReleasedScheduleStageForCourse("term-1", "CSEN 501")).toBe("processed");
  });
});

describe("standard schedule group assignment", () => {
  const normalStudent = {
    id: "student-1",
    fullName: "Normal Student",
    studentId: "64-10001",
    studentType: "normal-student" as const,
    major: "CS",
    currentSemester: 5,
    currentAcademicTermId: "term-1",
  };

  const template = {
    _id: { toString: () => "template-1" },
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["lecture-1"],
      },
      {
        courseCode: "CSEN 502",
        offeringRevision: 2,
        slotIds: ["tutorial-1"],
      },
    ],
  };

  const courses = [
    {
      code: "CSEN 501",
      name: "Database Systems",
      requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
    },
    {
      code: "CSEN 502",
      name: "Operating Systems",
      requiredSessions: { lecture: 0, tutorial: 1, lab: 0 },
    },
  ];
  const offerings = [
    {
      academicTermId: "term-1",
      courseCode: "CSEN 501",
      published: true,
      revision: 1,
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots: [
        {
          id: "lecture-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: 0,
          startTime: "08:30",
          endTime: "10:00",
          room: "C1",
          maximumCapacity: 2,
          assignedStudentCount: 0,
        },
        {
          id: "lecture-2",
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 2,
          startTime: "08:30",
          endTime: "10:00",
          room: "C2",
          maximumCapacity: 2,
          assignedStudentCount: 0,
        },
      ],
    },
    {
      academicTermId: "term-1",
      courseCode: "CSEN 502",
      published: true,
      revision: 2,
      eligibleGroups: [{ major: "CS", semester: 5 }],
      slots: [
        {
          id: "tutorial-1",
          component: "tutorial",
          groupNumber: "1",
          sessionNumber: 1,
          day: 1,
          startTime: "10:00",
          endTime: "11:30",
          room: "C3",
          maximumCapacity: 2,
          assignedStudentCount: 0,
        },
      ],
    },
  ];

  function stubTermMutation() {
    const session = {} as never;
    const transaction = vi
      .spyOn(offeringService, "withOfferingMutation")
      .mockImplementation(async (_termId, mutate) => mutate(session));
    const moveSeats = vi
      .spyOn(offeringService, "moveScheduleGroupSeats")
      .mockResolvedValue(undefined);
    vi.spyOn(courseService, "getCoursesByCodes").mockResolvedValue(courses as never);
    vi.spyOn(offeringService, "getTermOfferings").mockResolvedValue(offerings as never);
    return { transaction, moveSeats, session };
  }

  function stubTemplate(value: typeof template | null = template) {
    return vi.spyOn(StandardScheduleTemplate, "findOne").mockReturnValue({
      session: () => ({
        lean: async () => value,
      }),
    } as never);
  }

  function stubExistingSchedule(
    value: { revision: number; assignments?: typeof template.assignments } | null,
  ) {
    return vi.spyOn(StudentSchedule, "findOne").mockReturnValue({
      session: () => ({
        lean: async () => value,
      }),
    } as never);
  }

  it("assigns a normal student to a published standard schedule group", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(normalStudent);

    const templateLookup = stubTemplate();
    stubExistingSchedule(null);

    const { transaction, moveSeats, session } = stubTermMutation();

    const scheduleUpdate = vi.spyOn(StudentSchedule, "findOneAndUpdate").mockResolvedValue({
      _id: { toString: () => "schedule-1" },
      revision: 1,
    } as never);

    const workflowUpdate = vi
      .spyOn(ScheduleWorkflow, "findOneAndUpdate")
      .mockResolvedValue({} as never);

    await assignStandardScheduleGroup("student-1", "term-1", "1", "coordinator-1");

    expect(templateLookup).toHaveBeenCalledWith({
      academicTermId: "term-1",
      major: "CS",
      semester: 5,
      groupNumber: "1",
      published: true,
    });

    expect(scheduleUpdate).toHaveBeenCalledWith(
      {
        studentUserId: "student-1",
        academicTermId: "term-1",
      },
      {
        $set: {
          kind: "standard",
          revision: 1,
          standardTemplateId: "template-1",
          groupNumber: "1",
          requiredCourseCodes: ["CSEN 501", "CSEN 502"],
          assignments: template.assignments,
          validation: {
            revision: 1,
            checkedAt: expect.any(Date),
            checkedBy: "coordinator-1",
            blockingIssues: [],
          },
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        session: expect.anything(),
      },
    );

    expect(workflowUpdate).toHaveBeenCalledWith(
      {
        studentUserId: "student-1",
        academicTermId: "term-1",
      },
      {
        $push: {
          actions: expect.objectContaining({
            action: "schedule-assigned",
            actorUserId: "coordinator-1",
            sourceId: "schedule-1",
            revision: 1,
            actorRole: "coordinator",
            occurredAt: expect.any(Date),
          }),
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        session: expect.anything(),
      },
    );

    expect(transaction).toHaveBeenCalledWith("term-1", expect.any(Function));
    expect(moveSeats).toHaveBeenCalledWith({
      academicTermId: "term-1",
      from: [],
      to: template.assignments,
      session,
    });
  });

  it("reassigns a normal student to another group and increments the schedule revision", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(normalStudent);

    const secondTemplate = {
      _id: { toString: () => "template-2" },
      assignments: [
        {
          courseCode: "CSEN 501",
          offeringRevision: 1,
          slotIds: ["lecture-2"],
        },
      ],
    };

    stubTemplate(secondTemplate);
    const previousAssignments = [
      { courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["lecture-1"] },
    ];
    stubExistingSchedule({ revision: 1, assignments: previousAssignments });
    const { moveSeats } = stubTermMutation();

    const scheduleUpdate = vi.spyOn(StudentSchedule, "findOneAndUpdate").mockResolvedValue({
      _id: { toString: () => "schedule-1" },
      revision: 2,
    } as never);

    const workflowUpdate = vi
      .spyOn(ScheduleWorkflow, "findOneAndUpdate")
      .mockResolvedValue({} as never);

    await assignStandardScheduleGroup("student-1", "term-1", "2", "coordinator-1");
    expect(moveSeats).toHaveBeenCalledWith({
      academicTermId: "term-1",
      from: previousAssignments,
      to: secondTemplate.assignments,
      session: expect.anything(),
    });

    expect(scheduleUpdate).toHaveBeenCalledWith(
      {
        studentUserId: "student-1",
        academicTermId: "term-1",
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          kind: "standard",
          revision: 2,
          standardTemplateId: "template-2",
          groupNumber: "2",
          requiredCourseCodes: ["CSEN 501"],
          assignments: secondTemplate.assignments,
        }),
      }),
      expect.objectContaining({
        upsert: true,
      }),
    );

    expect(workflowUpdate).toHaveBeenCalledWith(
      {
        studentUserId: "student-1",
        academicTermId: "term-1",
      },
      expect.objectContaining({
        $push: {
          actions: expect.objectContaining({
            action: "schedule-assigned",
            revision: 2,
            sourceId: "schedule-1",
          }),
        },
      }),
      expect.objectContaining({
        upsert: true,
      }),
    );
  });

  it("rejects an advising student", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue({
      ...normalStudent,
      studentType: "advising-student",
    });

    const termMutation = vi.spyOn(offeringService, "withOfferingMutation");
    const templateLookup = vi.spyOn(StandardScheduleTemplate, "findOne");

    await expect(
      assignStandardScheduleGroup("student-1", "term-1", "1", "coordinator-1"),
    ).rejects.toThrow("Only normal students can be assigned to a standard schedule group");

    expect(termMutation).not.toHaveBeenCalled();
    expect(templateLookup).not.toHaveBeenCalled();
  });

  it("rejects a student that does not exist", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(null);

    const termMutation = vi.spyOn(offeringService, "withOfferingMutation");
    const templateLookup = vi.spyOn(StandardScheduleTemplate, "findOne");

    await expect(
      assignStandardScheduleGroup("missing-student", "term-1", "1", "coordinator-1"),
    ).rejects.toThrow("Student not found");

    expect(termMutation).not.toHaveBeenCalled();
    expect(templateLookup).not.toHaveBeenCalled();
  });

  it.each([
    [{ major: null }, "missing major"],
    [{ currentSemester: null }, "missing semester"],
  ])(
    "rejects a normal student with incomplete schedule information: %s",
    async (change, _label) => {
      vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue({
        ...normalStudent,
        ...change,
      });

      const termMutation = vi.spyOn(offeringService, "withOfferingMutation");
      const templateLookup = vi.spyOn(StandardScheduleTemplate, "findOne");

      await expect(
        assignStandardScheduleGroup("student-1", "term-1", "1", "coordinator-1"),
      ).rejects.toThrow("Student schedule information is incomplete");

      expect(termMutation).not.toHaveBeenCalled();
      expect(templateLookup).not.toHaveBeenCalled();
    },
  );

  it("rejects an unpublished or nonexistent standard schedule group", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(normalStudent);

    stubTemplate(null);

    stubTermMutation();

    const scheduleUpdate = vi.spyOn(StudentSchedule, "findOneAndUpdate");
    const workflowUpdate = vi.spyOn(ScheduleWorkflow, "findOneAndUpdate");

    await expect(
      assignStandardScheduleGroup("student-1", "term-1", "9", "coordinator-1"),
    ).rejects.toThrow("Published standard schedule group not found");

    expect(StandardScheduleTemplate.findOne).toHaveBeenCalledWith({
      academicTermId: "term-1",
      major: "CS",
      semester: 5,
      groupNumber: "9",
      published: true,
    });

    expect(scheduleUpdate).not.toHaveBeenCalled();
    expect(workflowUpdate).not.toHaveBeenCalled();
  });

  it("rejects stale template assignments before reserving seats or writing a schedule", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(normalStudent);
    stubTemplate({
      ...template,
      assignments: [{ courseCode: "CSEN 501", offeringRevision: 99, slotIds: ["lecture-1"] }],
    });
    const { moveSeats } = stubTermMutation();
    const scheduleUpdate = vi.spyOn(StudentSchedule, "findOneAndUpdate");

    await expect(
      assignStandardScheduleGroup("student-1", "term-1", "1", "coordinator-1"),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("offering has changed"),
    });

    expect(moveSeats).not.toHaveBeenCalled();
    expect(scheduleUpdate).not.toHaveBeenCalled();
  });

  it("does not append workflow history when the schedule write fails", async () => {
    vi.spyOn(accountService, "getScheduleStudent").mockResolvedValue(normalStudent);

    stubTemplate();
    stubExistingSchedule(null);

    const { transaction } = stubTermMutation();

    vi.spyOn(StudentSchedule, "findOneAndUpdate").mockRejectedValue(
      new Error("Schedule update failed"),
    );

    const workflowUpdate = vi.spyOn(ScheduleWorkflow, "findOneAndUpdate");

    await expect(
      assignStandardScheduleGroup("student-1", "term-1", "1", "coordinator-1"),
    ).rejects.toThrow("Schedule update failed");

    expect(workflowUpdate).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledOnce();
  });
});

describe("student schedule & registered course details", () => {
  const mockWeeklySchedule = {
    student: {
      id: "student-1",
      fullName: "Nouran Ahmed",
      studentId: "64-1234",
      studentType: "normal-student" as const,
    },
    availability: "available" as const,
    schedule: {
      id: "sched-1",
      revision: 1,
      kind: "standard" as const,
      stage: "processed" as const,
      workflow: { status: "schedule-assigned" as const, blockingStep: null, updatedAt: null },
      groupNumber: "CS-01",
      term: {
        id: "2024-2025-spring",
        name: "Spring 2025",
        academicYear: "2024/2025",
        season: "spring",
        timezone: "Africa/Cairo" as const,
      },
      sessions: [
        {
          id: "s1",
          courseCode: "CSEN 501",
          courseName: "Database Systems",
          component: "lecture" as const,
          groupNumber: "L1",
          sessionNumber: 1,
          day: 0, // Sunday
          startTime: "08:30",
          endTime: "10:00",
          room: "H1",
          instructor: "Dr. Mohamed",
        },
        {
          id: "s2",
          courseCode: "CSEN 501",
          courseName: "Database Systems",
          component: "tutorial" as const,
          groupNumber: "T1",
          sessionNumber: 1,
          day: 1, // Monday
          startTime: "10:15",
          endTime: "11:45",
          room: "C3.201",
          instructor: "Eng. Salma",
        },
        {
          id: "s3",
          courseCode: "CSEN 501",
          courseName: "Database Systems",
          component: "lab" as const,
          groupNumber: "Lab1",
          sessionNumber: 1,
          day: 2, // Tuesday
          startTime: "12:00",
          endTime: "13:30",
          room: "C3.104",
          instructor: "Eng. Kareem",
        },
        {
          id: "s4",
          courseCode: "MATH 501",
          courseName: "Discrete Mathematics",
          component: "lecture" as const,
          groupNumber: "L2",
          sessionNumber: 1,
          day: 3, // Wednesday
          startTime: "08:30",
          endTime: "10:00",
          room: "H2",
          instructor: "Dr. Tamer",
        },
        {
          id: "s5",
          courseCode: "MATH 501",
          courseName: "Discrete Mathematics",
          component: "tutorial" as const,
          groupNumber: "T2",
          sessionNumber: 1,
          day: 4, // Thursday
          startTime: "10:15",
          endTime: "11:45",
          room: "C5.201",
          instructor: null,
        },
      ],
      daysOff: [5, 6],
      blockingIssues: [],
      updatedAt: "2026-10-07T12:00:00Z",
    },
  };

  const mockCourses = [
    {
      code: "CSEN 501",
      name: "Database Systems",
      creditHours: 4,
      courseType: "core",
    },
    {
      code: "MATH 501",
      name: "Discrete Mathematics",
      creditHours: 3,
      courseType: "core",
    },
  ];

  it("allows a normal student to view their registered courses and lecture/tutorial/lab slots", async () => {
    const { getStudentSchedule } = await import("./service.js");
    const deps = {
      getWeeklySchedule: vi.fn(async () => mockWeeklySchedule),
      getCourses: vi.fn(async () => mockCourses as any),
    };

    const result = await getStudentSchedule(
      { id: "student-1", role: "normal-student", name: "Nouran Ahmed" },
      deps,
    );

    expect(result.studentUserId).toBe("student-1");
    expect(result.totalCreditHours).toBe(7);
    expect(result.registeredCourses).toHaveLength(2);

    const csen501 = result.registeredCourses.find((c) => c.courseCode === "CSEN 501");
    expect(csen501).toBeDefined();
    expect(csen501?.lecture).toEqual({
      type: "lecture",
      groupNumber: "L1",
      sessionNumber: 1,
      day: "Sunday",
      startTime: "08:30",
      endTime: "10:00",
      room: "H1",
      instructor: "Dr. Mohamed",
    });
    expect(csen501?.tutorial).toEqual({
      type: "tutorial",
      groupNumber: "T1",
      sessionNumber: 1,
      day: "Monday",
      startTime: "10:15",
      endTime: "11:45",
      room: "C3.201",
      instructor: "Eng. Salma",
    });
    expect(csen501?.lab).toEqual({
      type: "lab",
      groupNumber: "Lab1",
      sessionNumber: 1,
      day: "Tuesday",
      startTime: "12:00",
      endTime: "13:30",
      room: "C3.104",
      instructor: "Eng. Kareem",
    });

    // MATH 501 has no lab session
    const math501 = result.registeredCourses.find((c) => c.courseCode === "MATH 501");
    expect(math501).toBeDefined();
    expect(math501?.lab).toBeNull();
    expect(math501?.lecture?.day).toBe("Wednesday");
    expect(math501?.tutorial?.day).toBe("Thursday");
  });

  it("retains repeated component meeting numbers in the registered course view", async () => {
    const { getStudentSchedule } = await import("./service.js");
    const weeklyWithRepeatedLecture = {
      ...mockWeeklySchedule,
      schedule: {
        ...mockWeeklySchedule.schedule,
        sessions: [
          ...mockWeeklySchedule.schedule.sessions,
          {
            ...mockWeeklySchedule.schedule.sessions[0]!,
            id: "s6",
            sessionNumber: 2,
            day: 4,
            startTime: "14:00",
            endTime: "15:30",
            room: "H4",
          },
        ],
      },
    };
    const result = await getStudentSchedule(
      { id: "student-1", role: "normal-student", name: "Nouran Ahmed" },
      {
        getWeeklySchedule: vi.fn(async () => weeklyWithRepeatedLecture),
        getCourses: vi.fn(async () => mockCourses as never),
      },
    );
    const course = result.registeredCourses.find((item) => item.courseCode === "CSEN 501");
    expect(course?.slots.filter((slot) => slot.type === "lecture")).toEqual([
      expect.objectContaining({ sessionNumber: 1, day: "Sunday", room: "H1" }),
      expect.objectContaining({ sessionNumber: 2, day: "Thursday", room: "H4" }),
    ]);
  });

  it("blocks an advising student from seeing draft schedules that are not released", async () => {
    const { getStudentSchedule, DraftNotReadyError } = await import("./service.js");
    const unreleasedSchedule = {
      ...mockWeeklySchedule,
      availability: "not-released" as const,
      schedule: null,
    };
    const deps = {
      getWeeklySchedule: vi.fn(async () => unreleasedSchedule),
      getCourses: vi.fn(async () => []),
    };

    await expect(
      getStudentSchedule({ id: "advising-1", role: "advising-student", name: "Hassan Omar" }, deps),
    ).rejects.toThrow(DraftNotReadyError);
  });

  it("allows an advising student to view their schedule once released", async () => {
    const { getStudentSchedule } = await import("./service.js");
    const releasedAdvising = {
      ...mockWeeklySchedule,
      student: {
        ...mockWeeklySchedule.student,
        id: "advising-1",
        studentType: "advising-student" as const,
      },
      schedule: {
        ...mockWeeklySchedule.schedule,
        kind: "advising" as const,
        stage: "review-ready" as const,
      },
    };
    const deps = {
      getWeeklySchedule: vi.fn(async () => releasedAdvising),
      getCourses: vi.fn(async () => mockCourses as any),
    };

    const result = await getStudentSchedule(
      { id: "advising-1", role: "advising-student", name: "Hassan Omar" },
      deps,
    );

    expect(result.studentRole).toBe("advising-student");
    expect(result.registeredCourses).toHaveLength(2);
  });

  it("rejects non-student roles attempting to call getStudentSchedule", async () => {
    const { getStudentSchedule } = await import("./service.js");
    await expect(
      getStudentSchedule({ id: "staff-1", role: "coordinator", name: "Coordinator" }),
    ).rejects.toThrow("Only normal and advising students have a registered course schedule.");
  });

  it("returns specific course details via getRegisteredCourseDetails", async () => {
    const { getRegisteredCourseDetails } = await import("./service.js");
    const deps = {
      getWeeklySchedule: vi.fn(async () => mockWeeklySchedule),
      getCourses: vi.fn(async () => mockCourses as any),
    };

    const course = await getRegisteredCourseDetails(
      { id: "student-1", role: "normal-student", name: "Nouran Ahmed" },
      "csen 501",
      deps,
    );

    expect(course).not.toBeNull();
    expect(course?.courseCode).toBe("CSEN 501");
    expect(course?.lecture?.room).toBe("H1");
    expect(course?.tutorial?.room).toBe("C3.201");
    expect(course?.lab?.room).toBe("C3.104");

    const nonExistent = await getRegisteredCourseDetails(
      { id: "student-1", role: "normal-student", name: "Nouran Ahmed" },
      "CSEN 999",
      deps,
    );
    expect(nonExistent).toBeNull();
  });
});
