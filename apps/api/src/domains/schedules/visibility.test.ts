import { describe, expect, it } from "vitest";
import { canViewScheduleStudent, scheduleStage } from "./visibility.js";
import { roles } from "../accounts/policy.js";

describe("Permissions", () => {
  it.each(roles)("restricts %s to their permitted student scope", (role) => {
    for (const studentType of ["normal-student", "advising-student"] as const) {
      expect(canViewScheduleStudent(role, "caller", "another", studentType)).toBe(
        role === "administrator" ||
          role === "coordinator" ||
          (role === "advisor" && studentType === "advising-student"),
      );
      if (role.endsWith("student"))
        expect(canViewScheduleStudent(role, "caller", "caller", studentType)).toBe(true);
    }
  });
  const ready = {
    action: "ready-for-student-review",
    sourceId: "schedule",
    revision: 1,
    actorRole: "advisor",
  };
  it("requires an explicit staff release for this schedule revision", () => {
    expect(scheduleStage("advising", "schedule", 1, [ready])).toBe("review-ready");
    expect(scheduleStage("advising", "schedule", 2, [ready])).toBe("draft");
    expect(scheduleStage("advising", "different", 1, [ready])).toBe("draft");
    expect(
      scheduleStage("advising", "schedule", 1, [{ ...ready, actorRole: "administrator" }]),
    ).toBe("draft");
    expect(scheduleStage("advising", "schedule", 1, [])).toBe("draft");
  });
  it("retains student access through approval/payment states, but revokes it on reopening", () => {
    expect(
      scheduleStage("advising", "schedule", 1, [
        ready,
        { ...ready, action: "awaiting-payment-choice" },
      ]),
    ).toBe("review-ready");
    expect(
      scheduleStage("advising", "schedule", 1, [ready, { ...ready, action: "processed" }]),
    ).toBe("processed");
    expect(
      scheduleStage("advising", "schedule", 1, [
        ready,
        { ...ready, action: "processed" },
        { ...ready, action: "reopened" },
      ]),
    ).toBe("draft");
  });
});
