import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "./model.js";

// Hana Khaled (advising-student-8) gets one failed,
// Spring-only course so a pending exit-exam request can be seeded for her
// without using Dina Hossam, whose exit-exam request stays available to perform
// live. Removed with the other tagged advising records on demo cleanup.
export const coordinatorNoticeDemoExitExamStudentKey = "advising-student-8";
export const coordinatorNoticeDemoExitExamCourseCode = "CSEN 603";
const failedRecordKey = "coordinator-notice-student8-csen603-failed";

export async function provisionCoordinatorNoticeDemoAdvisingRecords(
  studentUserId: string,
  mode: "create" | "delete",
) {
  if (mode === "delete") {
    await AcademicCourseRecord.deleteMany({ seedTag: demoSeedTag, demoRecordKey: failedRecordKey });
    return;
  }
  await AcademicCourseRecord.updateOne(
    { seedTag: demoSeedTag, demoRecordKey: failedRecordKey },
    {
      $setOnInsert: {
        studentUserId,
        courseCode: coordinatorNoticeDemoExitExamCourseCode,
        status: "failed",
        grade: "F",
        academicTermLabel: "Winter 2025",
        attemptedAt: new Date("2026-02-06T09:00:00.000Z"),
        seedTag: demoSeedTag,
        demoRecordKey: failedRecordKey,
      },
    },
    { upsert: true, runValidators: true },
  );
}

/** The seeded pending mandatory-course removal used for the example notice. */
export async function findCoordinatorNoticeDemoPendingRemoval() {
  const request = await MandatoryCourseRemovalRequest.findOne({
    seedTag: demoSeedTag,
    demoRecordKey: "primary-csen401-pending-removal",
    status: "pending",
  }).lean();
  return request
    ? {
        id: request._id.toString(),
        studentUserId: request.studentUserId,
        advisorUserId: request.advisorUserId ?? null,
        courseCode: request.courseCode,
        reason: request.reason ?? "",
        requestedAt: request.createdAt,
      }
    : null;
}
