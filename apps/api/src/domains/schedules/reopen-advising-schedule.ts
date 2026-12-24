import type { ClientSession } from "mongoose";
import { getScheduleStudent, type CurrentAccount } from "../accounts/service.js";
import { withOfferingMutation } from "../offerings/service.js";
import { notifyScheduleReopened } from "./student-notifications.js";
import { calendarService } from "./calendar-service.js";
import { recordScheduleActivity } from "./activity-recording.js";
import { canViewScheduleStudent } from "./visibility.js";
import type { WeeklySchedule } from "./calendar-contract.js";

export class ScheduleReopeningError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message);
    this.name = "ScheduleReopeningError";
  }
}

const defaultDependencies = {
  getStudent: getScheduleStudent,
  readSchedule: calendarService.getWeeklySchedule,
  withMutation: withOfferingMutation,
  recordActivity: recordScheduleActivity,
  notifyReopened: notifyScheduleReopened,
  now: () => new Date(),
};

export async function reopenAdvisingSchedule(
  actor: Pick<CurrentAccount, "id" | "name" | "email" | "role">,
  studentUserId: string,
  expectedRevision: number,
  reason: string,
  deps: Partial<typeof defaultDependencies> = {},
): Promise<WeeklySchedule> {
  const resolved = { ...defaultDependencies, ...deps };
  if (actor.role !== "advisor" && actor.role !== "coordinator") {
    throw new ScheduleReopeningError("Advisor or Coordinator access required.", 403);
  }
  const normalizedReason = reason.trim();
  if (!normalizedReason || normalizedReason.length > 500) {
    throw new ScheduleReopeningError("Provide a reason of 1 to 500 characters.", 400);
  }

  const actorRole = actor.role;
  const student = await resolved.getStudent(studentUserId);
  if (!student) throw new ScheduleReopeningError("Advising student not found.", 404);
  if (student.studentType !== "advising-student") {
    throw new ScheduleReopeningError("Only an advising student's schedule can be reopened.", 400);
  }
  if (!canViewScheduleStudent(actorRole, actor.id, student.id, student.studentType)) {
    throw new ScheduleReopeningError(
      "This student's schedule is outside your permitted scope.",
      403,
    );
  }
  if (!student.currentAcademicTermId) {
    throw new ScheduleReopeningError("No current academic term is assigned to this student.", 404);
  }

  const academicTermId = student.currentAcademicTermId;
  await resolved.withMutation(academicTermId, async (session: ClientSession) => {
    const weekly = await resolved.readSchedule(
      { id: actor.id, role: actorRole, name: actor.name, email: actor.email },
      student.id,
    );
    const schedule = weekly.schedule;

    if (weekly.availability !== "available" || !schedule) {
      throw new ScheduleReopeningError("No processed advising schedule exists.", 404);
    }
    if (schedule.term.id !== academicTermId) {
      throw new ScheduleReopeningError(
        "The student's current academic term changed. Refresh the schedule and try again.",
        409,
      );
    }
    if (schedule.kind !== "advising" || schedule.stage !== "processed") {
      throw new ScheduleReopeningError("Only a processed advising schedule can be reopened.", 409);
    }
    if (schedule.revision !== expectedRevision) {
      throw new ScheduleReopeningError("This schedule changed. Refresh it and try again.", 409);
    }

    const occurredAt = resolved.now();
    await resolved.recordActivity(
      {
        studentUserId: student.id,
        academicTermId,
        action: "reopened",
        occurredAt,
        actorUserId: actor.id,
        actorRole,
        actorName: actor.name,
        actorEmail: actor.email,
        sourceId: schedule.id,
        revision: schedule.revision,
        reason: normalizedReason,
      },
      session,
    );
    await resolved.notifyReopened(
      {
        id: schedule.id,
        studentUserId: student.id,
        kind: schedule.kind,
        revision: schedule.revision,
      },
      normalizedReason,
      occurredAt,
      session,
    );
  });

  return resolved.readSchedule(
    { id: actor.id, role: actorRole, name: actor.name, email: actor.email },
    student.id,
  );
}
