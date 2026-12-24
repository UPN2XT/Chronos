import { describe, expect, it, vi } from "vitest";
import { AcademicTerm } from "../terms/model.js";
import { Course } from "../courses/model.js";
import { StudentTermAttendance, CourseAttemptResult } from "./model.js";
import { createTranscriptService, TranscriptAccessError } from "./service.js";
import type { CurrentAccount, ScheduleStudent } from "../accounts/service.js";

const studentId = "c31000000000000000000001";
const otherId = "c31000000000000000000002";
const student: ScheduleStudent = {
  id: studentId,
  fullName: "Test Student",
  studentId: "64-10001",
  studentType: "advising-student",
  major: "CS",
  currentSemester: 5,
  currentAcademicTermId: null,
};
const caller = (role: CurrentAccount["role"], id = "staff"): CurrentAccount => ({
  id,
  role,
  name: "Caller",
  email: role.endsWith("student") ? "caller@student.chronos.example" : "caller@chronos.example",
});

function setup() {
  const winter = new AcademicTerm({
    name: "Winter 2026",
    academicYear: "2026/2027",
    season: "winter",
  }).toObject();
  const spring = new AcademicTerm({
    name: "Spring 2027",
    academicYear: "2026/2027",
    season: "spring",
  }).toObject();
  const later = new AcademicTerm({
    name: "Winter 2027",
    academicYear: "2027/2028",
    season: "winter",
  }).toObject();
  const terms = [winter, spring, later];
  const termReference = (term: (typeof terms)[number]) => ({
    id: term._id.toString(),
    name: term.name,
    academicYear: term.academicYear,
    season: term.season,
  });
  const attendance = [winter, spring, later].map((term) =>
    new StudentTermAttendance({
      studentUserId: studentId,
      academicTermId: term._id.toString(),
    }).toObject(),
  );
  const result = new CourseAttemptResult({
    studentUserId: studentId,
    academicTermId: winter._id.toString(),
    courseCode: "CSEN 501",
    result: "F",
    makeups: [
      { attempt: "second", examinationDate: new Date("2027-10-01T09:00:00Z"), result: "C" },
      { attempt: "first", examinationDate: new Date("2027-09-01T09:00:00Z"), result: "F" },
    ],
  }).toObject();
  const course = new Course({
    code: "CSEN 501",
    name: "Algorithms",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
    majors: ["CS"],
    recommendedSemesters: [5],
    offeringSeasons: ["winter"],
    prerequisites: [],
  }).toObject();
  const deps = {
    getStudent: vi.fn(async (id: string) =>
      id === studentId
        ? student
        : id === otherId
          ? { ...student, id: otherId, studentType: "normal-student" as const }
          : null,
    ),
    getAttendance: vi.fn(async () => attendance),
    getTerms: vi.fn(async (ids: string[]) =>
      terms.filter((term) => ids.includes(term._id.toString())).map(termReference),
    ),
    getResults: vi.fn(async (_id: string, ids: string[]) =>
      ids.includes(result.academicTermId) ? [result] : [],
    ),
    getCourses: vi.fn(async () => [course]),
  };
  return { service: createTranscriptService(deps), deps, winter, result };
}

describe("transcript academic rules and authorization", () => {
  it("lists only explicitly attended years and allows an empty year", async () => {
    const { service, deps, winter } = setup();
    expect(
      await service.listAcademicYears(caller("advising-student", studentId), studentId),
    ).toEqual(["2027/2028", "2026/2027"]);
    const empty = await service.getTranscript(caller("coordinator"), studentId, "2027/2028");
    expect(empty.courses).toEqual([]);
    deps.getAttendance.mockResolvedValueOnce([
      new StudentTermAttendance({
        studentUserId: studentId,
        academicTermId: winter._id.toString(),
      }).toObject(),
    ]);
    await expect(
      service.getTranscript(caller("coordinator"), studentId, "2027/2028"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("keeps both makeup results with the original term and year", async () => {
    const { service } = setup();
    const transcript = await service.getTranscript(caller("advisor"), studentId, "2026/2027");
    expect(transcript.courses).toHaveLength(1);
    expect(transcript.courses[0]).toMatchObject({
      term: { season: "winter" },
      courseName: "Algorithms",
      result: "F",
      makeups: [
        { attempt: "first", examinationDate: "2027-09-01T09:00:00.000Z", result: "F" },
        { attempt: "second", examinationDate: "2027-10-01T09:00:00.000Z", result: "C" },
      ],
    });
    expect(
      (await service.getTranscript(caller("coordinator"), studentId, "2027/2028")).courses,
    ).toEqual([]);
  });

  it("shows a later Summer retake as a separate course attempt", async () => {
    const { service, deps, winter, result } = setup();
    const summer = new AcademicTerm({
      name: "Summer 2027",
      academicYear: "2026/2027",
      season: "summer",
    }).toObject();
    const summerResult = new CourseAttemptResult({
      studentUserId: studentId,
      academicTermId: summer._id.toString(),
      courseCode: result.courseCode,
      result: "B",
      makeups: [],
    }).toObject();
    deps.getAttendance.mockResolvedValue([
      new StudentTermAttendance({
        studentUserId: studentId,
        academicTermId: winter._id.toString(),
      }).toObject(),
      new StudentTermAttendance({
        studentUserId: studentId,
        academicTermId: summer._id.toString(),
      }).toObject(),
    ]);
    deps.getTerms.mockImplementation(async (ids: string[]) =>
      [winter, summer]
        .filter((term) => ids.includes(term._id.toString()))
        .map((term) => ({
          id: term._id.toString(),
          name: term.name,
          academicYear: term.academicYear,
          season: term.season,
        })),
    );
    deps.getResults.mockImplementation(async (_id: string, ids: string[]) =>
      [result, summerResult].filter((attempt) => ids.includes(attempt.academicTermId)),
    );

    const transcript = await service.getTranscript(caller("advisor"), studentId, "2026/2027");
    expect(transcript.courses).toHaveLength(2);
    expect(transcript.courses.map((course) => course.term.season)).toEqual(["winter", "summer"]);
    expect(transcript.courses[0]).toMatchObject({
      result: "F",
      makeups: [{ attempt: "first" }, { attempt: "second" }],
    });
    expect(transcript.courses[1]).toMatchObject({ result: "B", makeups: [] });
    expect(transcript.courses[0]?.id === transcript.courses[1]?.id).toBe(false);
  });

  it.each([
    ["advising-student", studentId, studentId, true],
    ["advising-student", "another", studentId, false],
    ["advisor", "staff", studentId, true],
    ["advisor", "staff", otherId, false],
    ["coordinator", "staff", studentId, true],
    ["coordinator", "staff", otherId, true],
    ["administrator", "staff", studentId, false],
    ["normal-student", otherId, otherId, false],
  ] as const)("checks %s access to %s", async (role, id, target, allowed) => {
    const { service } = setup();
    const operation = service.listAcademicYears(caller(role, id), target);
    if (allowed) await expect(operation).resolves.toBeDefined();
    else await expect(operation).rejects.toBeInstanceOf(TranscriptAccessError);

    const pdfOp = service.getTranscriptPdf(caller(role, id), target, "2026/2027");
    if (allowed) {
      const pdf = await pdfOp;
      expect(Buffer.isBuffer(pdf)).toBe(true);
      expect(pdf.toString("utf-8").startsWith("%PDF-1.4")).toBe(true);
    } else {
      await expect(pdfOp).rejects.toBeInstanceOf(TranscriptAccessError);
    }
  });

  it("rejects duplicate makeup attempt labels", async () => {
    const duplicate = new CourseAttemptResult({
      studentUserId: studentId,
      academicTermId: "term",
      courseCode: "CSEN 501",
      makeups: [
        { attempt: "first", examinationDate: new Date(), result: "F" },
        { attempt: "first", examinationDate: new Date(), result: "C" },
      ],
    });
    await expect(duplicate.validate()).rejects.toBeDefined();
  });
});
