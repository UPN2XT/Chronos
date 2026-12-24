import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { getStudentProfile } from "../accounts/service.js";
import { findCoordinatorNoticeParties } from "../accounts/coordinator-recipients.js";
import {
  findCoordinatorNoticeDemoPendingRemoval,
  provisionCoordinatorNoticeDemoAdvisingRecords,
  coordinatorNoticeDemoExitExamCourseCode,
  coordinatorNoticeDemoExitExamStudentKey,
} from "../advising/demo-coordinator-notifications.js";
import {
  buildMandatoryRemovalRequestedNotifications,
  mandatoryRemovalRequestedType,
} from "../advising/coordinator-notifications.js";
import {
  deleteCoordinatorNoticeDemoExtraHoursRequest,
  provisionCoordinatorNoticeDemoExtraHoursRequest,
} from "../finance/demo-coordinator-notifications.js";
import {
  buildExtraHoursRequestedNotifications,
  extraHoursRequestedType,
  financialReversalRequestedType,
} from "../finance/coordinator-notifications.js";
import {
  deleteCoordinatorNoticeDemoGraduationRecords,
  provisionCoordinatorNoticeDemoGraduationRecords,
} from "../graduation/demo-coordinator-notifications.js";
import { GraduationPlan } from "../graduation/model.js";
import {
  buildExitExamRequestedNotifications,
  buildGraduationPlanSubmittedNotifications,
  exitExamRequestedType,
  graduationPlanSubmittedType,
} from "../graduation/coordinator-notifications.js";
import { Notification } from "./model.js";
import { notifications } from "./service.js";

/**
 * Example Coordinator notifications, one per implemented event
 * type, each describing a real pending demo record the Coordinator can open and
 * decide. Only the tagged demo Coordinator receives them. The fixed event IDs make
 * reruns idempotent (read state is preserved) and let cleanup remove exactly these.
 *
 * Students used (see docs/notifications.md for the live walkthrough):
 * - Ahmed Tarek (advising-student-6): submitted plan, example notice.
 * - Salma Nasser (advising-student-11): complete draft plan to submit live.
 * - Hana Khaled (advising-student-8): pending exit-exam and extra-hours requests.
 * - Mohamed Salah (advising-student): existing pending mandatory-course removal.
 */
export const coordinatorNoticeDemoEventIds = {
  planSubmitted: "chronos-demo-coordinator-notice-v1-plan-submitted",
  exitExamRequested: "chronos-demo-coordinator-notice-v1-exit-exam-requested",
  mandatoryRemovalRequested: "chronos-demo-coordinator-notice-v1-mandatory-removal-requested",
  extraHoursRequested: "chronos-demo-coordinator-notice-v1-extra-hours-requested",
} as const;

export const coordinatorNoticeDemoStudentKeys = {
  submittedPlan: "advising-student-6",
  draftPlan: "advising-student-11",
  acceptedPlan: "advising-student-2",
  pendingRequests: coordinatorNoticeDemoExitExamStudentKey,
} as const;
export const coordinatorNoticeAcceptedPlanNoticeCount = 1;

// Includes the reversal request, which is produced live (no seeded example),
// so demo cleanup removes any such notice the demo Coordinator received.
export const coordinatorNoticeNotificationTypes = [
  graduationPlanSubmittedType,
  exitExamRequestedType,
  mandatoryRemovalRequestedType,
  extraHoursRequestedType,
  financialReversalRequestedType,
];

async function assignedStudent(userId: string | undefined) {
  if (!userId) return null;
  const profile = await getStudentProfile(userId);
  return profile?.assignedAdvisorId ? { userId, advisorUserId: profile.assignedAdvisorId } : null;
}

export async function provisionDemoCoordinatorNotice(auth: Auth, mode: "create" | "delete") {
  const users = new Map(
    (await getTaggedDemoUsers(auth)).map(({ fixture, user }) => [fixture.key, user]),
  );
  const coordinator = users.get("coordinator");
  const pendingStudentId = users.get(coordinatorNoticeDemoStudentKeys.pendingRequests)?.id;

  if (mode === "delete") {
    // The demo Coordinator is deleted next, so its inbox items (seeded
    // examples and any produced live during the demo) go with it.
    if (coordinator) {
      await Notification.deleteMany({
        recipientUserId: coordinator.id,
        $or: [
          { eventId: { $in: Object.values(coordinatorNoticeDemoEventIds) } },
          { type: { $in: coordinatorNoticeNotificationTypes } },
        ],
      });
    }
    const acceptedStudentId = users.get(coordinatorNoticeDemoStudentKeys.acceptedPlan)?.id;
    if (acceptedStudentId) {
      const acceptedPlan = await GraduationPlan.findOne({
        studentUserId: acceptedStudentId,
        seedTag: demoSeedTag,
        status: "accepted",
      })
        .select("_id")
        .lean();
      if (acceptedPlan) {
        await Notification.deleteOne({
          recipientUserId: acceptedStudentId,
          eventId: `graduation:plan:${acceptedPlan._id}:accepted`,
        });
      }
    }
    await deleteCoordinatorNoticeDemoExtraHoursRequest();
    await deleteCoordinatorNoticeDemoGraduationRecords(
      Object.values(coordinatorNoticeDemoStudentKeys).flatMap((key) => users.get(key)?.id ?? []),
    );
    if (pendingStudentId)
      await provisionCoordinatorNoticeDemoAdvisingRecords(pendingStudentId, "delete");
    return;
  }

  if (pendingStudentId)
    await provisionCoordinatorNoticeDemoAdvisingRecords(pendingStudentId, "create");
  const pendingStudent = await assignedStudent(pendingStudentId);
  const acceptedStudent = await assignedStudent(
    users.get(coordinatorNoticeDemoStudentKeys.acceptedPlan)?.id,
  );
  const coordinatorUser = users.get("coordinator");
  const graduation = await provisionCoordinatorNoticeDemoGraduationRecords({
    submitted: await assignedStudent(users.get(coordinatorNoticeDemoStudentKeys.submittedPlan)?.id),
    draft: await assignedStudent(users.get(coordinatorNoticeDemoStudentKeys.draftPlan)?.id),
    accepted:
      acceptedStudent && coordinatorUser
        ? { ...acceptedStudent, coordinatorUserId: coordinatorUser.id }
        : null,
    exitExam: pendingStudent
      ? { ...pendingStudent, courseCode: coordinatorNoticeDemoExitExamCourseCode }
      : null,
  });
  const extraHours = pendingStudent
    ? await provisionCoordinatorNoticeDemoExtraHoursRequest(pendingStudent)
    : null;
  const removal = await findCoordinatorNoticeDemoPendingRemoval();
  if (!coordinator) return;

  const recipients = [coordinator.id];
  const events = [];
  const plan = graduation.submitted;
  if (plan?.submittedAt) {
    const parties = await findCoordinatorNoticeParties(plan);
    events.push(
      ...buildGraduationPlanSubmittedNotifications(
        {
          planId: plan._id.toString(),
          studentUserId: plan.studentUserId,
          submittedAt: plan.submittedAt,
          termCount: plan.terms.length,
          totalCreditHours: plan.totalCreditHours,
          exitExamCourseCode: plan.exitExamCourseCode ?? null,
          parties,
        },
        recipients,
      ).map((event) => ({ ...event, eventId: coordinatorNoticeDemoEventIds.planSubmitted })),
    );
  }
  const exitExam = graduation.exitExam;
  if (exitExam) {
    const parties = await findCoordinatorNoticeParties(exitExam);
    events.push(
      ...buildExitExamRequestedNotifications(
        {
          requestId: exitExam._id.toString(),
          studentUserId: exitExam.studentUserId,
          courseCode: exitExam.courseCode,
          requestedAt: exitExam.createdAt,
          parties,
        },
        recipients,
      ).map((event) => ({ ...event, eventId: coordinatorNoticeDemoEventIds.exitExamRequested })),
    );
  }
  if (removal) {
    // The seeded removal predates advisor attribution; credit the assigned Advisor.
    const advisorUserId =
      removal.advisorUserId ?? (await assignedStudent(removal.studentUserId))?.advisorUserId;
    const parties = await findCoordinatorNoticeParties({
      studentUserId: removal.studentUserId,
      advisorUserId: advisorUserId ?? null,
    });
    events.push(
      ...buildMandatoryRemovalRequestedNotifications(
        {
          requestId: removal.id,
          courseCode: removal.courseCode,
          reason: removal.reason,
          requestedAt: removal.requestedAt,
          parties,
        },
        recipients,
      ).map((event) => ({
        ...event,
        eventId: coordinatorNoticeDemoEventIds.mandatoryRemovalRequested,
      })),
    );
  }
  if (extraHours) {
    const parties = await findCoordinatorNoticeParties(extraHours);
    events.push(
      ...buildExtraHoursRequestedNotifications(
        {
          requestId: extraHours._id.toString(),
          courseCodes: extraHours.courses.map((course) => course.courseCode),
          requestedHours:
            extraHours.requestedHours ??
            extraHours.courses.reduce((total, course) => total + course.creditHours, 0),
          totalCost: extraHours.totalCost,
          requestedAt: extraHours.createdAt ?? new Date(),
          parties,
        },
        recipients,
      ).map((event) => ({ ...event, eventId: coordinatorNoticeDemoEventIds.extraHoursRequested })),
    );
  }
  // Idempotent on (recipient, eventId): reruns keep the first content and read state.
  for (const event of events) await notifications.publish(event);
}
