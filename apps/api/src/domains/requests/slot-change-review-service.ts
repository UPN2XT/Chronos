import { Types, type ClientSession } from "mongoose";
import { getRequestReviewStudent, type CurrentAccount } from "../accounts/service.js";
import { withOfferingMutation } from "../offerings/service.js";
import {
  getSlotChangeScheduleContext,
  inspectSlotReplacement,
  replaceAdvisingScheduleSlot,
  ScheduleSlotChangeError,
  type SlotChangeReference,
} from "../schedules/slot-change-service.js";
import {
  reviewSlotChangeRequestSchema,
  slotChangeReviewDetailsSchema,
  slotChangeDecisionSchema,
  type ReviewSlotChangeRequestInput,
  type SlotChangeReviewDetails,
} from "./contract.js";
import { SlotChangeRequest } from "./model.js";
import { notifySlotChangeDecided } from "./student-notifications.js";

export class SlotChangeReviewError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

const defaultDependencies = {
  findRequest: async (id: Types.ObjectId, session: ClientSession | null = null) =>
    SlotChangeRequest.findById(id)
      .session(session)
      .populate<{ course: { code: string; name: string } | null }>({
        path: "course",
        select: "code name",
        options: { session },
      })
      .lean(),
  getStudent: getRequestReviewStudent,
  withMutation: withOfferingMutation,
  getContext: getSlotChangeScheduleContext,
  replaceSlot: replaceAdvisingScheduleSlot,
  decide: async (
    id: Types.ObjectId,
    decision: {
      status: "Approved" | "Rejected";
      responseNote: string | null;
      replacementSlot: SlotChangeReference["currentSlot"] | null;
      reviewedAt: Date;
      reviewedBy: string;
    },
    session: ClientSession,
  ) =>
    SlotChangeRequest.findOneAndUpdate(
      { _id: id, status: "Pending" },
      { $set: decision },
      { session, returnDocument: "after", runValidators: true },
    ).lean(),
  now: () => new Date(),
};

function assertStaff(caller: CurrentAccount, id: string) {
  if (caller.role !== "advisor" && caller.role !== "coordinator")
    throw new SlotChangeReviewError(
      403,
      "Only Advisors and Coordinators may review slot-change requests.",
    );
  if (!/^[a-f\d]{24}$/i.test(id))
    throw new SlotChangeReviewError(400, "Invalid slot-change request identifier.");
}
function reference(
  request: NonNullable<Awaited<ReturnType<typeof defaultDependencies.findRequest>>>,
): SlotChangeReference {
  return {
    academicTermId: request.academicTermId,
    scheduleId: request.scheduleId,
    scheduleRevision: request.scheduleRevision,
    courseCode: request.courseCode,
    componentType: request.componentType,
    currentSlot: request.currentSlot as SlotChangeReference["currentSlot"],
  };
}

export function createSlotChangeReviewService(overrides: Partial<typeof defaultDependencies> = {}) {
  const deps = { ...defaultDependencies, ...overrides };
  return {
    async getDetails(caller: CurrentAccount, id: string): Promise<SlotChangeReviewDetails> {
      assertStaff(caller, id);
      const request = await deps.findRequest(new Types.ObjectId(id));
      const student = request ? await deps.getStudent(request.requester, caller) : null;
      if (!request || !student)
        throw new SlotChangeReviewError(404, "Slot-change request not found.");
      const alternatives: SlotChangeReviewDetails["alternatives"] = [];
      let approvalUnavailableReason: string | null =
        request.status === "Pending" ? null : "This request has already been resolved.";
      if (request.status === "Pending") {
        try {
          if (student.currentAcademicTermId !== request.academicTermId)
            throw new ScheduleSlotChangeError(
              409,
              "The student is no longer in this academic term.",
            );
          const context = await deps.getContext(student.userId, reference(request));
          for (const slot of context.offering.slots) {
            if (
              slot.id === context.oldSlot.id ||
              slot.component !== context.oldSlot.component ||
              slot.sessionNumber !== context.oldSlot.sessionNumber
            )
              continue;
            const replacement = inspectSlotReplacement(context, slot.id);
            alternatives.push({
              slotId: slot.id,
              slot: replacement.slot,
              remainingCapacity: replacement.remainingCapacity,
              blockingIssues: replacement.issues,
            });
          }
        } catch (error) {
          if (!(error instanceof ScheduleSlotChangeError)) throw error;
          approvalUnavailableReason = error.message;
        }
      }
      return slotChangeReviewDetailsSchema.parse({
        id,
        student: { fullName: student.fullName, studentId: student.studentId },
        academicTermId: request.academicTermId,
        scheduleRevision: request.scheduleRevision,
        course: request.course ?? {
          code: request.courseCode,
          name: request.currentSlot.courseName,
        },
        componentType: request.componentType,
        currentSlot: request.currentSlot,
        replacementSlot: request.replacementSlot ?? null,
        preferenceNote: request.preferenceNote ?? "",
        responseNote: request.responseNote ?? null,
        status: request.status,
        submittedAt: request.createdAt.toISOString(),
        reviewedAt: request.reviewedAt?.toISOString() ?? null,
        approvalUnavailableReason,
        alternatives,
      });
    },

    async review(caller: CurrentAccount, id: string, input: ReviewSlotChangeRequestInput) {
      assertStaff(caller, id);
      const parsed = reviewSlotChangeRequestSchema.safeParse(input);
      if (!parsed.success)
        throw new SlotChangeReviewError(
          400,
          parsed.error.issues[0]?.message ?? "Invalid review decision.",
        );
      const body = parsed.data;
      const requestId = new Types.ObjectId(id);
      const initial = await deps.findRequest(requestId);
      if (!initial || !(await deps.getStudent(initial.requester, caller)))
        throw new SlotChangeReviewError(404, "Slot-change request not found.");
      try {
        return await deps.withMutation(initial.academicTermId, async (session) => {
          const request = await deps.findRequest(requestId, session);
          if (!request || request.academicTermId !== initial.academicTermId)
            throw new SlotChangeReviewError(404, "Slot-change request not found.");
          // Touch the profile in this transaction so reassignment cannot race the permission check.
          const student = await deps.getStudent(request.requester, caller, session);
          if (!student) throw new SlotChangeReviewError(404, "Slot-change request not found.");
          if (request.status !== "Pending")
            throw new SlotChangeReviewError(
              409,
              "Only pending slot-change requests may be reviewed.",
            );
          const reviewedAt = deps.now();
          let replacementSlot: SlotChangeReference["currentSlot"] | null = null;
          let scheduleRevision: number | null = null;
          if (body.decision === "Approved") {
            if (student.currentAcademicTermId !== request.academicTermId)
              throw new SlotChangeReviewError(
                409,
                "The student is no longer in this academic term.",
              );
            const change = await deps.replaceSlot(
              student.userId,
              reference(request),
              body.replacementSlotId,
              { id: caller.id, role: caller.role as "advisor" | "coordinator" },
              reviewedAt,
              session,
            );
            replacementSlot = change.replacementSlot;
            scheduleRevision = change.scheduleRevision;
          }
          const decided = await deps.decide(
            requestId,
            {
              status: body.decision,
              responseNote: body.responseNote || null,
              replacementSlot,
              reviewedAt,
              reviewedBy: caller.id,
            },
            session,
          );
          if (!decided)
            throw new SlotChangeReviewError(
              409,
              "The request changed during review. Refresh and try again.",
            );
          // Only the requesting advising student, in this review transaction.
          await notifySlotChangeDecided(
            {
              requestId: id,
              studentUserId: student.userId,
              status: body.decision,
              courseCode: request.courseCode,
              componentType: request.componentType,
              currentSlot: request.currentSlot as SlotChangeReference["currentSlot"],
              replacementSlot,
              responseNote: decided.responseNote ?? null,
              occurredAt: reviewedAt,
            },
            session,
          );
          return slotChangeDecisionSchema.parse({
            id,
            status: body.decision,
            responseNote: decided.responseNote,
            replacementSlot,
            reviewedAt: reviewedAt.toISOString(),
            scheduleRevision,
          });
        });
      } catch (error) {
        if (error instanceof ScheduleSlotChangeError)
          throw new SlotChangeReviewError(error.status, error.message);
        throw error;
      }
    },
  };
}
export const slotChangeReviewService = createSlotChangeReviewService();
