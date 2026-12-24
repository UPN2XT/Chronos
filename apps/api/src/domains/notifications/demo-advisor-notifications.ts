import mongoose, { Types } from "mongoose";
import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import {
  advisorAssignmentNotificationType,
  buildAdvisorAssignmentNotification,
} from "../accounts/advisor-notifications.js";
import { getStudentProfile } from "../accounts/service.js";
import { SlotChangeRequest } from "../requests/model.js";
import {
  notifyAssignedAdvisorOfSlotChange,
  slotChangeEventId,
  slotChangeNotificationTypes,
  type SlotChangeAdvisorEvent,
} from "../requests/advisor-notifications.js";
import { requestsService } from "../requests/service.js";
import { calendarService } from "../schedules/calendar-service.js";
import { Notification } from "./model.js";
import { notifications } from "./service.js";

// Demo inbox examples. Every example is built by the live producers, so seeded
// notices match the ones advisors receive from assignments and slot-change requests.

export const demoAdvisorNoticeNotificationTypes = [
  advisorAssignmentNotificationType,
  slotChangeNotificationTypes.submitted,
  slotChangeNotificationTypes.withdrawn,
] as const;

/** Fixture that submits and withdraws one example slot-change request. */
export const demoAdvisorNoticeWithdrawnExample = {
  studentKey: "advising-student-11",
  preferenceNote: "Please move my lab to an earlier session if a seat opens.",
} as const;

type DemoEntry = Awaited<ReturnType<typeof getTaggedDemoUsers>>[number];

async function demoAdvisingStudents(entries: DemoEntry[]) {
  const students = [];
  for (const entry of entries.filter((e) => e.fixture.role === "advising-student")) {
    const profile = await getStudentProfile(entry.user.id);
    if (profile?.seedTag === demoSeedTag) students.push({ ...entry, profile });
  }
  return students;
}

/** Seed missing examples; reruns never duplicate or unread an existing notice. */
export async function initDemoAdvisorNoticeNotifications(auth: Auth) {
  const entries = await getTaggedDemoUsers(auth);
  const demoAdvisorIds = new Set(
    entries.filter((entry) => entry.fixture.role === "advisor").map((entry) => entry.user.id),
  );
  const students = await demoAdvisingStudents(entries);

  // 1. The current demo assignment of each advising student, as a live assignment would announce it.
  for (const { user, profile } of students) {
    const advisorUserId = profile.assignedAdvisorId;
    if (!advisorUserId || !demoAdvisorIds.has(advisorUserId)) continue;
    await notifications.publish(
      buildAdvisorAssignmentNotification({
        studentUserId: user.id,
        advisorUserId,
        historyLength: profile.advisorHistory?.length ?? 0,
        student: { fullName: user.name ?? null, studentId: profile.studentId ?? null },
        occurredAt: profile.createdAt ?? new Date(),
      }),
    );
  }

  // 2. A withdrawn example: submitted and withdrawn through the live services.
  const example = students.find(
    (s) => s.fixture.key === demoAdvisorNoticeWithdrawnExample.studentKey,
  );
  if (
    example &&
    !(await SlotChangeRequest.exists({
      requester: example.profile._id,
      preferenceNote: demoAdvisorNoticeWithdrawnExample.preferenceNote,
    }))
  ) {
    const caller = { ...example.user, role: "advising-student" as const };
    const own = await requestsService.getMySlotChangeRequests(caller);
    const pendingSlots = new Set(
      own.filter((r) => r.status === "Pending").map((r) => r.currentSlot.id),
    );
    try {
      const weekly = await calendarService.getWeeklySchedule(caller, caller.id);
      const slot =
        weekly.schedule?.sessions.find(
          (s) =>
            s.courseCode === "CSEN 501" && s.component === "tutorial" && !pendingSlots.has(s.id),
        ) ?? weekly.schedule?.sessions.find((s) => !pendingSlots.has(s.id));
      if (slot) {
        const request = await requestsService.createSlotChangeRequest(caller, {
          courseCode: slot.courseCode,
          componentType: slot.component,
          currentSlotId: slot.id,
          preferenceNote: demoAdvisorNoticeWithdrawnExample.preferenceNote,
        });
        await requestsService.withdrawSlotChangeRequest(caller, request.id);
      }
    } catch (error) {
      // The example needs a review-ready schedule before the advising deadline; an edited
      // demo database keeps its data and simply skips this example.
      if (!(error instanceof Error && "status" in error)) throw error;
      console.log(`Skipped withdrawn example: ${error.message}`);
    }
  }

  // 3. Backfill notices for demo slot-change requests created before these notices existed.
  // A request that already has a notice (for any advisor) is left as it is.
  for (const { profile } of students) {
    const requests = await SlotChangeRequest.find({ requester: profile._id })
      .select("_id requester courseCode componentType currentSlot status createdAt updatedAt")
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    for (const request of requests) {
      const events: SlotChangeAdvisorEvent[] =
        request.status === "Withdrawn" ? ["submitted", "withdrawn"] : ["submitted"];
      for (const event of events) {
        const requestId = request._id.toString();
        if (await Notification.exists({ eventId: slotChangeEventId(requestId, event) })) continue;
        await mongoose.connection.transaction((session) =>
          notifyAssignedAdvisorOfSlotChange(
            event,
            request.requester as Types.ObjectId,
            { ...request, requestId },
            session,
            event === "submitted" ? request.createdAt : request.updatedAt,
          ),
        );
      }
    }
  }
}

/** Remove notices from tagged demo inboxes and the withdrawn example request. */
export async function deleteDemoAdvisorNoticeNotifications(auth: Auth) {
  const entries = await getTaggedDemoUsers(auth);
  const demoUserIds = entries.map((entry) => entry.user.id);
  await Notification.deleteMany({
    recipientUserId: { $in: demoUserIds },
    type: { $in: [...demoAdvisorNoticeNotificationTypes] },
  });
  const example = (await demoAdvisingStudents(entries)).find(
    (s) => s.fixture.key === demoAdvisorNoticeWithdrawnExample.studentKey,
  );
  if (example) {
    await SlotChangeRequest.deleteMany({
      requester: example.profile._id,
      preferenceNote: demoAdvisorNoticeWithdrawnExample.preferenceNote,
      status: "Withdrawn",
    });
  }
}
