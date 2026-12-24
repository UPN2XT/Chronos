import { describe, expect, it, vi } from "vitest";
import { createCalendarService } from "./calendar-service.js";
import { StudentSchedule, ScheduleWorkflow, StandardScheduleTemplate } from "./model.js";
import { AcademicTerm } from "../terms/model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";
import type { MandatoryCourseCandidates } from "../advising/service.js";
import { weeklyScheduleSchema } from "./calendar-contract.js";
import { getProcessedScheduleExport } from "./export-service.js";

const caller: CurrentAccount = {
  id: "student",
  name: "Student",
  email: "student@student.chronos.example",
  role: "advising-student",
};
function setup() {
  const now = new Date("2026-10-02T10:00:00Z");
  const term = new AcademicTerm({
    name: "Winter 2026",
    academicYear: "2026/2027",
    season: "winter",
  }).toObject();
  const termId = term._id.toString();
  const record = new StudentSchedule({
    studentUserId: caller.id,
    academicTermId: termId,
    kind: "advising",
    revision: 1,
    assignments: [
      { courseCode: "CSEN 501", offeringRevision: 1, slotIds: ["lecture", "tutorial", "lab"] },
    ],
    requiredCourseCodes: ["CSEN 501"],
    validation: { revision: 1, checkedAt: now, checkedBy: "staff", blockingIssues: [] },
    createdAt: now,
    updatedAt: now,
  }).toObject();
  const workflow = new ScheduleWorkflow({
    studentUserId: caller.id,
    academicTermId: termId,
    actions: [
      {
        action: "ready-for-student-review",
        actorUserId: "staff",
        actorRole: "coordinator",
        occurredAt: now,
        revision: 1,
        sourceId: record._id.toString(),
      },
    ],
  }).toObject();
  const course = new Course({
    code: "CSEN 501",
    name: "Data Base I",
    creditHours: 6,
    requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
  }).toObject();
  const offering = new CourseOffering({
    academicTermId: termId,
    courseCode: course.code,
    revision: 1,
    published: true,
    slots: ["lecture", "tutorial", "lab"].map((component, day) => ({
      id: component,
      component,
      day,
      groupNumber: "1",
      sessionNumber: 1,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1.101",
      maximumCapacity: 30,
      assignedStudentCount: 1,
    })),
  }).toObject();
  const student: ScheduleStudent = {
    id: caller.id,
    fullName: caller.name,
    studentId: "64-10001",
    studentType: "advising-student",
    currentAcademicTermId: termId,
    major: "CS",
    currentSemester: 5,
  };
  const template = new StandardScheduleTemplate({
    academicTermId: termId,
    published: true,
    major: "CS",
    semester: 5,
    groupNumber: "1",
    assignments: record.assignments,
  }).toObject();
  const deps = {
    getStudent: vi.fn(async () => student),
    listStudents: vi.fn(async () => []),
    getTerm: vi.fn(async () => term),
    getSchedule: vi.fn(async () => record),
    getWorkflow: vi.fn(async () => workflow),
    getCourses: vi.fn(async () => [course]),
    getOfferings: vi.fn(async () => [offering]),
    getMandatoryCandidates: vi.fn(async (): Promise<MandatoryCourseCandidates> => ({
      studentId: caller.id,
      candidates: [],
    })),
    getProfile: vi.fn(async () => ({ academicStanding: "good-academic-standing" }) as never),
    getExtraHours: vi.fn(async () => 2),
    getTemplate: vi.fn(async () => template),
  };
  return {
    deps,
    student,
    record,
    workflow,
    offering,
    template,
    service: createCalendarService(deps),
  };
}

describe("weekly schedule reads", () => {
  it("exports a processed advising revision through current academic validation", async () => {
    const { service, workflow } = setup();
    workflow.actions[0]!.action = "processed";
    const result = await getProcessedScheduleExport(caller, service.getWeeklySchedule);
    expect(result.schedule.sessions).toHaveLength(3);
    expect(result.schedule.stage).toBe("processed");
  });
  it("exports a normal student's validated published group assignment", async () => {
    const { service, record, student, workflow, template } = setup();
    student.studentType = "normal-student";
    record.kind = "standard";
    record.standardTemplateId = template._id.toString();
    record.groupNumber = "1";
    workflow.actions[0]!.action = "schedule-assigned";
    const result = await getProcessedScheduleExport(
      { ...caller, role: "normal-student" },
      service.getWeeklySchedule,
    );
    expect(result.schedule.groupNumber).toBe("1");
    template.published = false;
    await expect(
      getProcessedScheduleExport({ ...caller, role: "normal-student" }, service.getWeeklySchedule),
    ).rejects.toMatchObject({ status: 409 });
  });
  it.each([
    "review-ready",
    "reopened",
    "stale-release",
    "stale-validation",
    "changed-offering",
    "blocking-issue",
    "missing-slot",
    "unpublished",
  ])(
    "denies export after %s even when the student previously saw a processed schedule",
    async (problem) => {
      const { service, workflow, record, offering } = setup();
      workflow.actions[0]!.action = "processed";
      await getProcessedScheduleExport(caller, service.getWeeklySchedule);
      if (problem === "review-ready") workflow.actions[0]!.action = "ready-for-student-review";
      if (problem === "reopened")
        workflow.actions.push({ ...workflow.actions[0]!, action: "reopened" });
      if (problem === "stale-release") record.revision = 2;
      if (problem === "stale-validation") record.validation!.revision = 0;
      if (problem === "changed-offering") offering.revision = 2;
      if (problem === "blocking-issue") record.validation!.blockingIssues.push("Academic hold.");
      if (problem === "missing-slot") record.assignments[0]!.slotIds.pop();
      if (problem === "unpublished") offering.published = false;
      await expect(
        getProcessedScheduleExport(caller, service.getWeeklySchedule),
      ).rejects.toMatchObject({ status: 409 });
    },
  );
  it("denies export without a current term instead of exporting an old schedule", async () => {
    const { service, student, deps } = setup();
    student.currentAcademicTermId = null;
    await expect(
      getProcessedScheduleExport(caller, service.getWeeklySchedule),
    ).rejects.toMatchObject({ status: 409 });
    expect(deps.getSchedule).not.toHaveBeenCalled();
  });
  it("returns a completed review-ready calendar from only the student's current term", async () => {
    const { service, deps, student } = setup();
    const result = await service.getWeeklySchedule(caller, caller.id);
    expect(weeklyScheduleSchema.safeParse(result).success).toBe(true);
    expect(result.schedule).toMatchObject({ stage: "review-ready", daysOff: [3, 4, 5, 6] });
    expect(result.schedule?.sessions).toHaveLength(3);
    expect(deps.getSchedule).toHaveBeenCalledWith(caller.id, student.currentAcademicTermId);
  });
  it("rechecks current mandatory courses on review-ready schedules", async () => {
    const { service, deps } = setup();
    deps.getMandatoryCandidates.mockResolvedValue({
      studentId: caller.id,
      candidates: [
        {
          courseCode: "CSEN 502",
          courseName: "Algorithms",
          creditHours: 6,
          courseType: "core",
          sourceStatuses: ["failed"],
          latestAcademicTermLabel: "Winter 2025",
          latestGrade: "F",
          mandatory: true,
        },
      ],
    });

    const result = await service.getWeeklySchedule(
      { ...caller, id: "advisor", role: "advisor" },
      caller.id,
    );

    expect(deps.getMandatoryCandidates).toHaveBeenCalledWith(caller.id);
    expect(result.schedule?.blockingIssues).toContain("CSEN 502: mandatory course is missing.");
  });
  it("denies another student before querying their records", async () => {
    const { service, deps } = setup();
    await expect(service.getWeeklySchedule(caller, "other")).rejects.toMatchObject({ status: 403 });
    expect(deps.getStudent).not.toHaveBeenCalled();
  });
  it.each(["draft", "reopened"] as const)(
    "hides %s assignments and validation information from the student",
    async (action) => {
      const { service, workflow } = setup();
      workflow.actions[0]!.action = action;
      const result = await service.getWeeklySchedule(caller, caller.id);
      expect(result).toMatchObject({ availability: "not-released", schedule: null });
      expect(JSON.stringify(result)).not.toContain("CSEN 501");
    },
  );
  it("recomputes draft issues instead of reusing blockers from an older revision", async () => {
    const { service, record, workflow } = setup();
    workflow.actions[0]!.action = "draft";
    record.validation!.revision = 0;
    record.validation!.blockingIssues = ["Resolved issue from an earlier revision."];

    const result = await service.getWeeklySchedule(
      { ...caller, id: "advisor", role: "advisor" },
      caller.id,
    );

    expect(result.schedule?.blockingIssues).not.toContain(
      "Resolved issue from an earlier revision.",
    );
    expect(result.schedule?.blockingIssues).toContain(
      "This schedule revision has no completed academic validation.",
    );
  });
  it("hides review-ready schedules when current academic rules become blocking", async () => {
    const { deps, workflow } = setup();
    workflow.actions[0]!.action = "ready-for-student-review";
    const getMandatoryCandidates = vi.fn(async () => ({
      studentId: caller.id,
      candidates: [
        {
          courseCode: "CSEN 401",
          courseName: null,
          creditHours: null,
          courseType: null,
          sourceStatuses: ["failed" as const],
          latestAcademicTermLabel: null,
          latestGrade: null,
          mandatory: true as const,
        },
      ],
    }));
    const service = createCalendarService({ ...deps, getMandatoryCandidates });

    const result = await service.getWeeklySchedule(caller, caller.id);

    expect(result.availability).toBe("not-released");
    expect(result.schedule).toBeNull();
    expect(getMandatoryCandidates).toHaveBeenCalledWith(caller.id);
  });
  it("reports when required advising validation data is unavailable", async () => {
    const { deps, workflow } = setup();
    workflow.actions[0]!.action = "draft";
    const service = createCalendarService({
      ...deps,
      getMandatoryCandidates: vi.fn(async () => null),
      getProfile: vi.fn(async () => null),
    });

    const result = await service.getWeeklySchedule(
      { ...caller, id: "advisor", role: "advisor" },
      caller.id,
    );

    expect(result.schedule?.blockingIssues).toContain(
      "Mandatory course requirements could not be verified.",
    );
    expect(result.schedule?.blockingIssues).toContain(
      "Completed course history could not be verified.",
    );
    expect(result.schedule?.blockingIssues).toContain(
      "Allowed credit-hour limit could not be verified.",
    );
  });
  it.each([
    "missing-slot",
    "missing-course",
    "blocking-issue",
    "stale-validation",
    "stale-release",
    "unpublished",
    "changed-offering",
  ])("does not trust a Ready status when %s exists", async (problem) => {
    const { service, record, offering } = setup();
    if (problem === "missing-slot") record.assignments[0]!.slotIds.pop();
    if (problem === "missing-course") record.requiredCourseCodes.push("MATH 501");
    if (problem === "blocking-issue") record.validation!.blockingIssues.push("Unmet prerequisite.");
    if (problem === "stale-validation") record.validation!.revision = 0;
    if (problem === "stale-release") record.revision = 2;
    if (problem === "unpublished") offering.published = false;
    if (problem === "changed-offering") offering.revision = 2;
    expect(await service.getWeeklySchedule(caller, caller.id)).toMatchObject({
      availability: "not-released",
      schedule: null,
    });
  });
  it.each(["advisor", "coordinator", "administrator"] as const)(
    "allows %s to inspect an incomplete advising draft read-only",
    async (role) => {
      const { service, record, workflow } = setup();
      record.assignments[0]!.slotIds.pop();
      workflow.actions[0]!.action = "draft";
      const result = await service.getWeeklySchedule({ ...caller, id: "staff", role }, caller.id);
      expect(result.schedule?.stage).toBe("draft");
      expect(result.schedule?.sessions).toHaveLength(2);
      expect(result.schedule?.blockingIssues.length).toBeGreaterThan(0);
      if (role === "administrator") {
        expect(result.schedule?.creditHourSummary).toBeUndefined();
      } else {
        expect(result.schedule?.creditHourSummary).toEqual({
          selectedHours: 6,
          allowedHours: 30,
          extraHours: 2,
          remainingHours: 26,
        });
      }
    },
  );
  it("keeps processed advising schedules visible", async () => {
    const { service, workflow } = setup();
    workflow.actions[0]!.action = "processed";
    expect((await service.getWeeklySchedule(caller, caller.id)).schedule?.stage).toBe("processed");
  });
  it("requires a processed normal assignment matching its published template", async () => {
    const { service, record, student, workflow, template } = setup();
    student.studentType = "normal-student";
    record.kind = "standard";
    record.standardTemplateId = template._id.toString();
    record.groupNumber = "1";
    workflow.actions[0]!.action = "schedule-assigned";
    const normal = { ...caller, role: "normal-student" as const };
    expect((await service.getWeeklySchedule(normal, caller.id)).schedule?.stage).toBe("processed");
    template.published = false;
    expect((await service.getWeeklySchedule(normal, caller.id)).schedule).toBeNull();
  });
  it("returns an explicit unavailable state without falling back to an old term", async () => {
    const { service, student, deps } = setup();
    student.currentAcademicTermId = null;
    expect(await service.getWeeklySchedule(caller, caller.id)).toMatchObject({
      availability: "no-current-term",
      schedule: null,
    });
    expect(deps.getSchedule).not.toHaveBeenCalled();
  });
  it("limits the advisor picker to advising students while supporting all advising students", async () => {
    const { service, deps } = setup();
    await service.listStudents({ ...caller, role: "advisor" });
    expect(deps.listStudents).toHaveBeenCalledWith(true);
    await service.listStudents({ ...caller, role: "coordinator" });
    expect(deps.listStudents).toHaveBeenCalledWith(false);
    await expect(service.listStudents(caller)).rejects.toMatchObject({ status: 403 });
  });
});
