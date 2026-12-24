import { describe, expect, it } from "vitest";
import { buildOfferingSlots } from "../offerings/service.js";
import { inspectAssignments, type CalendarOffering } from "./validation.js";

const course = {
  code: "CSEN 704",
  name: "Advanced Computer Lab",
  requiredSessions: { lecture: 0, tutorial: 0, lab: 2 },
};
const offering: CalendarOffering = {
  academicTermId: "winter",
  courseCode: course.code,
  revision: 1,
  published: true,
  slots: [1, 2].map((number) => ({
    id: `lab-${number}`,
    component: "lab",
    groupNumber: "1",
    sessionNumber: number,
    day: number,
    startTime: "08:30",
    endTime: "10:30",
    room: "Lab 1",
    maximumCapacity: 30,
    assignedStudentCount: 30,
  })),
};
const assignment = { courseCode: course.code, offeringRevision: 1, slotIds: ["lab-1", "lab-2"] };

describe("schedule completeness", () => {
  it("requires every weekly meeting and permits a filled slot already assigned to the student", () => {
    const result = inspectAssignments("winter", [course.code], [assignment], [course], [offering]);
    expect(result.issues).toEqual([]);
    expect(result.sessions).toHaveLength(2);
    expect(result.daysOff).toEqual([0, 3, 4, 5, 6]);
    expect(result.sessions[0]).toMatchObject({
      courseCode: course.code,
      courseName: course.name,
      component: "lab",
      room: "Lab 1",
      startTime: "08:30",
      endTime: "10:30",
    });
  });
  it("does not consider a four-hour lab complete after just one session", () => {
    expect(
      inspectAssignments(
        "winter",
        [course.code],
        [{ ...assignment, slotIds: ["lab-1"] }],
        [course],
        [offering],
      ).issues,
    ).toContain(`${course.code}: all 2 required lab sessions must be assigned.`);
  });
  it("allows a wholly omitted component only by opt-in and still rejects partial groups", () => {
    const fullCourse = {
      code: "CSEN 705",
      name: "Fictional course",
      requiredSessions: { lecture: 1, tutorial: 2, lab: 1 },
    };
    const fullOffering: CalendarOffering = {
      ...offering,
      courseCode: fullCourse.code,
      slots: ["lecture", "tutorial", "tutorial", "lab"].map((component, index) => ({
        ...offering.slots[index % 2]!,
        id: `component-${index}`,
        component,
        sessionNumber: component === "tutorial" && index === 2 ? 2 : 1,
      })),
    };
    const partial = {
      courseCode: fullCourse.code,
      offeringRevision: 1,
      slotIds: ["component-0", "component-3"],
    };
    expect(
      inspectAssignments("winter", [], [partial], [fullCourse], [fullOffering]).issues,
    ).toContain(`${fullCourse.code}: all 2 required tutorial sessions must be assigned.`);
    expect(
      inspectAssignments("winter", [], [partial], [fullCourse], [fullOffering], {
        allowUnassignedComponents: true,
      }).issues,
    ).toEqual([]);
    expect(
      inspectAssignments(
        "winter",
        [],
        [{ ...partial, slotIds: [...partial.slotIds, "component-1"] }],
        [fullCourse],
        [fullOffering],
        { allowUnassignedComponents: true },
      ).issues,
    ).toContain(`${fullCourse.code}: all 2 required tutorial sessions must be assigned.`);
  });
  it.each([
    { published: false },
    { academicTermId: "spring" },
    { revision: 2 },
    { slots: offering.slots.map((s) => ({ ...s, sessionNumber: 1 })) },
    { slots: offering.slots.map((s, i) => ({ ...s, groupNumber: String(i + 1) })) },
    { slots: offering.slots.map((s) => ({ ...s, assignedStudentCount: 31 })) },
    { slots: offering.slots.map((s) => ({ ...s, endTime: "08:00" })) },
  ])("blocks invalid offering or slots: %j", (change) => {
    expect(
      inspectAssignments(
        "winter",
        [course.code],
        [assignment],
        [course],
        [{ ...offering, ...change }],
      ).issues.length,
    ).toBeGreaterThan(0);
  });
  it("blocks missing mandatory courses, unknown slot IDs, and duplicate assignments", () => {
    const result = inspectAssignments(
      "winter",
      [course.code, "MATH 301"],
      [assignment, { ...assignment, slotIds: ["unknown", "unknown"] }],
      [course],
      [offering],
    );
    expect(result.issues).toContain("MATH 301: required course is missing.");
    expect(result.issues).toContain("A course is assigned more than once.");
    expect(result.issues).toContain(`${course.code}: duplicate slot assignment.`);
    expect(result.issues).toContain(`${course.code}: an assigned slot is missing.`);
  });
  it("allows back-to-back sessions but blocks actual overlaps", () => {
    const slots = offering.slots.map((s) => ({ ...s, day: 1 }));
    slots[1] = { ...slots[1]!, startTime: "10:30", endTime: "12:30" };
    expect(
      inspectAssignments("winter", [], [assignment], [course], [{ ...offering, slots }]).issues,
    ).toEqual([]);
    slots[1]!.startTime = "10:29";
    expect(
      inspectAssignments("winter", [], [assignment], [course], [{ ...offering, slots }]).issues,
    ).toContain(`${course.code} and ${course.code}: timetable clash.`);
  });
});

describe("scheduling administrator-created offerings", () => {
  const networks = {
    code: "CSEN 501",
    name: "Computer Networks",
    requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
  };
  const created: CalendarOffering = {
    academicTermId: "winter",
    courseCode: networks.code,
    revision: 1,
    published: true,
    slots: buildOfferingSlots([
      {
        component: "lecture",
        groupNumber: "1",
        day: 0,
        startTime: "08:30",
        endTime: "10:00",
        room: "H1",
        maximumCapacity: 100,
      },
      {
        component: "tutorial",
        groupNumber: "4",
        day: 1,
        startTime: "10:15",
        endTime: "11:45",
        room: "C3.204",
        maximumCapacity: 25,
      },
    ]),
  };
  const choice = {
    courseCode: networks.code,
    offeringRevision: 1,
    slotIds: ["lecture-1-1", "tutorial-4-1"],
  };
  const issues = (offerings: CalendarOffering[], termId = "winter") =>
    inspectAssignments(termId, [networks.code], [choice], [networks], offerings).issues;

  it("allows a published offering in the selected term to be scheduled", () => {
    expect(issues([created])).toEqual([]);
  });
  it("blocks scheduling a draft offering", () => {
    expect(issues([{ ...created, published: false }])).toContain(
      `${networks.code}: offering is unpublished.`,
    );
  });
  it("blocks scheduling when the course has no offering in the selected term", () => {
    expect(issues([created], "spring")).toContain(
      `${networks.code}: course or term offering is missing.`,
    );
    expect(issues([])).toContain(`${networks.code}: course or term offering is missing.`);
  });
});
