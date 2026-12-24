import { getScheduleStudent } from "../accounts/service.js";
import { normalizeCourseCode } from "../advising/service.js";
import { getCoursesByCodes } from "../courses/service.js";
import {
  getTermOfferings,
  moveScheduleGroupSeats,
  OfferingScheduleCapacityError,
  withOfferingMutation,
} from "../offerings/service.js";
import { calendarService } from "./calendar-service.js";
import { ScheduleWorkflow, StudentSchedule } from "./model.js";
import { canViewScheduleStudent, scheduleStage } from "./visibility.js";
import { inspectAssignments, type Assignment } from "./validation.js";
import type { AssignDraftCourseSlotsBody } from "./calendar-contract.js";
import type { z } from "zod";
import { removeDraftCourseSlotBodySchema } from "./calendar-contract.js";

export class DraftCourseAssignmentError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message);
    this.name = "DraftCourseAssignmentError";
  }
}

export async function assignAdvisingDraftCourseSlots(
  actor: { id: string; role: string },
  studentUserId: string,
  courseCode: string,
  input: AssignDraftCourseSlotsBody,
  deps = { getStudent: getScheduleStudent, readSchedule: calendarService.getWeeklySchedule },
  allowReplacement = false,
) {
  if (actor.role !== "advisor" && actor.role !== "coordinator")
    throw new DraftCourseAssignmentError("Advisor or Coordinator access required.", 403);
  const student = await deps.getStudent(studentUserId);
  if (!student) throw new DraftCourseAssignmentError("Advising student not found.", 404);
  if (student.studentType !== "advising-student")
    throw new DraftCourseAssignmentError(
      "Only an advising student's draft can be assigned slots.",
      400,
    );
  if (!canViewScheduleStudent(actor.role, actor.id, student.id, student.studentType))
    throw new DraftCourseAssignmentError(
      "This student's schedule is outside your permitted scope.",
      403,
    );
  if (!student.currentAcademicTermId)
    throw new DraftCourseAssignmentError("No current academic term is assigned.", 404);
  const academicTermId = student.currentAcademicTermId;
  const target = normalizeCourseCode(courseCode);
  await withOfferingMutation(academicTermId, async (session) => {
    const schedule = await StudentSchedule.findOne({
      studentUserId: student.id,
      academicTermId,
    }).session(session);
    const workflow = await ScheduleWorkflow.findOne({ studentUserId: student.id, academicTermId })
      .session(session)
      .lean();
    if (!schedule) throw new DraftCourseAssignmentError("No draft schedule exists.", 404);
    if (
      schedule.kind !== "advising" ||
      scheduleStage(
        schedule.kind,
        schedule._id.toString(),
        schedule.revision,
        workflow?.actions ?? [],
      ) !== "draft"
    )
      throw new DraftCourseAssignmentError(
        "Only an open draft advising schedule can be changed.",
        409,
      );
    if (schedule.revision !== input.expectedRevision)
      throw new DraftCourseAssignmentError("This draft changed. Refresh it and try again.", 409);
    const assignment = schedule.assignments.find(
      (item) => normalizeCourseCode(item.courseCode) === target,
    );
    if (!assignment)
      throw new DraftCourseAssignmentError("Choose a course on the draft schedule first.", 409);
    if (allowReplacement && assignment.slotIds.length === 0)
      throw new DraftCourseAssignmentError("This course has no assigned slots to change.", 409);
    if (assignment.slotIds.length && !allowReplacement)
      throw new DraftCourseAssignmentError("This course already has assigned slots.", 409);
    const codes = schedule.assignments.map((item) => item.courseCode);
    const courses = await getCoursesByCodes(codes, session);
    const offerings = await getTermOfferings(academicTermId, codes, session);
    const offering = offerings.find((item) => item.courseCode === assignment.courseCode);
    if (!offering?.published)
      throw new DraftCourseAssignmentError("No published offering exists in this term.", 409);
    if (offering.revision !== input.offeringRevision)
      throw new DraftCourseAssignmentError(
        "The offering changed. Refresh its slots and try again.",
        409,
      );
    const next = {
      courseCode: assignment.courseCode,
      offeringRevision: offering.revision,
      slotIds: input.slotIds,
    };
    if (
      allowReplacement &&
      assignment.slotIds.length === next.slotIds.length &&
      assignment.slotIds.every((id) => next.slotIds.includes(id))
    )
      throw new DraftCourseAssignmentError("Choose a different slot group for this course.", 409);
    // Check the whole selected course, while other draft courses may still lack slots.
    const selected = inspectAssignments(academicTermId, [], [next], courses, offerings);
    if (selected.issues.length)
      throw new DraftCourseAssignmentError(selected.issues.join(" "), 409);
    const retainedAssignments = schedule.assignments.filter((item) => item !== assignment);
    const refreshedRetained = new Map<string, Assignment>();
    const assignmentsToInspect = [next];
    for (const retained of retainedAssignments) {
      const retainedOffering = offerings.find((item) => item.courseCode === retained.courseCode);
      if (!retained.slotIds.length) {
        refreshedRetained.set(retained.courseCode, {
          courseCode: retained.courseCode,
          offeringRevision: retainedOffering?.published
            ? retainedOffering.revision
            : retained.offeringRevision,
          slotIds: [...retained.slotIds],
        });
        continue;
      }
      if (!retainedOffering?.published)
        throw new DraftCourseAssignmentError(
          `${retained.courseCode}: the assigned offering is missing or unpublished. Ask an Administrator to republish it or remove this course from the draft, then refresh.`,
          409,
        );
      const current = {
        courseCode: retained.courseCode,
        offeringRevision: retainedOffering.revision,
        slotIds: [...retained.slotIds],
      };
      refreshedRetained.set(retained.courseCode, current);
      assignmentsToInspect.push(current);
    }
    const retainedValidation = inspectAssignments(
      academicTermId,
      [],
      assignmentsToInspect,
      courses,
      offerings,
      { allowUnassignedComponents: true },
    );
    if (retainedValidation.issues.length) {
      throw new DraftCourseAssignmentError(
        `${retainedValidation.issues[0]} Review the assigned groups for the listed course or courses before retrying.`,
        409,
      );
    }
    const assignments = schedule.assignments.map((item) =>
      item === assignment
        ? next
        : (refreshedRetained.get(item.courseCode) ?? {
            courseCode: item.courseCode,
            offeringRevision: item.offeringRevision,
            slotIds: [...item.slotIds],
          }),
    );
    try {
      await moveScheduleGroupSeats({
        academicTermId,
        from: schedule.assignments,
        to: assignments,
        session,
      });
    } catch (error) {
      if (error instanceof OfferingScheduleCapacityError)
        throw new DraftCourseAssignmentError(error.message, 409);
      throw error;
    }
    const updated = await StudentSchedule.updateOne(
      { _id: schedule._id, revision: input.expectedRevision },
      {
        $set: { assignments, revision: input.expectedRevision + 1 },
        $unset: { validation: 1 },
      },
      { session, runValidators: true },
    );
    if (updated.matchedCount !== 1)
      throw new DraftCourseAssignmentError("This draft changed. Refresh it and try again.", 409);
  });
  return deps.readSchedule(
    {
      id: actor.id,
      role: actor.role === "coordinator" ? "coordinator" : "advisor",
      name: "",
      email: "",
    },
    student.id,
  );
}

/** Replace one chosen course's complete slot-group selection in an open draft. */
export function changeAdvisingDraftCourseSlots(
  actor: { id: string; role: string },
  studentUserId: string,
  courseCode: string,
  input: AssignDraftCourseSlotsBody,
  deps = { getStudent: getScheduleStudent, readSchedule: calendarService.getWeeklySchedule },
) {
  return assignAdvisingDraftCourseSlots(actor, studentUserId, courseCode, input, deps, true);
}

/** Remove every meeting in one assigned component group from an open draft. */
export async function removeAdvisingDraftCourseSlot(
  actor: { id: string; role: string },
  studentUserId: string,
  courseCode: string,
  component: "lecture" | "tutorial" | "lab",
  input: z.infer<typeof removeDraftCourseSlotBodySchema>,
  deps = { getStudent: getScheduleStudent, readSchedule: calendarService.getWeeklySchedule },
) {
  if (actor.role !== "advisor" && actor.role !== "coordinator")
    throw new DraftCourseAssignmentError("Advisor or Coordinator access required.", 403);
  const student = await deps.getStudent(studentUserId);
  if (!student) throw new DraftCourseAssignmentError("Advising student not found.", 404);
  if (student.studentType !== "advising-student")
    throw new DraftCourseAssignmentError("Only an advising student's draft can be changed.", 400);
  if (!canViewScheduleStudent(actor.role, actor.id, student.id, student.studentType))
    throw new DraftCourseAssignmentError(
      "This student's schedule is outside your permitted scope.",
      403,
    );
  if (!student.currentAcademicTermId)
    throw new DraftCourseAssignmentError("No current academic term is assigned.", 404);
  const academicTermId = student.currentAcademicTermId;
  const target = normalizeCourseCode(courseCode);
  await withOfferingMutation(academicTermId, async (session) => {
    const schedule = await StudentSchedule.findOne({
      studentUserId: student.id,
      academicTermId,
    }).session(session);
    const workflow = await ScheduleWorkflow.findOne({ studentUserId: student.id, academicTermId })
      .session(session)
      .lean();
    if (!schedule) throw new DraftCourseAssignmentError("No draft schedule exists.", 404);
    if (
      schedule.kind !== "advising" ||
      scheduleStage(
        schedule.kind,
        schedule._id.toString(),
        schedule.revision,
        workflow?.actions ?? [],
      ) !== "draft"
    )
      throw new DraftCourseAssignmentError(
        "Only an open draft advising schedule can be changed.",
        409,
      );
    if (schedule.revision !== input.expectedRevision)
      throw new DraftCourseAssignmentError("This draft changed. Refresh it and try again.", 409);
    const assignment = schedule.assignments.find(
      (item) => normalizeCourseCode(item.courseCode) === target,
    );
    if (!assignment)
      throw new DraftCourseAssignmentError("Choose a course on the draft schedule first.", 409);
    const offerings = await getTermOfferings(academicTermId, [assignment.courseCode], session);
    const offering = offerings.find((item) => item.courseCode === assignment.courseCode);
    if (!offering?.published)
      throw new DraftCourseAssignmentError("No published offering exists in this term.", 409);
    if (offering.revision !== input.offeringRevision)
      throw new DraftCourseAssignmentError(
        "The offering changed. Refresh its slots and try again.",
        409,
      );
    const removed = new Set(
      offering.slots.filter((slot) => slot.component === component).map((slot) => slot.id),
    );
    const removedIds = assignment.slotIds.filter((id) => removed.has(id));
    if (!removedIds.length)
      throw new DraftCourseAssignmentError(
        `No ${component} group is assigned for this course.`,
        409,
      );
    const assignments = schedule.assignments.map((item) =>
      item === assignment
        ? {
            courseCode: item.courseCode,
            offeringRevision: item.offeringRevision,
            slotIds: item.slotIds.filter((id) => !removed.has(id)),
          }
        : {
            courseCode: item.courseCode,
            offeringRevision: item.offeringRevision,
            slotIds: [...item.slotIds],
          },
    );
    try {
      await moveScheduleGroupSeats({
        academicTermId,
        from: schedule.assignments,
        to: assignments,
        session,
      });
    } catch (error) {
      if (error instanceof OfferingScheduleCapacityError)
        throw new DraftCourseAssignmentError(error.message, 409);
      throw error;
    }
    const updated = await StudentSchedule.updateOne(
      { _id: schedule._id, revision: input.expectedRevision },
      { $set: { assignments, revision: input.expectedRevision + 1 }, $unset: { validation: 1 } },
      { session, runValidators: true },
    );
    if (updated.matchedCount !== 1)
      throw new DraftCourseAssignmentError("This draft changed. Refresh it and try again.", 409);
  });
  return deps.readSchedule(
    {
      id: actor.id,
      role: actor.role === "coordinator" ? "coordinator" : "advisor",
      name: "",
      email: "",
    },
    student.id,
  );
}
