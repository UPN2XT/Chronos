import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SwapRequest } from "./model.js";
import { withdrawOpenSwapRequestsForStudents } from "./service.js";

afterEach(() => vi.restoreAllMocks());

describe("Cleanup of stale open requests", () => {
  it("withdraws only Open requests for both participants using the completion transaction session", async () => {
    const viewerProfileId = new Types.ObjectId("507f1f77bcf86cd799439001");
    const requesterProfileId = new Types.ObjectId("507f1f77bcf86cd799439002");
    const session = { id: "completion-session" };
    const updateMany = vi
      .spyOn(SwapRequest, "updateMany")
      .mockResolvedValue({ matchedCount: 2 } as never);

    await withdrawOpenSwapRequestsForStudents(
      [viewerProfileId, requesterProfileId],
      session as never,
    );

    expect(updateMany).toHaveBeenCalledOnce();
    expect(updateMany).toHaveBeenCalledWith(
      { requester: { $in: [viewerProfileId, requesterProfileId] }, status: "Open" },
      { $set: { status: "Withdrawn" } },
      { runValidators: true, session },
    );
  });

  it("does not issue a database update for an empty participant list", async () => {
    const updateMany = vi.spyOn(SwapRequest, "updateMany");

    await withdrawOpenSwapRequestsForStudents([], {} as never);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it("propagates a cleanup write failure so the enclosing swap transaction can abort", async () => {
    const failure = new Error("cleanup write failed");
    vi.spyOn(SwapRequest, "updateMany").mockRejectedValue(failure as never);

    await expect(
      withdrawOpenSwapRequestsForStudents(
        [new Types.ObjectId("507f1f77bcf86cd799439003")],
        {} as never,
      ),
    ).rejects.toBe(failure);
  });
});
