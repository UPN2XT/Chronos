import { describe, expect, it, vi } from "vitest";
import {
  DraftScheduleCreationError,
  createAdvisingDraftSchedule,
} from "./draft-schedule-creation.js";

const studentId = "507f1f77bcf86cd799439011";

describe("createAdvisingDraftSchedule domain unit tests", () => {
  it("rejects roles other than advisor and coordinator with 403", async () => {
    await expect(
      createAdvisingDraftSchedule({ id: "admin-1", role: "administrator" }, studentId, {
        getStudent: vi.fn(),
        readSchedule: vi.fn(),
      }),
    ).rejects.toThrow(
      new DraftScheduleCreationError("Advisor or Coordinator access required.", 403),
    );
  });

  it("rejects non-existent student with 404", async () => {
    await expect(
      createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentId, {
        getStudent: vi.fn(async () => null),
        readSchedule: vi.fn(),
      }),
    ).rejects.toThrow(new DraftScheduleCreationError("Advising student not found.", 404));
  });

  it("rejects normal student target with 400", async () => {
    await expect(
      createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentId, {
        getStudent: vi.fn(async () => ({
          id: studentId,
          fullName: "Normal Student",
          studentId: "64-20002",
          studentType: "normal-student" as const,
          currentAcademicTermId: "term-1",
          major: "CS",
          currentSemester: 5,
        })),
        readSchedule: vi.fn(),
      }),
    ).rejects.toThrow(
      new DraftScheduleCreationError(
        "Only an advising student can have a draft schedule created.",
        400,
      ),
    );
  });

  it("rejects student with no current academic term with 404", async () => {
    await expect(
      createAdvisingDraftSchedule({ id: "advisor-1", role: "advisor" }, studentId, {
        getStudent: vi.fn(async () => ({
          id: studentId,
          fullName: "Advising Student",
          studentId: "64-10001",
          studentType: "advising-student" as const,
          currentAcademicTermId: null,
          major: "CS",
          currentSemester: 5,
        })),
        readSchedule: vi.fn(),
      }),
    ).rejects.toThrow(
      new DraftScheduleCreationError("No current academic term is assigned to this student.", 404),
    );
  });
});
