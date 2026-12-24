import { describe, expect, it } from "vitest";
import { buildRosterQueryParams } from "./roster-filter";

describe("BuildRosterQueryParams", () => {
  it("returns empty query object for undefined or empty string", () => {
    expect(buildRosterQueryParams()).toEqual({});
    expect(buildRosterQueryParams(undefined)).toEqual({});
    expect(buildRosterQueryParams("")).toEqual({});
    expect(buildRosterQueryParams("   ")).toEqual({});
  });

  it("handles string search filter", () => {
    expect(buildRosterQueryParams("64-18492")).toEqual({ search: "64-18492" });
    expect(buildRosterQueryParams("  Mariam  ")).toEqual({ search: "Mariam" });
  });

  it("handles object search filter", () => {
    expect(buildRosterQueryParams({ search: "omar" })).toEqual({ search: "omar" });
    expect(buildRosterQueryParams({ search: "   " })).toEqual({});
  });

  it("handles studentType filter", () => {
    expect(buildRosterQueryParams({ studentType: "normal-student" })).toEqual({
      studentType: "normal-student",
    });
    expect(buildRosterQueryParams({ studentType: "advising-student" })).toEqual({
      studentType: "advising-student",
    });
    expect(buildRosterQueryParams({ studentType: "all" as any })).toEqual({});
  });

  it("handles assignedAdvisor filter", () => {
    expect(buildRosterQueryParams({ assignedAdvisor: "unassigned" })).toEqual({
      assignedAdvisor: "unassigned",
    });
    expect(buildRosterQueryParams({ assignedAdvisor: "adv-123" })).toEqual({
      assignedAdvisor: "adv-123",
    });
    expect(buildRosterQueryParams({ assignedAdvisor: "all" })).toEqual({});
  });

  it("handles major filter", () => {
    expect(buildRosterQueryParams({ major: "CS" })).toEqual({ major: "CS" });
    expect(buildRosterQueryParams({ major: "DMET" })).toEqual({ major: "DMET" });
    expect(buildRosterQueryParams({ major: "all" })).toEqual({});
  });

  it("handles currentSemester filter", () => {
    expect(buildRosterQueryParams({ currentSemester: 4 })).toEqual({ currentSemester: 4 });
    expect(buildRosterQueryParams({ currentSemester: 6 })).toEqual({ currentSemester: 6 });
    expect(buildRosterQueryParams({ currentSemester: "all" as any })).toEqual({});
  });

  it("handles academicStanding filter", () => {
    expect(buildRosterQueryParams({ academicStanding: "good-academic-standing" })).toEqual({
      academicStanding: "good-academic-standing",
    });
    expect(buildRosterQueryParams({ academicStanding: "probation" })).toEqual({
      academicStanding: "probation",
    });
    expect(buildRosterQueryParams({ academicStanding: "all" as any })).toEqual({});
  });

  it("handles workflowStatus filter", () => {
    expect(buildRosterQueryParams({ workflowStatus: "schedule-assigned" })).toEqual({
      workflowStatus: "schedule-assigned",
    });
    expect(buildRosterQueryParams({ workflowStatus: "ready-for-student-review" })).toEqual({
      workflowStatus: "ready-for-student-review",
    });
    expect(buildRosterQueryParams({ workflowStatus: "all" })).toEqual({});
  });

  it("handles blockingStep filter", () => {
    expect(buildRosterQueryParams({ blockingStep: "none" })).toEqual({
      blockingStep: "none",
    });
    expect(buildRosterQueryParams({ blockingStep: "blocked" })).toEqual({
      blockingStep: "blocked",
    });
    expect(buildRosterQueryParams({ blockingStep: "Advisor Review" })).toEqual({
      blockingStep: "Advisor Review",
    });
    expect(buildRosterQueryParams({ blockingStep: "all" })).toEqual({});
  });

  it("handles accountStatus filter", () => {
    expect(buildRosterQueryParams({ accountStatus: "active" })).toEqual({
      accountStatus: "active",
    });
    expect(buildRosterQueryParams({ accountStatus: "inactive" })).toEqual({
      accountStatus: "inactive",
    });
    expect(buildRosterQueryParams({ accountStatus: "all" as any })).toEqual({});
  });

  it("builds query with all 8 filters combined", () => {
    const result = buildRosterQueryParams({
      search: "64-20419",
      studentType: "advising-student",
      assignedAdvisor: "adv-ayman",
      major: "DMET",
      currentSemester: 6,
      academicStanding: "probation",
      workflowStatus: "ready-for-student-review",
      blockingStep: "none",
      accountStatus: "active",
    });

    expect(result).toEqual({
      search: "64-20419",
      studentType: "advising-student",
      assignedAdvisor: "adv-ayman",
      major: "DMET",
      currentSemester: 6,
      academicStanding: "probation",
      workflowStatus: "ready-for-student-review",
      blockingStep: "none",
      accountStatus: "active",
    });
  });

  it("ignores undefined properties cleanly", () => {
    const result = buildRosterQueryParams({
      search: undefined,
      studentType: "normal-student",
      major: undefined,
      accountStatus: "active",
    });
    expect(result).toEqual({
      studentType: "normal-student",
      accountStatus: "active",
    });
  });
});
