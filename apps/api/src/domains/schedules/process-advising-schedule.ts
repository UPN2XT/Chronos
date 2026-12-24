import type { ClientSession } from "mongoose";
import { getScheduleStudent, type CurrentAccount } from "../accounts/service.js";
import { withOfferingMutation } from "../offerings/service.js";
import { ExtraHoursRequest } from "../finance/model.js";
import { SlotChangeRequest } from "../requests/model.js";
import { notifyScheduleProcessed } from "./student-notifications.js";
import { calendarService } from "./calendar-service.js";
import { recordScheduleActivity } from "./activity-recording.js";
import { canViewScheduleStudent } from "./visibility.js";
import type { WeeklySchedule } from "./calendar-contract.js";

export class ScheduleProcessingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message);
    this.name = "ScheduleProcessingError";
  }
}

const defaultDependencies = {
  getStudent: getScheduleStudent,
  readSchedule: calendarService.getWeeklySchedule,
  withMutation: withOfferingMutation,
  hasPendingSlotChange: async (
    scheduleId: string,
    academicTermId: string,
    session: ClientSession,
  ) =>
    Boolean(
      await SlotChangeRequest.exists({
        scheduleId,
        academicTermId,
        status: "Pending",
      }).session(session),
    ),
  findUnresolvedExtraHours: async (
    studentUserId: string,
    academicTermId: string,
    session: ClientSession,
  ) =>
    ExtraHoursRequest.find({
      studentUserId,
      academicTermId,
      status: { $in: ["pending", "awaiting-payment-choice"] },
    })
      .select("status")
      .session(session)
      .lean(),
  recordActivity: recordScheduleActivity,
  notifyProcessed: notifyScheduleProcessed,
  now: () => new Date(),
};

export async function processAdvisingSchedule(
  actor: Pick<CurrentAccount, "id" | "name" | "email" | "role">,
  studentUserId: string,
  expectedRevision: number,
  deps: Partial<typeof defaultDependencies> = {},
): Promise<WeeklySchedule> {
  const resolved = { ...defaultDependencies, ...deps };
  if (actor.role !== "advisor" && actor.role !== "coordinator") {
    throw new ScheduleProcessingError("Advisor or Coordinator access required.", 403);
  }
  const actorRole = actor.role;

  const student = await resolved.getStudent(studentUserId);
  if (!student) throw new ScheduleProcessingError("Advising student not found.", 404);
  if (student.studentType !== "advising-student") {
    throw new ScheduleProcessingError("Only an advising student's schedule can be processed.", 400);
  }
  if (!canViewScheduleStudent(actorRole, actor.id, student.id, student.studentType)) {
    throw new ScheduleProcessingError(
      "This student's schedule is outside your permitted scope.",
      403,
    );
  }
  if (!student.currentAcademicTermId) {
    throw new ScheduleProcessingError("No current academic term is assigned to this student.", 404);
  }

  const academicTermId = student.currentAcademicTermId;
  await resolved.withMutation(academicTermId, async (session) => {
    const weekly = await resolved.readSchedule(
      { id: actor.id, role: actorRole, name: actor.name, email: actor.email },
      student.id,
    );
    const schedule = weekly.schedule;

    if (weekly.availability !== "available" || !schedule) {
      throw new ScheduleProcessingError("No advising schedule exists.", 404);
    }
    if (schedule.term.id !== academicTermId) {
      throw new ScheduleProcessingError(
        "The student's current academic term changed. Refresh the schedule and try again.",
        409,
      );
    }
    if (schedule.kind !== "advising" || schedule.stage !== "review-ready") {
      throw new ScheduleProcessingError(
        "Only a Ready for Student Review advising schedule can be processed.",
        409,
      );
    }
    if (schedule.revision !== expectedRevision) {
      throw new ScheduleProcessingError("This schedule changed. Refresh it and try again.", 409);
    }
    if (schedule.blockingIssues.length > 0) {
      throw new ScheduleProcessingError(
        `Resolve all blocking validation issues before processing this schedule: ${schedule.blockingIssues.join(" ")}`,
        409,
      );
    }
    if (await resolved.hasPendingSlotChange(schedule.id, academicTermId, session)) {
      throw new ScheduleProcessingError(
        "Resolve all Pending slot-change requests before processing this schedule.",
        409,
      );
    }
    const unresolvedExtraHours = await resolved.findUnresolvedExtraHours(
      student.id,
      academicTermId,
      session,
    );
    if (unresolvedExtraHours.length > 0) {
      const approvalPending = unresolvedExtraHours.some((request) => request.status === "pending");
      const paymentChoicePending = unresolvedExtraHours.some(
        (request) => request.status === "awaiting-payment-choice",
      );
      const blockers = [
        ...(approvalPending ? ["extra-hours approval"] : []),
        ...(paymentChoicePending ? ["extra-hours payment choice"] : []),
      ];
      throw new ScheduleProcessingError(
        `Complete the unresolved ${blockers.join(" and ")} before processing this schedule.`,
        409,
      );
    }

    const occurredAt = resolved.now();
    await resolved.recordActivity(
      {
        studentUserId: student.id,
        academicTermId,
        action: "processed",
        occurredAt,
        actorUserId: actor.id,
        actorRole,
        actorName: actor.name,
        actorEmail: actor.email,
        sourceId: schedule.id,
        revision: schedule.revision,
      },
      session,
    );
    await resolved.notifyProcessed(
      {
        id: schedule.id,
        studentUserId: student.id,
        kind: schedule.kind,
        revision: schedule.revision,
      },
      occurredAt,
      session,
    );
  });

  return resolved.readSchedule(
    { id: actor.id, role: actorRole, name: actor.name, email: actor.email },
    student.id,
  );
}
