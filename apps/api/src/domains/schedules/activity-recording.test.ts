import { expect, it, vi } from "vitest";
import type { ClientSession } from "mongoose";
import { recordScheduleActivity } from "./activity-recording.js";
import { ScheduleWorkflow } from "./model.js";
it("requires a reopening reason and records the actor snapshot inside the supplied transaction", async () => {
  const update = vi.spyOn(ScheduleWorkflow, "findOneAndUpdate").mockResolvedValue(null);
  const session = {} as ClientSession;
  const input = {
    studentUserId: "student",
    academicTermId: "term",
    action: "reopened" as const,
    occurredAt: new Date("2026-10-28T00:00:00Z"),
    actorUserId: "actor",
    actorRole: "coordinator" as const,
    actorName: "Sara",
    actorEmail: "sara@chronos.example",
    sourceId: "schedule",
    revision: 2,
  };
  await expect(recordScheduleActivity(input, session)).rejects.toThrow("reason");
  expect(update).not.toHaveBeenCalled();
  await recordScheduleActivity({ ...input, reason: "  Correction  " }, session);
  expect(update).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      $addToSet: { actions: expect.objectContaining({ actorName: "Sara", reason: "Correction" }) },
    }),
    expect.objectContaining({ session }),
  );
  update.mockRestore();
});
