// @vitest-environment happy-dom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MySlotChangeRequestView } from "../../shared/api/requests";
import { SlotChangeRequestsPanel } from "./components/SlotChangeRequestsPanel";

const mocks = vi.hoisted(() => ({
  useMySlotChangeRequests: vi.fn(),
  withdrawSlotChangeRequest: vi.fn(),
}));
vi.mock("../../shared/api/requests", () => ({
  useMySlotChangeRequests: mocks.useMySlotChangeRequests,
}));
vi.mock("../../shared/api/slot-change-requests", () => ({
  withdrawSlotChangeRequest: mocks.withdrawSlotChangeRequest,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const slot = {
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

function request(status: MySlotChangeRequestView["status"]): MySlotChangeRequestView {
  return {
    id: `request-${status.toLowerCase()}`,
    academicTermId: "term-1",
    scheduleId: "schedule-1",
    scheduleRevision: 4,
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "lecture",
    currentSlot: slot,
    replacementSlot: null,
    preferenceNote: "Tuesday would be preferable.",
    responseNote: null,
    submittedAt: "2026-10-10T12:00:00.000Z",
    status,
  };
}

describe("Slot-change request withdrawal UI", () => {
  it("shows Withdraw only for Pending and updates the status after success", async () => {
    let updateRequests: React.Dispatch<React.SetStateAction<MySlotChangeRequestView[]>> | undefined;
    const records = [
      request("Pending"),
      request("Approved"),
      request("Rejected"),
      request("Withdrawn"),
    ];
    mocks.useMySlotChangeRequests.mockImplementation(() => {
      const [data, setData] = useState(records);
      updateRequests = setData;
      return { data, isPending: false, isError: false, refetch: vi.fn() };
    });
    const withdraw = vi.fn(async (requestId: string) => {
      updateRequests?.((current) =>
        current.map((item) => (item.id === requestId ? { ...item, status: "Withdrawn" } : item)),
      );
      return { id: requestId, status: "Withdrawn" as const };
    });
    mocks.withdrawSlotChangeRequest.mockImplementation(withdraw);

    render(<SlotChangeRequestsPanel />);

    const withdrawButtons = screen.getAllByRole("button", { name: "Withdraw" });
    expect(withdrawButtons).toHaveLength(1);
    fireEvent.click(withdrawButtons[0]!);

    expect(withdraw).toHaveBeenCalledWith("request-pending");
    await waitFor(() => expect(screen.getAllByText("Withdrawn")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("shows a recoverable error when the request can no longer be withdrawn", async () => {
    const refetch = vi.fn();
    mocks.useMySlotChangeRequests.mockReturnValue({
      data: [request("Pending")],
      isPending: false,
      isError: false,
      refetch,
    });
    mocks.withdrawSlotChangeRequest.mockRejectedValue(
      new Error("Only pending slot-change requests may be withdrawn."),
    );

    render(<SlotChangeRequestsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Only pending slot-change requests may be withdrawn.",
      ),
    );
    expect(refetch).toHaveBeenCalledOnce();
  });
});
