import type { Auth } from "../../infrastructure/auth.js";
import { createHash } from "node:crypto";
import { comparisonDemoStudent, demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { findTaggedDemoUser, getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { getStudentProfile } from "../accounts/service.js";
import { calendarService } from "../schedules/calendar-service.js";
import { demoTermId } from "../terms/demo-terms.js";
import { getAcademicTerm, isBeforeTermDeadline } from "../terms/service.js";
import { SlotChangeRequest, SwapRequest } from "./model.js";
import { requestsService } from "./service.js";

const comparisonPreferenceNotes = {
  lab: "Please move my lab to a later group if a seat is available.",
  lecture: "I would prefer an earlier lecture if it fits my timetable.",
} as const;

export async function provisionPresentationSwapHistory(auth: Auth, mode: "create" | "delete") {
  if (mode === "delete") {
    await SwapRequest.deleteMany({ seedTag: demoSeedTag });
    return;
  }

  const user = await findTaggedDemoUser(auth, "normal-student-2");
  if (!user) return;
  const profile = await getStudentProfile(user.id);
  if (profile?.seedTag !== demoSeedTag) return;
  const open = await SwapRequest.findOne({ requester: profile._id, status: "Open" }).lean();
  if (!open) return;
  for (const [index, status] of (["Withdrawn", "Expired"] as const).entries()) {
    const id = createHash("sha256")
      .update(`swap-history:${user.id}:${status}`)
      .digest("hex")
      .slice(0, 24);
    const date = new Date(open.createdAt.getTime() - (index + 1) * 86_400_000);
    await SwapRequest.updateOne(
      { _id: id, seedTag: demoSeedTag },
      {
        $setOnInsert: {
          requester: open.requester,
          academicTermId: open.academicTermId,
          currentGroup: open.currentGroup,
          currentGroupTemplateId: open.currentGroupTemplateId,
          currentSchedule: open.currentSchedule,
          desiredGroups: open.desiredGroups,
          desiredGroupTemplateIds: open.desiredGroupTemplateIds,
          status,
          createdAt: date,
          updatedAt: date,
        },
      },
      { upsert: true, timestamps: false, runValidators: true },
    );
  }
}

/**
 * Remove every slot-change request of the tagged comparison demo student (the Pending
 * examples and the withdrawn example). The student's profile is deleted in the same
 * cleanup, so any request left behind would point at no profile. Runs before profiles are deleted.
 */
export async function deleteDemoSlotChangeRequests(auth: Auth) {
  const [entry] = await getTaggedDemoUsers(auth, [comparisonDemoStudent]);
  if (!entry) return;
  const profile = await getStudentProfile(entry.user.id);
  if (!profile || profile.seedTag !== demoSeedTag) return;
  await SlotChangeRequest.deleteMany({ requester: profile._id });
}

/** Add missing examples through the live service; never rewrite a request or repair a schedule. */
export async function provisionDemoSlotChangeRequests(auth: Auth) {
  const [entry] = await getTaggedDemoUsers(auth, [comparisonDemoStudent]);
  if (!entry) return;
  const caller = { ...entry.user, role: "advising-student" as const };
  const profile = await getStudentProfile(caller.id);
  if (!profile || profile.seedTag !== demoSeedTag || profile.currentAcademicTermId !== demoTermId)
    return;
  const term = await getAcademicTerm(demoTermId);
  if (!term || !isBeforeTermDeadline(term, "advising", new Date())) return;
  const weekly = await calendarService.getWeeklySchedule(caller, caller.id);
  if (
    weekly.availability !== "available" ||
    weekly.schedule?.stage !== "review-ready" ||
    weekly.schedule.workflow.status !== "ready-for-student-review" ||
    weekly.schedule.blockingIssues.length
  )
    return;
  for (const component of ["lab", "lecture"] as const) {
    if (
      await SlotChangeRequest.exists({
        requester: profile._id,
        academicTermId: demoTermId,
        courseCode: "CSEN 501",
        componentType: component,
      })
    )
      continue;
    const slot = weekly.schedule.sessions.find(
      (meeting) => meeting.courseCode === "CSEN 501" && meeting.component === component,
    );
    if (!slot) continue;
    await requestsService.createSlotChangeRequest(caller, {
      courseCode: slot.courseCode,
      componentType: component,
      currentSlotId: slot.id,
      preferenceNote: comparisonPreferenceNotes[component],
    });
  }
}

export async function provisionCampusSlotChangeHistory(auth: Auth) {
  const student = await findTaggedDemoUser(auth, comparisonDemoStudent.key);
  if (!student) return;
  const profile = await getStudentProfile(student.id);
  if (profile?.seedTag !== demoSeedTag || !profile.assignedAdvisorId) return;
  const request = await SlotChangeRequest.findOne({
    requester: profile._id,
    academicTermId: demoTermId,
    status: "Pending",
    componentType: "lab",
  }).lean();
  if (!request) return;
  const id = createHash("sha256")
    .update(`slot-change-history:${student.id}`)
    .digest("hex")
    .slice(0, 24);
  const reviewedAt = new Date(request.createdAt.getTime() - 86_400_000);
  await SlotChangeRequest.updateOne(
    { _id: id, requester: profile._id },
    {
      $setOnInsert: {
        requester: profile._id,
        academicTermId: request.academicTermId,
        scheduleId: request.scheduleId,
        scheduleRevision: request.scheduleRevision,
        courseCode: request.courseCode,
        componentType: request.componentType,
        currentSlot: request.currentSlot,
        preferenceNote: "Please move the lab to the last group on Tuesday.",
        responseNote: "That group has reached capacity.",
        reviewedBy: profile.assignedAdvisorId,
        status: "Rejected",
        reviewedAt,
        createdAt: new Date(reviewedAt.getTime() - 86_400_000),
        updatedAt: reviewedAt,
      },
    },
    { upsert: true, runValidators: true, timestamps: false },
  );
}
