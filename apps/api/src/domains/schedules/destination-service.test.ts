import { describe, expect, it, vi } from "vitest";
import { getEligibleDestinationGroups } from "./service.js";
import { StandardScheduleTemplate } from "./model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";

function setup() {
  const termId = "507f1f77bcf86cd799439011";
  const courses = [
    new Course({
      code: "CSEN 501",
      name: "Data Base I",
      requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
    }).toObject(),
    new Course({
      code: "MATH 501",
      name: "Mathematics V",
      requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
    }).toObject(),
    new Course({
      code: "CSEN 502",
      name: "Software Engineering",
      requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
    }).toObject(),
  ];

  const offerings = [
    new CourseOffering({
      academicTermId: termId,
      courseCode: "CSEN 501",
      revision: 1,
      published: true,
      slots: [
        {
          id: "csen-lec-2",
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 0,
          startTime: "08:30",
          endTime: "10:00",
          room: "C1.101",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
        {
          id: "csen-tut-2",
          component: "tutorial",
          groupNumber: "2",
          sessionNumber: 1,
          day: 1,
          startTime: "10:15",
          endTime: "11:45",
          room: "C1.201",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
        {
          id: "csen-lab-2",
          component: "lab",
          groupNumber: "2",
          sessionNumber: 1,
          day: 2,
          startTime: "12:00",
          endTime: "13:30",
          room: "Lab 3",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
      ],
    }).toObject(),
    new CourseOffering({
      academicTermId: termId,
      courseCode: "MATH 501",
      revision: 1,
      published: true,
      slots: [
        {
          id: "math-lec-2",
          component: "lecture",
          groupNumber: "2",
          sessionNumber: 1,
          day: 3,
          startTime: "08:30",
          endTime: "10:00",
          room: "C2.101",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
        {
          id: "math-tut-2",
          component: "tutorial",
          groupNumber: "2",
          sessionNumber: 1,
          day: 4,
          startTime: "10:15",
          endTime: "11:45",
          room: "C2.201",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
      ],
    }).toObject(),
  ];

  const templateGroup1 = new StandardScheduleTemplate({
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber: "1",
    published: true,
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-1", "csen-tut-1", "csen-lab-1"],
      },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math-lec-1", "math-tut-1"] },
    ],
  }).toObject();

  const templateGroup2 = new StandardScheduleTemplate({
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber: "2",
    published: true,
    assignments: [
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math-lec-2", "math-tut-2"] },
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-2", "csen-tut-2", "csen-lab-2"],
      },
    ],
  }).toObject();

  const templateGroup3ExtraSubject = new StandardScheduleTemplate({
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber: "3",
    published: true,
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-2", "csen-tut-2", "csen-lab-2"],
      },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math-lec-2", "math-tut-2"] },
      { courseCode: "CSEN 502", offeringRevision: 1, slotIds: ["csen502-lec-3"] },
    ],
  }).toObject();

  const templateGroup4MissingSubject = new StandardScheduleTemplate({
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber: "4",
    published: true,
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-2", "csen-tut-2", "csen-lab-2"],
      },
    ],
  }).toObject();

  const templateGroup5Unpublished = new StandardScheduleTemplate({
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber: "5",
    published: false,
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-2", "csen-tut-2", "csen-lab-2"],
      },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math-lec-2", "math-tut-2"] },
    ],
  }).toObject();

  const templateGroup6OtherTerm = new StandardScheduleTemplate({
    academicTermId: "507f1f77bcf86cd799439099",
    major: "CS",
    semester: 5,
    groupNumber: "6",
    published: true,
    assignments: [
      {
        courseCode: "CSEN 501",
        offeringRevision: 1,
        slotIds: ["csen-lec-2", "csen-tut-2", "csen-lab-2"],
      },
      { courseCode: "MATH 501", offeringRevision: 1, slotIds: ["math-lec-2", "math-tut-2"] },
    ],
  }).toObject();

  const allTemplates = [
    templateGroup1,
    templateGroup2,
    templateGroup3ExtraSubject,
    templateGroup4MissingSubject,
    templateGroup5Unpublished,
    templateGroup6OtherTerm,
  ];

  const deps = {
    getTemplates: vi.fn(async (tId: string) =>
      allTemplates.filter((t) => t.academicTermId === tId && t.published),
    ),
    getCourses: vi.fn(async () => courses),
    getOfferings: vi.fn(async () => offerings),
  };

  return { termId, deps, allTemplates };
}

describe("GetEligibleDestinationGroups", () => {
  it("returns eligible destination groups matching the student's exact course-code set", async () => {
    const { termId, deps } = setup();
    const studentCourseCodes = ["CSEN 501", "MATH 501"];
    const currentGroup = "1";

    const results = await getEligibleDestinationGroups(
      termId,
      currentGroup,
      studentCourseCodes,
      deps,
    );

    // Group 1 is student's current group -> excluded
    // Group 2 matches exact set -> included
    // Group 3 has extra subject -> excluded
    // Group 4 is missing a subject -> excluded
    // Group 5 is unpublished -> excluded
    // Group 6 is in other term -> excluded
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      groupNumber: "2",
      major: "CS",
      semester: 5,
      courseCodes: ["CSEN 501", "MATH 501"],
    });

    // Check complete lecture, tutorial and lab schedule
    const sessions = results[0]!.sessions;
    expect(sessions).toHaveLength(5);
    const components = sessions.map((s) => s.component);
    expect(components).toContain("lecture");
    expect(components).toContain("tutorial");
    expect(components).toContain("lab");

    // Days off check
    expect(results[0]!.daysOff).toEqual([5, 6]);
  });

  it("matches regardless of order in course code list", async () => {
    const { termId, deps } = setup();
    // Reversed order
    const studentCourseCodes = ["MATH 501", "CSEN 501"];
    const currentGroup = "1";

    const results = await getEligibleDestinationGroups(
      termId,
      currentGroup,
      studentCourseCodes,
      deps,
    );

    expect(results).toHaveLength(1);
    expect(results[0]!.groupNumber).toBe("2");
  });

  it("returns empty when student has no registered courses", async () => {
    const { termId, deps } = setup();
    const results = await getEligibleDestinationGroups(termId, "1", [], deps);
    expect(results).toEqual([]);
    expect(deps.getTemplates).not.toHaveBeenCalled();
  });

  it("excludes template with additional or missing courses", async () => {
    const { termId, deps } = setup();
    // Student only takes CSEN 501
    const results = await getEligibleDestinationGroups(termId, null, ["CSEN 501"], deps);
    // Group 4 has only CSEN 501
    expect(results.some((r) => r.groupNumber === "3")).toBe(false);
    expect(results.some((r) => r.groupNumber === "2")).toBe(false);
  });
});
