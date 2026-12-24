import { getScheduleStudent } from "../accounts/service.js";
import { withOfferingMutation } from "../offerings/service.js";
import { calendarService } from "./calendar-service.js";
import { ScheduleWorkflow } from "./model.js";
import { notifyScheduleReadyForReview } from "./student-notifications.js";
import { canViewScheduleStudent } from "./visibility.js";
import type { WeeklySchedule } from "./calendar-contract.js";

export class ScheduleReviewReadyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message);
    this.name = "ScheduleReviewReadyError";
  }
}

export async function markAdvisingScheduleReady(
  actor: { id: string; name: string; email: string; role: string },
  studentUserId: string,
  expectedRevision: number,
  deps = {
    getStudent: getScheduleStudent,
    readSchedule: calendarService.getWeeklySchedule,
  },
): Promise<WeeklySchedule> {
  const actorRole = actor.role;
  if (actorRole !== "advisor" && actorRole !== "coordinator") {
    throw new ScheduleReviewReadyError("Advisor or Coordinator access required.", 403);
  }

  const student = await deps.getStudent(studentUserId);
  if (!student) throw new ScheduleReviewReadyError("Advising student not found.", 404);
  if (student.studentType !== "advising-student") {
    throw new ScheduleReviewReadyError(
      "Only an advising student's schedule can be released for review.",
      400,
    );
  }
  if (!canViewScheduleStudent(actorRole, actor.id, student.id, student.studentType)) {
    throw new ScheduleReviewReadyError(
      "This student's schedule is outside your permitted scope.",
      403,
    );
  }
  if (!student.currentAcademicTermId) {
    throw new ScheduleReviewReadyError(
      "No current academic term is assigned to this student.",
      404,
    );
  }

  const academicTermId = student.currentAcademicTermId;
  await withOfferingMutation(academicTermId, async (session) => {
    const weekly = await deps.readSchedule(
      {
        id: actor.id,
        role: actorRole,
        name: actor.name,
        email: actor.email,
      },
      student.id,
    );
    const schedule = weekly.schedule;

    if (weekly.availability !== "available" || !schedule) {
      throw new ScheduleReviewReadyError("No advising draft schedule exists.", 404);
    }
    if (schedule.term.id !== academicTermId) {
      throw new ScheduleReviewReadyError(
        "The student's current academic term changed. Refresh the schedule and try again.",
        409,
      );
    }
    if (schedule.kind !== "advising" || schedule.stage !== "draft") {
      throw new ScheduleReviewReadyError(
        "Only an advising schedule in draft stage can be marked Ready for Student Review.",
        409,
      );
    }
    if (schedule.revision !== expectedRevision) {
      throw new ScheduleReviewReadyError("This draft changed. Refresh it and try again.", 409);
    }
    if (schedule.blockingIssues.length) {
      throw new ScheduleReviewReadyError(
        `Resolve all blocking validation issues before releasing this schedule: ${schedule.blockingIssues.join(" ")}`,
        409,
      );
    }

    const occurredAt = new Date();
    await ScheduleWorkflow.findOneAndUpdate(
      { studentUserId: student.id, academicTermId },
      {
        $setOnInsert: { studentUserId: student.id, academicTermId },
        $push: {
          actions: {
            action: "ready-for-student-review",
            occurredAt,
            actorUserId: actor.id,
            actorRole,
            actorName: actor.name,
            actorEmail: actor.email,
            sourceId: schedule.id,
            revision: schedule.revision,
          },
        },
      },
      { upsert: true, runValidators: true, session },
    );
    await notifyScheduleReadyForReview(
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

  return deps.readSchedule(
    {
      id: actor.id,
      role: actorRole,
      name: actor.name,
      email: actor.email,
    },
    student.id,
  );
}
