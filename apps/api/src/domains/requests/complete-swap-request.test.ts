import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudentProfile } from "../accounts/model.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "../schedules/model.js";
import { createRequestsService } from "./service.js";
import { SwapRequest } from "./model.js";
import type { CurrentAccount } from "../accounts/service.js";
import { notifications } from "../notifications/service.js";

const viewer: CurrentAccount = {
  id: "viewer-account",
  name: "Viewer Student",
  email: "viewer@student.chronos.example",
  role: "normal-student",
};
const termId = "507f1f77bcf86cd799439001";
const requestId = new Types.ObjectId("507f1f77bcf86cd799439002");
const viewerProfileId = new Types.ObjectId("507f1f77bcf86cd799439003");
const requesterProfileId = new Types.ObjectId("507f1f77bcf86cd799439004");
const viewerScheduleId = new Types.ObjectId("507f1f77bcf86cd799439005");
const requesterScheduleId = new Types.ObjectId("507f1f77bcf86cd799439006");
const viewerTemplateId = new Types.ObjectId("507f1f77bcf86cd799439007");
const requesterTemplateId = new Types.ObjectId("507f1f77bcf86cd799439008");
const now = new Date("2026-10-01T10:00:00.000Z");

function queryResult(value: unknown) {
  const query = {
    select: vi.fn(),
    session: vi.fn(),
    lean: vi.fn(async () => value),
  };
  query.select.mockReturnValue(query);
  query.session.mockReturnValue(query);
  return query;
}

function setup(
  termSwapDeadline: Date = new Date("2027-01-31T21:59:59.000Z"),
  claimSucceeds = true,
) {
  let transactionOpen = false;
  const session = {
    startTransaction: vi.fn(() => {
      transactionOpen = true;
    }),
    commitTransaction: vi.fn(async () => {
      transactionOpen = false;
    }),
    abortTransaction: vi.fn(async () => {
      transactionOpen = false;
    }),
    endSession: vi.fn(async () => undefined),
    inTransaction: vi.fn(() => transactionOpen),
  };
  const assignments = (slotId: string) => [
    { courseCode: "CSEN 501", offeringRevision: 1, slotIds: [slotId] },
  ];
  const viewerProfile = {
    _id: viewerProfileId,
    userId: viewer.id,
    currentAcademicTermId: termId,
    major: "CS",
    currentSemester: 5,
  };
  const requesterProfile = {
    _id: requesterProfileId,
    userId: "requester-account",
    currentAcademicTermId: termId,
    major: "CS",
    currentSemester: 5,
  };
  const viewerSchedule = {
    _id: viewerScheduleId,
    studentUserId: viewer.id,
    academicTermId: termId,
    kind: "standard",
    revision: 1,
    standardTemplateId: viewerTemplateId.toString(),
    groupNumber: "1",
    requiredCourseCodes: ["CSEN 501"],
    assignments: assignments("slot-g1"),
    validation: { revision: 1, checkedAt: now, checkedBy: "coordinator", blockingIssues: [] },
  };
  const requesterSchedule = {
    ...viewerSchedule,
    _id: requesterScheduleId,
    studentUserId: requesterProfile.userId,
    standardTemplateId: requesterTemplateId.toString(),
    groupNumber: "2",
    assignments: assignments("slot-g2"),
  };
  const workflow = (scheduleId: Types.ObjectId) => ({
    actions: [
      {
        action: "schedule-assigned",
        sourceId: scheduleId.toString(),
        revision: 1,
        actorRole: "coordinator",
      },
    ],
  });
  const template = (id: Types.ObjectId, groupNumber: string, slotId: string) => ({
    _id: id,
    academicTermId: termId,
    major: "CS",
    semester: 5,
    groupNumber,
    published: true,
    assignments: assignments(slotId),
  });
  const request = {
    _id: requestId,
    requester: requesterProfileId,
    academicTermId: termId,
    currentGroup: "2",
    currentGroupTemplateId: requesterTemplateId,
    currentSchedule: {
      scheduleId: requesterScheduleId.toString(),
      revision: 1,
      sessions: [{ courseCode: "CSEN 501" }],
    },
    desiredGroups: ["1"],
    desiredGroupTemplateIds: [viewerTemplateId],
    status: "Open",
  };

  vi.spyOn(SwapRequest, "findById")
    .mockReturnValueOnce(queryResult({ academicTermId: termId }) as never)
    .mockReturnValueOnce(queryResult(request) as never);
  const claimUpdate = vi
    .spyOn(SwapRequest, "findOneAndUpdate")
    .mockReturnValue(queryResult(claimSucceeds ? request : null) as never);
  const cleanupUpdate = vi
    .spyOn(SwapRequest, "updateMany")
    .mockResolvedValue({ acknowledged: true, matchedCount: 0, modifiedCount: 0 } as never);
  vi.spyOn(StudentProfile, "findOne").mockReturnValue(queryResult(viewerProfile) as never);
  vi.spyOn(StudentProfile, "findById").mockReturnValue(queryResult(requesterProfile) as never);
  vi.spyOn(StudentSchedule, "findOne")
    .mockReturnValueOnce(queryResult(viewerSchedule) as never)
    .mockReturnValueOnce(queryResult(requesterSchedule) as never);
  vi.spyOn(ScheduleWorkflow, "findOne")
    .mockReturnValueOnce(queryResult(workflow(viewerScheduleId)) as never)
    .mockReturnValueOnce(queryResult(workflow(requesterScheduleId)) as never);
  vi.spyOn(StandardScheduleTemplate, "findById")
    .mockReturnValueOnce(queryResult(template(viewerTemplateId, "1", "slot-g1")) as never)
    .mockReturnValueOnce(queryResult(template(requesterTemplateId, "2", "slot-g2")) as never);
  const scheduleUpdate = vi
    .spyOn(StudentSchedule, "updateOne")
    .mockResolvedValue({ matchedCount: 1 } as never);
  const workflowUpdate = vi
    .spyOn(ScheduleWorkflow, "updateOne")
    .mockResolvedValue({ matchedCount: 1 } as never);
  // Publishes inside the completion transaction; persistence is covered separately.
  const publish = vi.spyOn(notifications, "publish").mockResolvedValue(undefined);
  const prepareOfferingMutation = vi.fn(async () => undefined);
  const acquireOfferingMutation = vi.fn(async () => undefined);
  const syncStudyGroup = vi.fn(async () => undefined);
  const enqueueMarketplaceRematch = vi.fn(async () => undefined);
  const service = createRequestsService({
    startSession: vi.fn(async () => session as never),
    prepareOfferingMutation,
    acquireOfferingMutation,
    getTerm: vi.fn(async () => ({ swapDeadline: termSwapDeadline }) as never),
    now: () => now,
    invalidateMarketplaceMatchesForStudents: vi.fn(async () => ({
      academicTermIds: [],
      matchIds: [],
    })),
    syncStudyGroup,
    enqueueMarketplaceRematch,
  });
  return {
    session,
    service,
    scheduleUpdate,
    workflowUpdate,
    claimUpdate,
    cleanupUpdate,
    publish,
    prepareOfferingMutation,
    acquireOfferingMutation,
    syncStudyGroup,
    enqueueMarketplaceRematch,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("Complete an eligible whole-schedule swap", () => {
  it("exchanges both processed schedules atomically and leaves registered courses unchanged", async () => {
    const {
      session,
      service,
      scheduleUpdate,
      workflowUpdate,
      claimUpdate,
      cleanupUpdate,
      publish,
      prepareOfferingMutation,
      acquireOfferingMutation,
      syncStudyGroup,
      enqueueMarketplaceRematch,
    } = setup();

    await expect(service.completeSwapRequest(viewer, requestId.toString())).resolves.toEqual({
      id: requestId.toString(),
      status: "Completed",
      newGroupNumber: "2",
    });
    // Profile study groups follow the exchanged schedules inside the same transaction.
    expect(syncStudyGroup.mock.calls).toEqual([
      [viewerProfileId, "2", session],
      [requesterProfileId, "1", session],
    ]);
    // Marketplace rematching is enqueued only after the swap commits.
    expect(enqueueMarketplaceRematch).toHaveBeenCalledWith(termId);
    expect(enqueueMarketplaceRematch.mock.invocationCallOrder[0]).toBeGreaterThan(
      session.commitTransaction.mock.invocationCallOrder[0]!,
    );

    expect(session.startTransaction).toHaveBeenCalledOnce();
    expect(prepareOfferingMutation).toHaveBeenCalledWith(termId);
    expect(acquireOfferingMutation).toHaveBeenCalledWith(termId, session);
    expect(session.commitTransaction).toHaveBeenCalledOnce();
    expect(session.abortTransaction).not.toHaveBeenCalled();
    expect(scheduleUpdate).toHaveBeenCalledTimes(2);
    const viewerUpdate = scheduleUpdate.mock.calls[0]?.[1] as {
      $set: Record<string, unknown>;
    };
    const requesterUpdate = scheduleUpdate.mock.calls[1]?.[1] as {
      $set: Record<string, unknown>;
    };
    expect(viewerUpdate.$set).toMatchObject({
      groupNumber: "2",
      standardTemplateId: requesterTemplateId.toString(),
      revision: 2,
      assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-g2"] }],
    });
    expect(requesterUpdate.$set).toMatchObject({
      groupNumber: "1",
      standardTemplateId: viewerTemplateId.toString(),
      revision: 2,
      assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-g1"] }],
    });
    expect(
      scheduleUpdate.mock.calls.every(([, update]) => {
        const updateQuery = update as { $set: Record<string, unknown> };
        return !("requiredCourseCodes" in updateQuery.$set);
      }),
    ).toBe(true);
    expect(workflowUpdate).toHaveBeenCalledTimes(2);
    const firstWorkflowUpdate = workflowUpdate.mock.calls[0]?.[1] as {
      $push: { actions: Record<string, unknown> };
    };
    expect(firstWorkflowUpdate.$push.actions).toMatchObject({
      action: "swap-completed",
      revision: 2,
    });
    expect(claimUpdate).toHaveBeenCalledWith(
      { _id: requestId, academicTermId: termId, status: "Open" },
      { $set: { status: "Completed", completionSource: "manual" } },
      { returnDocument: "after", runValidators: true, session },
    );
    expect(cleanupUpdate).toHaveBeenCalledWith(
      { requester: { $in: [viewerProfileId, requesterProfileId] }, status: "Open" },
      { $set: { status: "Withdrawn" } },
      { runValidators: true, session },
    );
    // Both participants, one event ID, inside the completion transaction.
    expect(publish.mock.calls.map(([event, options]) => [event, options])).toEqual([
      [
        expect.objectContaining({
          eventId: `requests:swap:${requestId.toString()}:completed`,
          recipientUserId: "requester-account",
          type: "requests.swap-completed",
          actionUrl: "/requests",
        }),
        { session },
      ],
      [
        expect.objectContaining({
          eventId: `requests:swap:${requestId.toString()}:completed`,
          recipientUserId: viewer.id,
          type: "requests.swap-completed",
        }),
        { session },
      ],
    ]);
  });

  it("aborts without writing when the academic swap deadline has passed", async () => {
    const { session, service, scheduleUpdate } = setup(new Date("2026-09-30T21:59:59.000Z"));

    await expect(service.completeSwapRequest(viewer, requestId.toString())).rejects.toMatchObject({
      status: 403,
      message: "The whole-schedule swap deadline for this term has passed.",
    });
    expect(session.abortTransaction).toHaveBeenCalledOnce();
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(scheduleUpdate).not.toHaveBeenCalled();
  });

  it("aborts when the conditional Open-status claim loses a concurrency race", async () => {
    const { session, service, scheduleUpdate, publish, enqueueMarketplaceRematch } = setup(
      undefined,
      false,
    );

    await expect(service.completeSwapRequest(viewer, requestId.toString())).rejects.toMatchObject({
      status: 409,
      message: "This swap request was completed by another student.",
    });
    expect(session.abortTransaction).toHaveBeenCalledOnce();
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(scheduleUpdate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(enqueueMarketplaceRematch).not.toHaveBeenCalled();
  });

  it("aborts the whole swap when publishing its notification fails", async () => {
    const { session, service, publish } = setup();
    publish.mockRejectedValueOnce(new Error("notification store unavailable"));

    await expect(service.completeSwapRequest(viewer, requestId.toString())).rejects.toThrow(
      "notification store unavailable",
    );
    expect(session.abortTransaction).toHaveBeenCalledOnce();
    expect(session.commitTransaction).not.toHaveBeenCalled();
  });

  it("denies other roles before opening a transaction", async () => {
    const { session, service } = setup();

    await expect(
      service.completeSwapRequest({ ...viewer, role: "advisor" }, requestId.toString()),
    ).rejects.toMatchObject({ status: 403 });
    expect(session.startTransaction).not.toHaveBeenCalled();
  });
});
