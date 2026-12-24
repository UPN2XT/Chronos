import type { Auth } from "../../infrastructure/auth.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { AcademicCourseRecord, MandatoryCourseRemovalRequest } from "./model.js";

type DemoRecordSeed = {
  userKey: string;
  courseCode: string;
  status: "failed" | "unattended";
  grade: string | null;
  academicTermLabel: string;
  attemptedAt: string;
  fixtureKey: string;
};

// These are illustrative advising records. They are intentionally independent
// from transcript attempts so demo outcomes never imply real academic policy.
const records: DemoRecordSeed[] = [
  {
    userKey: "advising-student",
    courseCode: "CSEN 401",
    status: "failed",
    grade: "F",
    academicTermLabel: "Winter 2024",
    attemptedAt: "2025-02-01T09:00:00.000Z",
    fixtureKey: "primary-csen401-failed-1",
  },
  {
    userKey: "advising-student",
    courseCode: "CSEN 401",
    status: "failed",
    grade: "F",
    academicTermLabel: "Winter 2025",
    attemptedAt: "2026-02-01T09:00:00.000Z",
    fixtureKey: "primary-csen401-failed-2",
  },
  {
    userKey: "advising-student-2",
    courseCode: "MATH 401",
    status: "unattended",
    grade: null,
    academicTermLabel: "Winter 2025",
    attemptedAt: "2026-02-02T09:00:00.000Z",
    fixtureKey: "student2-math401-unattended",
  },
  {
    userKey: "advising-student-3",
    courseCode: "CSEN 401",
    status: "failed",
    grade: "F",
    academicTermLabel: "Winter 2025",
    attemptedAt: "2026-02-03T09:00:00.000Z",
    fixtureKey: "student3-csen401-approved-removal",
  },
  // Dina Hossam has exactly one failed remaining course.
  // CSEN 603 is offered only in Spring, so with the demo's single Winter 2026
  // term it cannot be placed in the next Winter, Spring or Summer window and is
  // therefore eligible for an exit-exam request.
  {
    userKey: "advising-student-10",
    courseCode: "CSEN 603",
    status: "failed",
    grade: "F",
    academicTermLabel: "Winter 2025",
    attemptedAt: "2026-02-05T09:00:00.000Z",
    fixtureKey: "student10-csen603-failed-exit-exam",
  },
];

const removalRequests = [
  {
    userKey: "advising-student",
    courseCode: "CSEN 401",
    status: "pending" as const,
    reason: "The student is awaiting the first makeup result.",
    fixtureKey: "primary-csen401-pending-removal",
  },
  {
    userKey: "advising-student-2",
    courseCode: "MATH 401",
    status: "pending" as const,
    reason: "Please review the recorded absence before assigning this course.",
    fixtureKey: "student2-math401-pending-removal",
  },
  {
    userKey: "advising-student-3",
    courseCode: "CSEN 401",
    status: "approved" as const,
    reason: "The student is eligible for a second makeup.",
    responseNote: "The student will take the second makeup before repeating the course.",
    decidedAt: new Date("2026-02-04T09:00:00.000Z"),
    fixtureKey: "student3-csen401-approved-removal",
  },
];

export async function provisionDemoAdvisingRecords(auth: Auth, mode: "create" | "delete") {
  if (mode === "create") {
    await Promise.all([AcademicCourseRecord.init(), MandatoryCourseRemovalRequest.init()]);
  }
  const users = new Map(
    (await getTaggedDemoUsers(auth)).map(({ fixture, user }) => [fixture.key, user]),
  );

  if (mode === "delete") {
    await Promise.all([
      AcademicCourseRecord.deleteMany({ seedTag: demoSeedTag }),
      MandatoryCourseRemovalRequest.deleteMany({ seedTag: demoSeedTag }),
    ]);
    return;
  }

  for (const record of records) {
    const user = users.get(record.userKey);
    if (!user) continue;
    await AcademicCourseRecord.updateOne(
      { seedTag: demoSeedTag, demoRecordKey: record.fixtureKey },
      {
        $setOnInsert: {
          studentUserId: user.id,
          courseCode: record.courseCode,
          status: record.status,
          grade: record.grade,
          academicTermLabel: record.academicTermLabel,
          attemptedAt: new Date(record.attemptedAt),
          seedTag: demoSeedTag,
          demoRecordKey: record.fixtureKey,
        },
      },
      { upsert: true, runValidators: true },
    );
  }

  for (const request of removalRequests) {
    const user = users.get(request.userKey);
    if (!user) continue;
    await MandatoryCourseRemovalRequest.updateOne(
      { seedTag: demoSeedTag, demoRecordKey: request.fixtureKey },
      {
        $setOnInsert: {
          studentUserId: user.id,
          courseCode: request.courseCode,
          status: request.status,
          reason: request.reason,
          responseNote: "responseNote" in request ? request.responseNote : null,
          decidedAt: "decidedAt" in request ? request.decidedAt : null,
          seedTag: demoSeedTag,
          demoRecordKey: request.fixtureKey,
        },
      },
      { upsert: true, runValidators: true },
    );
  }
}

export async function getRetainedAdvisingCourseCodes() {
  const [records, requests] = await Promise.all([
    AcademicCourseRecord.distinct("courseCode", { seedTag: { $ne: demoSeedTag } }),
    MandatoryCourseRemovalRequest.distinct("courseCode", { seedTag: { $ne: demoSeedTag } }),
  ]);
  return [...new Set([...records, ...requests])];
}
