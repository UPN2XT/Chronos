import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { findTaggedDemoUser } from "../../infrastructure/demo-users.js";
import { getStudentProfile } from "../accounts/service.js";
import type { CreateGraduationPlanInput, GraduationPlanContext } from "./contract.js";
import { ExitExamRequest, GraduationPlan } from "./model.js";
import { graduationPlanService } from "./service.js";

// Demo records. Plans are built by the real service so they pass
// the same academic validation a live submission re-runs. Each record carries the
// demo seed tag and is keyed by its student, so reruns never add a second copy and
// cleanup removes only these records.

type Season = "winter" | "spring" | "summer";
const seasons: Season[] = ["winter", "spring", "summer"];
const exampleSubmittedAt = new Date("2026-11-10T09:00:00.000Z");
const acceptedExampleSubmittedAt = new Date("2026-11-12T09:00:00.000Z");
const exampleExitExamRequestedAt = new Date("2026-11-11T09:00:00.000Z");

/**
 * Assigns every remaining course to the next Winter, Spring and Summer terms in
 * that order, respecting offering seasons, prerequisite order and the per-term
 * credit-hour allowance. Returns null when no such placement is found.
 */
export function buildCompleteDemoPlanTerms(
  context: GraduationPlanContext,
): CreateGraduationPlanInput["terms"] | null {
  const limit = context.student.allowedCreditHours ?? 24;
  const academicYear = context.availableTerms.at(-1)?.academicYear ?? "2026/2027";
  const satisfied = new Set(
    [...context.completedCourses, ...context.currentCourses].map((course) =>
      course.code.toUpperCase(),
    ),
  );
  const assigned = new Set<string>();
  const terms: CreateGraduationPlanInput["terms"] = [];
  for (const season of seasons) {
    const placed: string[] = [];
    let hours = 0;
    for (const course of context.remainingCourses) {
      const creditHours = course.creditHours ?? 0;
      if (assigned.has(course.code) || !course.offeringSeasons.includes(season)) continue;
      if (hours + creditHours > limit) continue;
      if (!course.prerequisites.every((prerequisite) => satisfied.has(prerequisite.toUpperCase())))
        continue;
      placed.push(course.code);
      assigned.add(course.code);
      hours += creditHours;
    }
    // Courses placed this term satisfy prerequisites only in later terms.
    for (const code of placed) satisfied.add(code.toUpperCase());
    if (placed.length > 0) terms.push({ season, academicYear, courseCodes: placed });
  }
  return assigned.size === context.remainingCourses.length && terms.length > 0 ? terms : null;
}

async function seedPlan(
  student: { userId: string; advisorUserId: string; coordinatorUserId?: string },
  status: "draft" | "submitted" | "accepted",
) {
  const existing = await GraduationPlan.findOne({ studentUserId: student.userId }).lean();
  if (existing) {
    if (existing.seedTag !== demoSeedTag) return null;
    if (
      status === "accepted" &&
      existing.status === "submitted" &&
      existing.submittedAt?.getTime() === acceptedExampleSubmittedAt.getTime() &&
      student.coordinatorUserId
    ) {
      await acceptSeedPlan(student.coordinatorUserId, existing._id.toString());
      return GraduationPlan.findById(existing._id).lean();
    }
    return existing;
  }
  const actor = { role: "advisor", id: student.advisorUserId };
  const context = await graduationPlanService.getPlanContext(student.userId, actor);
  const terms = buildCompleteDemoPlanTerms(context);
  if (!terms) {
    console.log(`Skipped demo graduation plan for ${context.student.studentId}.`);
    return null;
  }
  const plan = await graduationPlanService.createPlan(student.advisorUserId, {
    studentUserId: student.userId,
    terms,
  });
  if (status === "accepted") {
    if (!student.coordinatorUserId)
      throw new Error("An accepted graduation plan requires the demo Coordinator.");
    await GraduationPlan.updateOne(
      { _id: plan.id, status: "draft" },
      {
        $set: {
          status: "submitted",
          submittedAt: acceptedExampleSubmittedAt,
          seedTag: demoSeedTag,
        },
      },
    );
    await acceptSeedPlan(student.coordinatorUserId, plan.id);
  }
  return GraduationPlan.findOneAndUpdate(
    { _id: plan.id, status: status === "accepted" ? "accepted" : "draft" },
    {
      $set: {
        seedTag: demoSeedTag,
        ...(status === "submitted" ? { status, submittedAt: exampleSubmittedAt } : {}),
      },
    },
    { returnDocument: "after" },
  ).lean();
}

async function acceptSeedPlan(coordinatorId: string, planId: string) {
  await graduationPlanService.decidePlan(coordinatorId, planId, {
    decision: "accepted",
    responseNote: "The remaining courses fit within the one-year graduation window.",
  });
}

/**
 * Creates the graduation demo records:
 * - a complete plan already submitted for `submitted` (the Coordinator can decide it),
 * - a complete private draft for `draft` that its Advisor can submit live,
 * - a pending exit-exam request for `exitExam`.
 */
export async function provisionCoordinatorNoticeDemoGraduationRecords(students: {
  submitted: { userId: string; advisorUserId: string } | null;
  draft: { userId: string; advisorUserId: string } | null;
  accepted: { userId: string; advisorUserId: string; coordinatorUserId: string } | null;
  exitExam: {
    userId: string;
    advisorUserId: string;
    courseCode: string;
  } | null;
}) {
  const submitted = students.submitted ? await seedPlan(students.submitted, "submitted") : null;
  const draft = students.draft ? await seedPlan(students.draft, "draft") : null;
  const accepted = students.accepted ? await seedPlan(students.accepted, "accepted") : null;
  let exitExam = null;
  if (students.exitExam) {
    const { userId, advisorUserId, courseCode } = students.exitExam;
    await ExitExamRequest.updateOne(
      { seedTag: demoSeedTag, studentUserId: userId },
      {
        $setOnInsert: {
          studentUserId: userId,
          advisorUserId,
          courseCode,
          status: "pending",
          reason: `${courseCode} is offered only in Spring, and the student's graduation window has no remaining Spring placement.`,
          seedTag: demoSeedTag,
          createdAt: exampleExitExamRequestedAt,
          updatedAt: exampleExitExamRequestedAt,
        },
      },
      { upsert: true, runValidators: true, timestamps: false },
    );
    exitExam = await ExitExamRequest.findOne({
      seedTag: demoSeedTag,
      studentUserId: userId,
    }).lean();
  }
  return { submitted, draft, accepted, exitExam };
}

export async function deleteCoordinatorNoticeDemoGraduationRecords(
  studentUserIds: readonly string[],
) {
  if (studentUserIds.length === 0) return;
  const filter = { seedTag: demoSeedTag, studentUserId: { $in: [...studentUserIds] } };
  await GraduationPlan.deleteMany(filter);
  await ExitExamRequest.deleteMany(filter);
}

const campusExitExamCases = [
  { key: "advising-student-7", status: "pending", responseNote: null },
  {
    key: "advising-student-13",
    status: "approved",
    responseNote: "The department confirmed the exit-exam sitting for this course.",
  },
  {
    key: "advising-student-14",
    status: "rejected",
    responseNote: "The course can be completed within the student's remaining terms.",
  },
] as const;
const campusExitExamTag = "chronos-campus-exit-exams-v1";

export async function provisionCampusExitExamCases(auth: Auth, mode: "create" | "delete") {
  if (mode === "delete") {
    await ExitExamRequest.deleteMany({ seedTag: campusExitExamTag });
    return;
  }

  const coordinator = await findTaggedDemoUser(auth, "coordinator");
  if (!coordinator) return;
  for (const { key, status, responseNote } of campusExitExamCases) {
    const student = await findTaggedDemoUser(auth, key);
    if (!student) continue;
    const profile = await getStudentProfile(student.id);
    if (profile?.seedTag !== demoSeedTag || !profile.assignedAdvisorId) continue;
    const courseCode = profile.major === "DMET" ? "DMET 601" : "CSEN 603";
    const decidedAt = status === "pending" ? null : acceptedExampleSubmittedAt;
    await ExitExamRequest.updateOne(
      { studentUserId: student.id, seedTag: campusExitExamTag },
      {
        $setOnInsert: {
          studentUserId: student.id,
          seedTag: campusExitExamTag,
          advisorUserId: profile.assignedAdvisorId,
          courseCode,
          status,
          reason: "Request to complete the remaining course by exit exam before graduation.",
          responseNote,
          decidedAt,
          decidedBy: decidedAt ? coordinator.id : null,
          createdAt: exampleExitExamRequestedAt,
          updatedAt: decidedAt ?? exampleExitExamRequestedAt,
        },
      },
      { upsert: true, runValidators: true, timestamps: false },
    );
  }
}
