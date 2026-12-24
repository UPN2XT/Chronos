// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { StaffSlotChangeRequestsPage } from "./StaffSlotChangeRequestsPage";
import type { SlotChangeReviewDetails } from "./queries";

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: "coordinator" }, isPending: false, isError: false }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fixture(status: SlotChangeReviewDetails["status"] = "Pending") {
  const currentSlot = {
    id: "CSEN 501:lecture-1",
    courseCode: "CSEN 501",
    courseName: "Database Systems",
    component: "lecture" as const,
    groupNumber: "1",
    sessionNumber: 1,
    day: 1,
    startTime: "08:30",
    endTime: "10:00",
    room: "C1.101",
    instructor: "Dr. Fiction",
  };
  const replacementSlot = {
    ...currentSlot,
    id: "CSEN 501:lecture-2",
    groupNumber: "2",
    day: 3,
    room: "C2.201",
  };
  let detail: SlotChangeReviewDetails = {
    id: "507f1f77bcf86cd799439099",
    student: { fullName: "Fictional Student", studentId: "64-12345" },
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "lecture",
    currentSlot,
    replacementSlot: status === "Approved" ? replacementSlot : null,
    preferenceNote: "Prefer Wednesday.",
    responseNote: status === "Pending" ? null : "Recorded response.",
    submittedAt: "2026-11-12T12:00:00.000Z",
    status,
    academicTermId: "2026-winter",
    scheduleRevision: 1,
    reviewedAt: null,
    approvalUnavailableReason: null,
    alternatives:
      status === "Pending"
        ? [{ slotId: "lecture-2", slot: replacementSlot, remainingCapacity: 1, blockingIssues: [] }]
        : [],
  };
  vi.spyOn(apiClient, "GET").mockImplementation((path) =>
    Promise.resolve({
      data:
        path === "/api/requests/slot-change-requests/{id}"
          ? detail
          : path === "/api/requests/slot-change-requests"
            ? [detail]
            : [],
      response: new Response(),
    } as never),
  );
  const patch = vi.spyOn(apiClient, "PATCH").mockImplementation((_path, options) => {
    const body = (
      options as unknown as { body: { decision: "Approved" | "Rejected"; responseNote?: string } }
    ).body;
    detail = {
      ...detail,
      status: body.decision,
      responseNote: body.responseNote ?? null,
      replacementSlot: body.decision === "Approved" ? replacementSlot : null,
      alternatives: [],
    };
    return Promise.resolve({
      data: {
        id: detail.id,
        status: detail.status,
        responseNote: detail.responseNote,
        replacementSlot: detail.replacementSlot,
        reviewedAt: "2026-11-13T12:00:00.000Z",
        scheduleRevision: body.decision === "Approved" ? 2 : null,
      },
      response: new Response(),
    } as never);
  });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <StaffSlotChangeRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    patch,
    currentSlot,
    replacementSlot,
    get detail() {
      return detail;
    },
    setDetail(value: SlotChangeReviewDetails) {
      detail = value;
    },
  };
}
async function openDialog() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Review request from Fictional Student, CSEN 501" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText("Prefer Wednesday.");
  return dialog;
}

describe("Staff review interaction", () => {
  it("opens a filtered-list result, requires an exact slot and submits the response note", async () => {
    const f = fixture();
    const dialog = await openDialog();
    const approve = dialog.getByRole("button", {
      name: "Approve replacement",
    }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    fireEvent.click(dialog.getByRole("radio"));
    fireEvent.change(dialog.getByLabelText("Response note (optional)"), {
      target: { value: "Approved the later day." },
    });
    fireEvent.click(approve);
    await waitFor(() =>
      expect(f.patch).toHaveBeenCalledWith("/api/requests/slot-change-requests/{id}/review", {
        params: { path: { id: f.detail.id } },
        body: {
          decision: "Approved",
          replacementSlotId: "lecture-2",
          responseNote: "Approved the later day.",
        },
      }),
    );
    expect(
      await dialog.findByText("Request approved. The schedule remains Ready for Student Review."),
    ).toBeTruthy();
    expect(document.activeElement).toBe(dialog.getByRole("status"));
    expect(dialog.getByText("Approved replacement slot")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Reject request" })).toBeNull();
  });
  it("allows rejection with no replacement or response note", async () => {
    const f = fixture();
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "Reject request" }));
    await waitFor(() =>
      expect(f.patch).toHaveBeenCalledWith("/api/requests/slot-change-requests/{id}/review", {
        params: { path: { id: f.detail.id } },
        body: { decision: "Rejected", responseNote: "" },
      }),
    );
    expect(await dialog.findByText("Request rejected. The schedule has not changed.")).toBeTruthy();
  });
  it.each(["Approved", "Rejected", "Withdrawn"] as const)(
    "hides decision controls for a %s request",
    async (status) => {
      fixture(status);
      const dialog = await openDialog();
      expect(dialog.getByText(`Status: ${status}`)).toBeTruthy();
      expect(dialog.getByText("Recorded response.")).toBeTruthy();
      expect(dialog.queryByRole("button", { name: "Approve replacement" })).toBeNull();
      expect(dialog.queryByRole("button", { name: "Reject request" })).toBeNull();
    },
  );
  it("refreshes after a final-seat conflict, keeps the note and disables the unavailable choice", async () => {
    const f = fixture();
    f.patch.mockImplementation(() => {
      f.setDetail({
        ...f.detail,
        alternatives: [
          {
            ...f.detail.alternatives[0]!,
            remainingCapacity: 0,
            blockingIssues: ["The replacement slot has no remaining seats."],
          },
        ],
      });
      return Promise.resolve({
        error: { message: "The final seat was assigned during review." },
        response: new Response(null, { status: 409 }),
      } as never);
    });
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("radio"));
    fireEvent.change(dialog.getByLabelText("Response note (optional)"), {
      target: { value: "Keep this response." },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Approve replacement" }));
    expect(await dialog.findByText("The final seat was assigned during review.")).toBeTruthy();
    expect((dialog.getByRole("radio") as HTMLInputElement).disabled).toBe(true);
    expect(
      (dialog.getByRole("button", { name: "Approve replacement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((dialog.getByLabelText("Response note (optional)") as HTMLTextAreaElement).value).toBe(
      "Keep this response.",
    );
  });
});
