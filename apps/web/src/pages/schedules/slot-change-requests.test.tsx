// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MySlotChangeRequestView } from "../../shared/api/requests";
import { SlotChangeRequestsPanel } from "./components/SlotChangeRequestsPanel";

const mocks = vi.hoisted(() => ({ useMySlotChangeRequests: vi.fn() }));
vi.mock("../../shared/api/requests", () => ({
  useMySlotChangeRequests: mocks.useMySlotChangeRequests,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const currentSlot = {
  id: "CSEN 501:lecture-slot-1",
  courseCode: "CSEN 501",
  courseName: "Database Systems",
  component: "lecture" as const,
  groupNumber: "L1",
  sessionNumber: 1,
  day: 1,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1.101",
  instructor: "Dr. Ali",
};
const replacementSlot = {
  ...currentSlot,
  id: "CSEN 501:lecture-slot-2",
  groupNumber: "L2",
  startTime: "10:15",
  endTime: "11:45",
  room: "C1.102",
};

function request(
  status: MySlotChangeRequestView["status"],
  overrides: Partial<MySlotChangeRequestView> = {},
): MySlotChangeRequestView {
  return {
    id: `request-${status.toLowerCase()}`,
    academicTermId: "term-1",
    scheduleId: "schedule-1",
    scheduleRevision: 4,
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "lecture",
    currentSlot,
    replacementSlot: status === "Approved" ? replacementSlot : null,
    preferenceNote: "Tuesday would be preferable.",
    responseNote:
      status === "Approved"
        ? "Your request is approved."
        : status === "Rejected"
          ? "No seats are available in the requested group."
          : null,
    submittedAt: "2026-10-10T12:00:00.000Z",
    status,
    ...overrides,
  };
}

describe("Slot-change request history panel", () => {
  it("shows each status, current slot, preference and response with an approved replacement", () => {
    mocks.useMySlotChangeRequests.mockReturnValue({
      data: [request("Pending"), request("Approved"), request("Rejected"), request("Withdrawn")],
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(<SlotChangeRequestsPanel />);

    expect(screen.getAllByText("Pending")).toHaveLength(1);
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("Rejected")).toBeTruthy();
    expect(screen.getByText("Withdrawn")).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: /Database Systems \(CSEN 501\)/ })).toHaveLength(
      4,
    );
    expect(
      screen.getAllByText(
        (_, element) =>
          element?.tagName === "P" && element.textContent === "Group L1 · Monday, 08:30–10:00",
      ),
    ).toHaveLength(4);
    expect(screen.getAllByText("Your preference")).toHaveLength(4);
    expect(screen.getAllByText("Advisor or Coordinator response")).toHaveLength(2);
    expect(screen.getByText("Your request is approved.")).toBeTruthy();
    expect(screen.getByText("Approved replacement slot")).toBeTruthy();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" && element.textContent === "Group L2 · Monday, 10:15–11:45",
      ),
    ).toBeTruthy();
  });

  it("shows an empty state when the student has no requests", () => {
    mocks.useMySlotChangeRequests.mockReturnValue({
      data: [],
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(<SlotChangeRequestsPanel />);

    expect(screen.getByText("You have not submitted any slot-change requests.")).toBeTruthy();
  });

  it("allows retry after a load error", () => {
    const refetch = vi.fn();
    mocks.useMySlotChangeRequests.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error("Network unavailable."),
      refetch,
    });

    render(<SlotChangeRequestsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(screen.getByText("Network unavailable.")).toBeTruthy();
    expect(refetch).toHaveBeenCalledOnce();
  });
});
