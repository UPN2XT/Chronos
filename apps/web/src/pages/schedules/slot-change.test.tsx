// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WeeklySchedule } from "../../shared/api/schedules";
import { SlotChangeRequestDialog } from "./components/SlotChangeRequestDialog";
import { canRequestSlotChange, findCurrentSlotReference } from "./slot-change";
import type { ScheduleSlot } from "./queries";

afterEach(cleanup);

const session = {
  id: "CSEN 501:lecture-slot-1",
  courseCode: "CSEN 501",
  courseName: "Database Systems",
  component: "lecture" as const,
  groupNumber: "L1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: "Dr. Ali",
};

function reviewReadySchedule(deadline = "2026-10-20T22:00:00.000Z"): WeeklySchedule {
  return {
    student: {
      id: "student-1",
      fullName: "Advising Student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    availability: "available",
    schedule: {
      id: "schedule-1",
      revision: 1,
      kind: "advising",
      stage: "review-ready",
      workflow: { status: "ready-for-student-review", blockingStep: null, updatedAt: deadline },
      groupNumber: null,
      term: {
        id: "term-1",
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
        advisingDeadline: deadline,
      },
      sessions: [session],
      daysOff: [],
      blockingIssues: [],
      updatedAt: deadline,
    },
  };
}

describe("Slot-change request availability", () => {
  it("enables requests only for an advising student with a review-ready schedule before the deadline", () => {
    const weekly = reviewReadySchedule();
    const beforeDeadline = Date.parse("2026-10-20T21:59:59.999Z");
    const afterDeadline = Date.parse("2026-10-20T22:00:00.001Z");

    expect(canRequestSlotChange("advising-student", weekly, beforeDeadline)).toBe(true);
    expect(canRequestSlotChange("normal-student", weekly, beforeDeadline)).toBe(false);
    expect(
      canRequestSlotChange(
        "advising-student",
        { ...weekly, schedule: { ...weekly.schedule!, stage: "processed" } },
        beforeDeadline,
      ),
    ).toBe(false);
    expect(canRequestSlotChange("advising-student", weekly, afterDeadline)).toBe(false);
  });

  it("matches the displayed course component to its exact current slot reference", () => {
    const displayedSlot: ScheduleSlot = {
      type: "lecture",
      groupNumber: "L1",
      sessionNumber: 1,
      day: "Sunday",
      startTime: "08:30",
      endTime: "10:00",
      room: "C1.101",
      instructor: "Dr. Ali",
    };

    expect(findCurrentSlotReference([session], "CSEN 501", displayedSlot)).toEqual(session);
    expect(findCurrentSlotReference([session], "CSEN 501", { ...displayedSlot, type: "lab" })).toBe(
      undefined,
    );
  });

  it("shows the slot being requested and accepts an optional preference note", () => {
    const onSubmit = vi.fn();
    render(
      <SlotChangeRequestDialog
        courseTitle="Database Systems"
        slot={session}
        pending={false}
        error={null}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText("CSEN 501 · Database Systems")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Preference note/), {
      target: { value: "Tuesday would work better." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));

    expect(onSubmit).toHaveBeenCalledWith("Tuesday would work better.");
  });
});
