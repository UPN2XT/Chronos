import { describe, expect, it } from "vitest";
import {
  fixtureEligibilitySnapshot,
  KNOWN_DEMO_ELIGIBILITY_HOURS,
} from "./extra-hours-eligibility-migration.js";

describe("Eligibility migration fixtures", () => {
  it("defines authoritative fixture snapshots for known demo keys only", () => {
    expect(KNOWN_DEMO_ELIGIBILITY_HOURS["approved-deferred-choice"]).toBe(10);
    expect(KNOWN_DEMO_ELIGIBILITY_HOURS["history-paid"]).toBe(5);
    expect(KNOWN_DEMO_ELIGIBILITY_HOURS["coordinator-notice-pending-extra-hours"]).toBe(3);
    const snapshot = fixtureEligibilitySnapshot(10);
    expect(snapshot).toMatchObject({
      requestedHours: 10,
      resultingTotalHours: 30,
      eligible: true,
      academicStanding: "good-academic-standing",
    });
  });

  it("does not invent eligibility from mutable student-state fields", () => {
    const first = fixtureEligibilitySnapshot(3);
    const second = fixtureEligibilitySnapshot(3);
    expect(first).toEqual(second);
    expect(first).not.toHaveProperty("studentUserId");
    expect(first).not.toHaveProperty("gpa");
  });

  it("exposes a non-destructive migration API without delete results", async () => {
    const module = await import("./extra-hours-eligibility-migration.js");
    expect(typeof module.migrateLocalDemoExtraHoursEligibility).toBe("function");
    expect(typeof module.findRequestsMissingEligibilitySnapshot).toBe("function");
    const sample = await module.migrateLocalDemoExtraHoursEligibility.toString();
    expect(sample).not.toMatch(/deleteMany/);
    expect(sample).toMatch(/remainingMissing/);
  });
});
