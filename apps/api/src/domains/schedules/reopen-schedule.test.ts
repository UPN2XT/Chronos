import { describe, expect, it, vi } from "vitest";
import type { WeeklySchedule } from "./calendar-contract.js";
import { reopenAdvisingSchedule } from "./reopen-advising-schedule.js";

const actor = {
  id: "advisor-1",
  name: "Fictional Advisor",
  email: "advisor@chronos.example",
  role: "advisor" as const,
};
const student = {
  id: "507f1f77bcf86cd799439011",
  fullName: "Fictional Student",
  studentId: "64-82001",
  studentType: "advising-student" as const,
  major: "CS",
  currentSemester: 5,
  currentAcademicTermId: "term-1",
};

function weekly(stage: "processed" | "draft"): WeeklySchedule {
  return {
    student: {
      id: student.id,
      fullName: student.fullName,
      studentId: student.studentId,
      studentType: student.studentType,
    },
    availability: "available",
    schedule: {
      id: "schedule-1",
      revision: 3,
      kind: "advising",
      stage,
      workflow: {
        status: stage === "processed" ? "processed" : "reopened",
        blockingStep: null,
        updatedAt: new Date("2026-11-16T00:00:00.000Z").toISOString(),
      },
      groupNumber: null,
      term: {
        id: "term-1",
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
      },
      sessions: [],
      daysOff: [],
      blockingIssues: [],
      updatedAt: new Date("2026-11-16T00:00:00.000Z").toISOString(),
    },
  };
}

describe("Reopen processed advising schedule", () => {
  it.each(["advisor", "coordinator"] as const)(
    "reopens for %s with a required reason",
    async (role) => {
      const readSchedule = vi
        .fn()
        .mockResolvedValueOnce(weekly("processed"))
        .mockResolvedValueOnce(weekly("draft"));
      const recordActivity = vi.fn();
      const notifyReopened = vi.fn();
      const now = new Date("2026-11-16T12:00:00.000Z");
      const result = await reopenAdvisingSchedule(
        { ...actor, id: `${role}-1`, role },
        student.id,
        3,
        "  Correct a course placement  ",
        {
          getStudent: vi.fn().mockResolvedValue(student),
          readSchedule,
          withMutation: vi.fn(async (_term, mutate) => mutate({} as never)),
          recordActivity,
          notifyReopened,
          now: () => now,
        },
      );

      expect(result.schedule?.stage).toBe("draft");
      expect(recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "reopened",
          reason: "Correct a course placement",
          sourceId: "schedule-1",
          revision: 3,
          actorRole: role,
        }),
        expect.anything(),
      );
      expect(notifyReopened).toHaveBeenCalledWith(
        expect.objectContaining({ id: "schedule-1", revision: 3 }),
        "Correct a course placement",
        now,
        expect.anything(),
      );
    },
  );

  it.each(["", "   ", "x".repeat(501)])("rejects an invalid reason (%s)", async (reason) => {
    const withMutation = vi.fn();
    await expect(
      reopenAdvisingSchedule(actor, student.id, 3, reason, { withMutation }),
    ).rejects.toMatchObject({ status: 400 });
    expect(withMutation).not.toHaveBeenCalled();
  });

  it("rejects stale or non-processed schedules without recording activity", async () => {
    const recordActivity = vi.fn();
    const withMutation = vi.fn(async (_term, mutate) => mutate({} as never));
    await expect(
      reopenAdvisingSchedule(actor, student.id, 2, "Correct a course placement", {
        getStudent: vi.fn().mockResolvedValue(student),
        readSchedule: vi.fn().mockResolvedValue(weekly("processed")),
        withMutation,
        recordActivity,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      reopenAdvisingSchedule(actor, student.id, 3, "Correct a course placement", {
        getStudent: vi.fn().mockResolvedValue(student),
        readSchedule: vi.fn().mockResolvedValue(weekly("draft")),
        withMutation,
        recordActivity,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(recordActivity).not.toHaveBeenCalled();
  });
});
