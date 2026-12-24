import { describe, expect, it, vi } from "vitest";
import { DraftScheduleSaveError, saveAdvisingDraftSchedule } from "./draft-schedule-save.js";

const studentId = "507f1f77bcf86cd799439011";

describe("saveAdvisingDraftSchedule domain unit tests", () => {
  it("rejects roles other than advisor and coordinator with 403", async () => {
    await expect(
      saveAdvisingDraftSchedule(
        { id: "admin-1", role: "administrator" },
        studentId,
        {},
        {
          getStudent: vi.fn(),
          getCourses: vi.fn(),
          getOfferings: vi.fn(),
          readSchedule: vi.fn(),
        },
      ),
    ).rejects.toThrow(new DraftScheduleSaveError("Advisor or Coordinator access required.", 403));
  });

  it("rejects non-existent student with 404", async () => {
    await expect(
      saveAdvisingDraftSchedule(
        { id: "advisor-1", role: "advisor" },
        studentId,
        {},
        {
          getStudent: vi.fn(async () => null),
          getCourses: vi.fn(),
          getOfferings: vi.fn(),
          readSchedule: vi.fn(),
        },
      ),
    ).rejects.toThrow(new DraftScheduleSaveError("Advising student not found.", 404));
  });

  it("rejects normal student target with 400", async () => {
    await expect(
      saveAdvisingDraftSchedule(
        { id: "advisor-1", role: "advisor" },
        studentId,
        {},
        {
          getStudent: vi.fn(async () => ({
            id: studentId,
            fullName: "Normal Student",
            studentId: "64-20002",
            studentType: "normal-student" as const,
            currentAcademicTermId: "term-1",
            major: "CS",
            currentSemester: 5,
          })),
          getCourses: vi.fn(),
          getOfferings: vi.fn(),
          readSchedule: vi.fn(),
        },
      ),
    ).rejects.toThrow(
      new DraftScheduleSaveError("Only an advising student can have a draft schedule saved.", 400),
    );
  });

  it("rejects student with no current academic term with 404", async () => {
    await expect(
      saveAdvisingDraftSchedule(
        { id: "advisor-1", role: "advisor" },
        studentId,
        {},
        {
          getStudent: vi.fn(async () => ({
            id: studentId,
            fullName: "Advising Student",
            studentId: "64-10001",
            studentType: "advising-student" as const,
            currentAcademicTermId: null,
            major: "CS",
            currentSemester: 5,
          })),
          getCourses: vi.fn(),
          getOfferings: vi.fn(),
          readSchedule: vi.fn(),
        },
      ),
    ).rejects.toThrow(
      new DraftScheduleSaveError("No current academic term is assigned to this student.", 404),
    );
  });
});
