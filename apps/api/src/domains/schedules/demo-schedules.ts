import mongoose, { type ClientSession } from "mongoose";
import type { Auth } from "../../infrastructure/auth.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { demoSeedTag, demoUsers, type DemoUser } from "../../infrastructure/demo-fixtures.js";
import { attachDemoTerm } from "../accounts/demo-profiles.js";
import { StudentProfile } from "../accounts/model.js";
import { getStudentDetails, getScheduleStudent } from "../accounts/service.js";
import { getCoursesByCodes } from "../courses/service.js";
import { getTermOfferings } from "../offerings/service.js";
import { acquireOfferingTermMutation, prepareOfferingTermMutation } from "../offerings/mutation.js";
import { synchronizeDemoSlotCounts } from "../offerings/demo-offerings.js";
import { demoReminderTermId } from "../terms/demo-terms.js";
import { StudentSchedule, ScheduleWorkflow, StandardScheduleTemplate } from "./model.js";
import { inspectAssignments } from "./validation.js";
import { scheduleStage } from "./visibility.js";
import type { ScheduleAction } from "./contract.js";

const scenarios = [
  "review-ready",
  "processed",
  "incomplete",
  "reopened",
  "not-started",
  "private",
  "pending-approval",
  "stale",
  "review-ready",
  "processed",
] as const;

async function repairCalendarDemoSchedule(
  student: NonNullable<Awaited<ReturnType<typeof getScheduleStudent>>>,
  termId: string,
  coordinatorId: string,
  offerings: Awaited<ReturnType<typeof getTermOfferings>>,
  courses: Awaited<ReturnType<typeof getCoursesByCodes>>,
  session: ClientSession,
): Promise<string | undefined> {
  const key = { studentUserId: student.id, academicTermId: termId };
  const schedule = await StudentSchedule.findOne(key).session(session).lean();
  if (student.studentType !== "normal-student" || schedule?.kind !== "standard") return;
  const assignments = schedule.assignments.map(({ courseCode, offeringRevision, slotIds }) => ({
    courseCode,
    offeringRevision:
      offerings.find((offering) => offering.courseCode === courseCode)?.revision ??
      offeringRevision,
    slotIds,
  }));
  if (
    assignments.every(
      (assignment, index) =>
        assignment.offeringRevision === schedule.assignments[index]!.offeringRevision,
    )
  )
    return;

  const workflow = await ScheduleWorkflow.findOne(key).session(session).lean();
  const template =
    schedule.standardTemplateId && mongoose.Types.ObjectId.isValid(schedule.standardTemplateId)
      ? await StandardScheduleTemplate.findById(schedule.standardTemplateId).session(session).lean()
      : null;
  const assignmentKey = (items: typeof assignments) =>
    JSON.stringify(
      items
        .map(({ courseCode, offeringRevision, slotIds }) => [
          courseCode,
          offeringRevision,
          [...slotIds].sort(),
        ])
        .sort(([left], [right]) => String(left).localeCompare(String(right))),
    );
  if (
    schedule.seedTag !== demoSeedTag ||
    workflow?.seedTag !== demoSeedTag ||
    scheduleStage(schedule.kind, schedule._id.toString(), schedule.revision, workflow.actions) !==
      "processed" ||
    template?.seedTag !== demoSeedTag ||
    !template.published ||
    template.academicTermId !== termId ||
    template.major !== student.major ||
    template.semester !== student.currentSemester ||
    template.groupNumber !== schedule.groupNumber ||
    assignmentKey(template.assignments) !== assignmentKey(schedule.assignments)
  )
    return "schedule, release, or template does not match the seeded demo records";
  if (
    await StudentSchedule.exists({
      standardTemplateId: template._id.toString(),
      _id: { $ne: schedule._id },
    }).session(session)
  )
    return "the standard template is shared with another schedule";

  const { issues } = inspectAssignments(
    termId,
    schedule.requiredCourseCodes,
    assignments,
    courses,
    offerings,
  );
  for (const { courseCode } of assignments) {
    const offering = offerings.find((entry) => entry.courseCode === courseCode);
    if (
      offering?.seedTag !== demoSeedTag ||
      !offering.eligibleGroups.some(
        (group) => group.major === student.major && group.semester === student.currentSemester,
      )
    )
      issues.push(`${courseCode}: offering is outside the seeded group.`);
  }
  if (issues.length) return issues.join(" ");

  const revision = schedule.revision + 1;
  const now = new Date();
  await StandardScheduleTemplate.updateOne(
    { _id: template._id },
    { $set: { assignments } },
    { session, runValidators: true },
  );
  await StudentSchedule.updateOne(
    { _id: schedule._id },
    {
      $set: {
        assignments,
        revision,
        validation: { revision, checkedAt: now, checkedBy: coordinatorId, blockingIssues: [] },
      },
    },
    { session, runValidators: true },
  );
  await ScheduleWorkflow.updateOne(
    { _id: workflow._id },
    {
      $push: {
        actions: {
          action: "schedule-assigned",
          occurredAt: now,
          actorUserId: coordinatorId,
          actorRole: "coordinator",
          sourceId: schedule._id.toString(),
          revision,
        },
      },
    },
    { session, runValidators: true },
  );
}

export async function provisionDemoSchedules(
  auth: Auth,
  mode: "create" | "delete",
  termId?: string,
  offerings: Awaited<ReturnType<typeof getTermOfferings>> = [],
  fixtures: readonly DemoUser[] = demoUsers,
) {
  await Promise.all([
    StudentSchedule.init(),
    ScheduleWorkflow.init(),
    StandardScheduleTemplate.init(),
  ]);
  const entries = await getTaggedDemoUsers(auth, fixtures);
  const coordinator = entries.find((entry) => entry.fixture.role === "coordinator")?.user;
  if (mode === "create" && termId) await prepareOfferingTermMutation(termId);
  const session = await mongoose.startSession();
  try {
    const repairIssue = await session.withTransaction(async () => {
      let repairIssue: string | undefined;
      if (mode === "delete") {
        const protectedTemplates = await StudentSchedule.distinct("standardTemplateId", {
          seedTag: { $ne: demoSeedTag },
        }).session(session);
        await StudentSchedule.deleteMany({ seedTag: demoSeedTag }, { session });
        await ScheduleWorkflow.deleteMany({ seedTag: demoSeedTag }, { session });
        await StandardScheduleTemplate.deleteMany(
          {
            seedTag: demoSeedTag,
            _id: {
              $nin: protectedTemplates.filter((id) => id && mongoose.Types.ObjectId.isValid(id)),
            },
          },
          { session },
        );
      } else if (termId && coordinator) {
        await acquireOfferingTermMutation(termId, session);
        // Reminder setup: its profile term must be set before the timetable loop.
        await provisionDemoDeadlineReminderInSession(entries, session);
        // Read revisions under the same lock/transaction as assignments and seat accounting.
        const currentOfferings = await getTermOfferings(
          termId,
          offerings.map((o) => o.courseCode),
          session,
        );
        const courses = await getCoursesByCodes(
          currentOfferings.map((o) => o.courseCode),
          session,
        );
        for (const { fixture, user } of entries.filter(
          (e) =>
            e.fixture.role.endsWith("student") &&
            !e.fixture.key.startsWith("finance-demo-student-"),
        )) {
          const profile = await getStudentDetails(user.id);
          if (!profile) continue;
          const context = await getScheduleStudent(user.id);
          if (context?.currentAcademicTermId && context.currentAcademicTermId !== termId) continue;
          await attachDemoTerm(user.id, termId, session);
          if (fixture.key === "normal-student" && context?.currentAcademicTermId === termId) {
            repairIssue = await repairCalendarDemoSchedule(
              context,
              termId,
              coordinator.id,
              currentOfferings,
              courses,
              session,
            );
          }
          // Preserve existing schedules outside the targeted calendar demo repair.
          if (
            (await StudentSchedule.exists({
              studentUserId: user.id,
              academicTermId: termId,
            }).session(session)) ||
            (await ScheduleWorkflow.exists({
              studentUserId: user.id,
              academicTermId: termId,
            }).session(session))
          )
            continue;
          const number =
            fixture.key === "advising-student" ? 1 : Number(fixture.key.split("-").at(-1));
          const scenario =
            fixture.scheduleScenario ??
            (fixture.role === "normal-student" ? "processed" : scenarios[number - 1]!);
          if (scenario === "not-started") continue;
          const normal = fixture.role === "normal-student";
          const normalGroupNumber =
            fixture.key === "normal-student-2" ||
            fixture.key === "normal-student-3" ||
            fixture.key === "marketplace-student-b"
              ? "2"
              : fixture.key === "marketplace-student-c"
                ? "3"
                : normal
                  ? "1"
                  : null;
          const majorCourse = profile.major === "DMET" ? "DMET 502" : "CSEN 502";
          const requiredCourseCodes =
            normal || profile.academicStanding === "good-academic-standing"
              ? ["MATH 501", "DMET 501", "CSEN 501", "CSEN 503", "CSEN 605", majorCourse]
              : ["MATH 501", "DMET 501", "CSEN 501", majorCourse];
          const selected = requiredCourseCodes.map((code) =>
            currentOfferings.find((o) => o.courseCode === code),
          );
          if (selected.some((o) => !o)) continue;
          const completeAssignments = selected.map((o) => ({
            courseCode: o!.courseCode,
            offeringRevision: o!.revision,
            slotIds: o!.slots.filter((s) => s.groupNumber === "1").map((s) => s.id),
          }));
          const alternateGroupAssignments = selected.map((o) => ({
            courseCode: o!.courseCode,
            offeringRevision: o!.revision,
            slotIds: o!.slots.filter((s) => s.groupNumber === "2").map((s) => s.id),
          }));
          const group3Assignments = selected.map((o) => ({
            courseCode: o!.courseCode,
            offeringRevision: o!.revision,
            slotIds: o!.slots.filter((s) => s.groupNumber === "3").map((s) => s.id),
          }));
          const assignments =
            fixture.scheduleScenario === "slot-assignment"
              ? selected.map((offering) => ({
                  courseCode: offering!.courseCode,
                  offeringRevision: offering!.revision,
                  slotIds: [],
                }))
              : structuredClone(
                  normalGroupNumber === "3"
                    ? group3Assignments
                    : normalGroupNumber === "2"
                      ? alternateGroupAssignments
                      : completeAssignments,
                );
          if (scenario === "incomplete") assignments.at(-1)!.slotIds.pop();
          let standardTemplateId: string | null = null;
          if (normal) {
            const template = await StandardScheduleTemplate.findOneAndUpdate(
              {
                academicTermId: termId,
                major: profile.major,
                semester: profile.currentSemester,
                groupNumber: "1",
              },
              {
                $setOnInsert: {
                  academicTermId: termId,
                  major: profile.major,
                  semester: profile.currentSemester,
                  groupNumber: "1",
                  published: true,
                  assignments: completeAssignments,
                  seedTag: demoSeedTag,
                },
              },
              { upsert: true, returnDocument: "after", session, runValidators: true },
            );
            if (template?.seedTag !== demoSeedTag) continue;
            const group2Template = await StandardScheduleTemplate.findOneAndUpdate(
              {
                academicTermId: termId,
                major: profile.major,
                semester: profile.currentSemester,
                groupNumber: "2",
              },
              {
                $setOnInsert: {
                  academicTermId: termId,
                  major: profile.major,
                  semester: profile.currentSemester,
                  groupNumber: "2",
                  published: true,
                  assignments: alternateGroupAssignments,
                  seedTag: demoSeedTag,
                },
              },
              { upsert: true, returnDocument: "after", session, runValidators: true },
            );
            const group3Template = await StandardScheduleTemplate.findOneAndUpdate(
              {
                academicTermId: termId,
                major: profile.major,
                semester: profile.currentSemester,
                groupNumber: "3",
              },
              {
                $setOnInsert: {
                  academicTermId: termId,
                  major: profile.major,
                  semester: profile.currentSemester,
                  groupNumber: "3",
                  published: true,
                  assignments: group3Assignments,
                  seedTag: demoSeedTag,
                },
              },
              { upsert: true, returnDocument: "after", session, runValidators: true },
            );
            if (normalGroupNumber === "3") {
              if (group3Template?.seedTag !== demoSeedTag) continue;
              standardTemplateId = group3Template._id.toString();
            } else if (normalGroupNumber === "2") {
              if (group2Template?.seedTag !== demoSeedTag) continue;
              standardTemplateId = group2Template._id.toString();
            } else {
              standardTemplateId = template._id.toString();
            }
          }
          const now = new Date();
          const inspected = inspectAssignments(
            termId,
            requiredCourseCodes,
            assignments,
            courses,
            currentOfferings,
          );
          if (fixture.scheduleScenario === "review-ready" || fixture.scheduleScenario === "draft") {
            if (inspected.issues.length)
              throw new Error(
                `Refusing to provision ${fixture.key}: ${inspected.issues.join(" ")}`,
              );
            for (const assignment of assignments) {
              const offering = currentOfferings.find(
                (o) => o.courseCode === assignment.courseCode,
              )!;
              if (
                offering.slots.some(
                  (s) =>
                    assignment.slotIds.includes(s.id) &&
                    s.assignedStudentCount >= s.maximumCapacity,
                )
              )
                throw new Error(
                  `No seat remains for ${assignment.courseCode}. No schedule/workflow was created.`,
                );
            }
          }
          const [record] = await StudentSchedule.create(
            [
              {
                studentUserId: user.id,
                academicTermId: termId,
                kind: normal ? "standard" : "advising",
                revision: scenario === "stale" || scenario === "reopened" ? 2 : 1,
                standardTemplateId,
                groupNumber: normalGroupNumber,
                requiredCourseCodes,
                assignments,
                validation: {
                  revision: 1,
                  checkedAt: now,
                  checkedBy: coordinator.id,
                  blockingIssues: inspected.issues,
                },
                seedTag: demoSeedTag,
              },
            ],
            { session },
          );
          const actions: ScheduleAction[] = normal
            ? ["schedule-assigned"]
            : scenario === "incomplete" ||
                scenario === "private" ||
                scenario === "draft" ||
                scenario === "slot-assignment"
              ? ["draft"]
              : scenario === "reopened"
                ? ["draft", "ready-for-student-review", "processed", "reopened"]
                : scenario === "processed"
                  ? ["draft", "ready-for-student-review", "processed"]
                  : scenario === "pending-approval"
                    ? ["draft", "ready-for-student-review", "pending-approval"]
                    : ["draft", "ready-for-student-review"];
          await ScheduleWorkflow.create(
            [
              {
                studentUserId: user.id,
                academicTermId: termId,
                seedTag: demoSeedTag,
                actions: actions.map((action, index) => ({
                  action,
                  occurredAt: new Date(now.getTime() + index),
                  actorUserId: coordinator.id,
                  actorRole: "coordinator",
                  sourceId: record!.id,
                  revision: action === "reopened" ? 2 : 1,
                })),
              },
            ],
            { session },
          );
        }
      }
      // Count persisted assignments, including incomplete drafts, in the same
      // transaction as schedule creation/removal and workflow events.
      const schedules = await StudentSchedule.find({}).session(session).lean();
      await synchronizeDemoSlotCounts(schedules, session);
      return repairIssue;
    });
    if (repairIssue) {
      console.warn(
        `Omar Ahmed's demo schedule repair was skipped (${repairIssue}). Use the Coordinator's standard-group assignment workflow.`,
      );
    }
  } finally {
    await session.endSession();
  }
}

/**
 * One fictional advising student in the reminder term with an open advising
 * schedule, assigned to the demo Advisor. The reminder worker notifies that Advisor and the
 * Coordinator once the server runs inside the term's 24-hour window. It runs before the
 * timetable loop, which skips students whose current term is not the main demo term. It runs
 * inside provisionDemoSchedules' transaction, so a failed seed leaves no reminder data behind.
 */
async function provisionDemoDeadlineReminderInSession(
  entries: Awaited<ReturnType<typeof getTaggedDemoUsers>>,
  session: mongoose.ClientSession,
) {
  const student = entries.find(
    ({ fixture }) => fixture.scheduleScenario === "deadline-reminder",
  )?.user;
  const advisor = entries.find(({ fixture }) => fixture.key === "advisor")?.user;
  const coordinator = entries.find(({ fixture }) => fixture.role === "coordinator")?.user;
  if (!student || !advisor || !coordinator) return;
  await StudentProfile.updateOne(
    { userId: student.id, seedTag: demoSeedTag },
    { $set: { currentAcademicTermId: demoReminderTermId, assignedAdvisorId: advisor.id } },
    { session },
  );
  // Reruns keep the existing schedule and its workflow history untouched: create only when
  // missing, so no timestamp changes on a rerun.
  const existing = await StudentSchedule.findOne({
    studentUserId: student.id,
    academicTermId: demoReminderTermId,
  })
    .session(session)
    .lean();
  if (existing) return;
  const [schedule] = await StudentSchedule.create(
    [
      {
        studentUserId: student.id,
        academicTermId: demoReminderTermId,
        kind: "advising",
        revision: 1,
        seedTag: demoSeedTag,
      },
    ],
    { session },
  );
  await ScheduleWorkflow.create(
    [
      {
        studentUserId: student.id,
        academicTermId: demoReminderTermId,
        seedTag: demoSeedTag,
        actions: [
          {
            action: "draft",
            occurredAt: new Date(),
            actorUserId: coordinator.id,
            actorRole: "coordinator",
            sourceId: schedule!._id.toString(),
          },
        ],
      },
    ],
    { session },
  );
}

export async function getProtectedDemoReferences() {
  const records = await StudentSchedule.find({ seedTag: { $ne: demoSeedTag } }).lean();
  const templates = await StandardScheduleTemplate.find().lean();
  const workflows = await ScheduleWorkflow.find({ seedTag: { $ne: demoSeedTag } }).lean();
  return {
    termIds: [...new Set([...records, ...templates, ...workflows].map((r) => r.academicTermId))],
    courseCodes: [
      ...new Set([...records, ...templates].flatMap((r) => r.assignments.map((a) => a.courseCode))),
    ],
  };
}
