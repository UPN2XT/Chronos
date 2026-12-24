import { describe, expect, it } from "vitest";
import { inspectAssignments, type CalendarCourse, type CalendarOffering } from "./validation.js";

describe("Draft schedule validation issues unit tests", () => {
  const termId = "term-1";
  const courseCode = "CSEN 501";
  const courses: CalendarCourse[] = [
    {
      code: courseCode,
      name: "Computer Architecture",
      creditHours: 4,
      prerequisites: ["CSEN 301"],
      requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
    },
  ];
  const offerings: CalendarOffering[] = [
    {
      academicTermId: termId,
      courseCode,
      published: true,
      revision: 1,
      slots: [
        {
          id: "slot-lec",
          component: "lecture",
          groupNumber: "G1",
          sessionNumber: 1,
          day: 1,
          startTime: "08:30",
          endTime: "10:00",
          room: "H1",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
        {
          id: "slot-tut",
          component: "tutorial",
          groupNumber: "G1",
          sessionNumber: 1,
          day: 2,
          startTime: "10:15",
          endTime: "11:45",
          room: "C7.201",
          maximumCapacity: 30,
          assignedStudentCount: 5,
        },
      ],
    },
  ];

  it("identifies missing mandatory courses", () => {
    const result = inspectAssignments(termId, [], [], courses, offerings, {
      mandatoryCourseCodes: ["CSEN 401", "MATH 401"],
    });
    expect(result.issues).toContain("CSEN 401: mandatory course is missing.");
    expect(result.issues).toContain("MATH 401: mandatory course is missing.");
  });

  it("identifies unmet prerequisites", () => {
    const result = inspectAssignments(
      termId,
      [courseCode],
      [{ courseCode, offeringRevision: 1, slotIds: ["slot-lec", "slot-tut"] }],
      courses,
      offerings,
      { completedCourseCodes: ["MATH 101"] }, // Missing CSEN 301
    );
    expect(result.issues).toContain("CSEN 501: prerequisite CSEN 301 is not completed.");
  });

  it("identifies missing required component slots", () => {
    const result = inspectAssignments(
      termId,
      [courseCode],
      [{ courseCode, offeringRevision: 1, slotIds: ["slot-lec"] }], // Missing tutorial
      courses,
      offerings,
    );
    expect(result.issues).toContain("CSEN 501: all 1 required tutorial sessions must be assigned.");
  });

  it("identifies unpublished offerings", () => {
    const unpublishedOfferings: CalendarOffering[] = [
      {
        ...offerings[0]!,
        published: false,
      },
    ];
    const result = inspectAssignments(
      termId,
      [courseCode],
      [{ courseCode, offeringRevision: 1, slotIds: ["slot-lec", "slot-tut"] }],
      courses,
      unpublishedOfferings,
    );
    expect(result.issues).toContain("CSEN 501: offering is unpublished.");
  });

  it("identifies timetable clashes between courses", () => {
    const clashingCourseCode = "MATH 501";
    const clashingCourses: CalendarCourse[] = [
      ...courses,
      {
        code: clashingCourseCode,
        name: "Discrete Mathematics",
        creditHours: 3,
        requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
      },
    ];
    const clashingOfferings: CalendarOffering[] = [
      ...offerings,
      {
        academicTermId: termId,
        courseCode: clashingCourseCode,
        published: true,
        revision: 1,
        slots: [
          {
            id: "slot-math-lec",
            component: "lecture",
            groupNumber: "G1",
            sessionNumber: 1,
            day: 1,
            startTime: "09:00", // Clashes with 08:30-10:00
            endTime: "10:30",
            room: "H2",
            maximumCapacity: 30,
            assignedStudentCount: 5,
          },
        ],
      },
    ];

    const result = inspectAssignments(
      termId,
      [courseCode, clashingCourseCode],
      [
        { courseCode, offeringRevision: 1, slotIds: ["slot-lec", "slot-tut"] },
        { courseCode: clashingCourseCode, offeringRevision: 1, slotIds: ["slot-math-lec"] },
      ],
      clashingCourses,
      clashingOfferings,
    );

    expect(result.issues).toContain("CSEN 501 and MATH 501: timetable clash.");
  });

  it("identifies capacity exceeded for slots", () => {
    const overCapacityOfferings: CalendarOffering[] = [
      {
        ...offerings[0]!,
        slots: [
          {
            ...offerings[0]!.slots[0]!,
            maximumCapacity: 10,
            assignedStudentCount: 15,
          },
          offerings[0]!.slots[1]!,
        ],
      },
    ];

    const result = inspectAssignments(
      termId,
      [courseCode],
      [{ courseCode, offeringRevision: 1, slotIds: ["slot-lec", "slot-tut"] }],
      courses,
      overCapacityOfferings,
    );

    expect(result.issues).toContain("CSEN 501: slot exceeds capacity.");
  });

  it("identifies allowed or approved credit hours exceeded", () => {
    const result = inspectAssignments(
      termId,
      [courseCode],
      [{ courseCode, offeringRevision: 1, slotIds: ["slot-lec", "slot-tut"] }],
      courses,
      offerings,
      { maxCreditHours: 2 }, // CSEN 501 has 4 credit hours
    );

    expect(result.issues).toContain("Selected credit hours (4) exceed allowed limit (2 hours).");
  });
});
