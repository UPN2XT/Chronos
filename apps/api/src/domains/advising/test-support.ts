import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "./model.js";

/** Test fixture only: one academic attempt used to classify mandatory-course candidates. */
export async function createAcademicCourseRecordFixture(input: {
  studentUserId: string;
  courseCode: string;
  status: "passed" | "failed" | "unattended";
  courseName?: string;
}) {
  await AcademicCourseRecord.create({
    studentUserId: input.studentUserId,
    courseCode: input.courseCode,
    courseName: input.courseName ?? null,
    status: input.status,
    academicTermLabel: "Winter 2025",
    attemptedAt: new Date("2025-01-15T00:00:00.000Z"),
  });
}

/** Test fixture only: an approved mandatory-course removal, which excludes the course from candidates. */
export async function createApprovedMandatoryRemovalFixture(input: {
  studentUserId: string;
  courseCode: string;
}) {
  await MandatoryCourseRemovalRequest.create({
    studentUserId: input.studentUserId,
    courseCode: input.courseCode,
    status: "approved",
  });
}

export async function countMandatoryCourseRemovalRequests() {
  return MandatoryCourseRemovalRequest.countDocuments();
}
