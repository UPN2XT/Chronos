import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { CurrentAccount } from "../accounts/service.js";
import { createRequestsService } from "./service.js";

const requestId = "507f1f77bcf86cd799439011";
const profileId = new Types.ObjectId("507f1f77bcf86cd799439012");
const advisingStudent: CurrentAccount = {
  id: "advising-student-1",
  name: "Advising Student",
  email: "advising@student.chronos.example",
  role: "advising-student",
};

function setup({
  role = "advising-student",
  existingStatus = "Pending",
  updated = { _id: new Types.ObjectId(requestId), status: "Withdrawn" as const },
}: {
  role?: CurrentAccount["role"];
  existingStatus?: string | null;
  updated?: { _id: Types.ObjectId; status: "Withdrawn" } | null;
} = {}) {
  const caller = { ...advisingStudent, role };
  const getStudentProfile = vi.fn(async () => ({ _id: profileId }) as never);
  const findOwnedSlotChangeRequestStatus = vi.fn(async () =>
    existingStatus === null ? null : { status: existingStatus },
  );
  const withdrawPendingSlotChangeRequest = vi.fn(async () => updated);
  const service = createRequestsService({
    getStudentProfile,
    findOwnedSlotChangeRequestStatus: findOwnedSlotChangeRequestStatus as never,
    withdrawPendingSlotChangeRequest: withdrawPendingSlotChangeRequest as never,
  });
  return {
    caller,
    service,
    getStudentProfile,
    findOwnedSlotChangeRequestStatus,
    withdrawPendingSlotChangeRequest,
  };
}

describe("Withdraw own pending slot-change request", () => {
  it("withdraws an owned Pending request with an owner-and-status conditional write", async () => {
    const { caller, service, findOwnedSlotChangeRequestStatus, withdrawPendingSlotChangeRequest } =
      setup();

    await expect(service.withdrawSlotChangeRequest(caller, requestId)).resolves.toEqual({
      id: requestId,
      status: "Withdrawn",
    });
    expect(findOwnedSlotChangeRequestStatus).toHaveBeenCalledWith(
      new Types.ObjectId(requestId),
      profileId,
    );
    expect(withdrawPendingSlotChangeRequest).toHaveBeenCalledWith(
      new Types.ObjectId(requestId),
      profileId,
    );
  });

  it.each(["Approved", "Rejected", "Withdrawn"])(
    "rejects a request already in %s without writing",
    async (status) => {
      const { caller, service, withdrawPendingSlotChangeRequest } = setup({
        existingStatus: status,
      });

      await expect(service.withdrawSlotChangeRequest(caller, requestId)).rejects.toMatchObject({
        status: 409,
      });
      expect(withdrawPendingSlotChangeRequest).not.toHaveBeenCalled();
    },
  );

  it("returns not found for a missing or another student's request", async () => {
    const { caller, service, withdrawPendingSlotChangeRequest } = setup({ existingStatus: null });

    await expect(service.withdrawSlotChangeRequest(caller, requestId)).rejects.toMatchObject({
      status: 404,
    });
    expect(withdrawPendingSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects a concurrent review that changes Pending before the conditional write", async () => {
    const { caller, service } = setup({ updated: null });

    await expect(service.withdrawSlotChangeRequest(caller, requestId)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("enforces the Advising Student role and validates the request ID", async () => {
    const otherRole = setup({ role: "advisor" });
    await expect(
      otherRole.service.withdrawSlotChangeRequest(otherRole.caller, requestId),
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(otherRole.getStudentProfile).not.toHaveBeenCalled();

    const { caller, service, getStudentProfile } = setup();
    await expect(service.withdrawSlotChangeRequest(caller, "bad-id")).rejects.toMatchObject({
      status: 400,
    });
    expect(getStudentProfile).not.toHaveBeenCalled();
  });
});
