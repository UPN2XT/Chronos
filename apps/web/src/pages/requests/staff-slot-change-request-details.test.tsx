// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { StaffSlotChangeRequestsPage } from "./StaffSlotChangeRequestsPage";

const accountMock = vi.hoisted(() => ({ role: "coordinator" }));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: accountMock.role }, isPending: false, isError: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  accountMock.role = "coordinator";
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <StaffSlotChangeRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Staff slot-change request details", () => {
  it("opens a selected request with populated details and the future-actions placeholder", async () => {
    const requestId = "507f1f77bcf86cd799439099";
    const currentSlot = {
      id: "CSEN 501:lec-1",
      courseCode: "CSEN 501",
      courseName: "Database Systems",
      component: "lecture",
      groupNumber: "1",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:00",
      room: "C1.101",
      instructor: "Dr. Example",
    };
    const list = [
      {
        id: requestId,
        student: { fullName: "Student Example", studentId: "64-12345" },
        course: { code: "CSEN 501", name: "Database Systems" },
        componentType: "lecture",
        currentSlot,
        replacementSlot: null,
        preferenceNote: "A morning group is preferred.",
        responseNote: null,
        submittedAt: "2026-10-10T12:00:00.000Z",
        status: "Pending",
      },
    ];
    const details = {
      ...list[0],
      academicTermId: "2026-winter",
      scheduleRevision: 4,
      course: {
        id: "507f1f77bcf86cd799439031",
        code: "CSEN 501",
        name: "Database Systems",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["MET"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: ["CSEN 301"],
        requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
      },
      currentSlot: {
        ...currentSlot,
        capacity: { maximumCapacity: 30, assignedStudentCount: 24, remainingCapacity: 6 },
      },
    };
    const get = vi.spyOn(apiClient, "GET").mockImplementation((path) => {
      if (path === "/api/requests/slot-change-requests/{id}/comparison") {
        const meeting = { ...currentSlot, slotId: "lec-1", capacity: details.currentSlot.capacity };
        return Promise.resolve({
          data: {
            requestId,
            academicTermId: "2026-winter",
            scheduleRevision: 4,
            observedAt: "2026-11-02T10:00:00Z",
            course: list[0]!.course,
            componentType: "lecture",
            requestedSlotSnapshot: currentSlot,
            current: {
              groupNumber: "1",
              slotIds: ["lec-1"],
              meetings: [meeting],
              remainingSeats: 6,
              hasCapacity: true,
            },
            alternatives: [],
          },
          response: new Response(),
        } as never);
      }
      if (path === "/api/requests/slot-change-requests/{id}") {
        return Promise.resolve({ data: details, response: new Response() } as never);
      }
      if (path === "/api/requests/slot-change-requests") {
        return Promise.resolve({ data: list, response: new Response() } as never);
      }
      return Promise.resolve({ data: [], response: new Response() } as never);
    });

    renderPage();
    const trigger = await screen.findByRole("button", {
      name: "Open request from Student Example, CSEN 501, Pending",
    });
    trigger.focus();
    fireEvent.click(trigger);

    expect(await screen.findByRole("heading", { name: "Request details" })).toBeTruthy();
    const detailsDialog = within(screen.getByRole("dialog"));
    expect(await detailsDialog.findByText("64-12345")).toBeTruthy();
    expect(detailsDialog.getByText("CSEN 501 · Database Systems")).toBeTruthy();
    expect(detailsDialog.getByText("Sunday, 08:30–10:00")).toBeTruthy();
    expect(detailsDialog.getByText("Group 1 · C1.101")).toBeTruthy();
    expect(detailsDialog.getByText("24 assigned · 30 capacity · 6 remaining")).toBeTruthy();
    expect(detailsDialog.getByText("A morning group is preferred.")).toBeTruthy();
    expect(detailsDialog.getByText("Pending")).toBeTruthy();
    expect(
      detailsDialog.getByText("Approve and reject actions will be available here."),
    ).toBeTruthy();
    expect(
      await detailsDialog.findByRole("heading", { name: "Compare replacement groups" }),
    ).toBeTruthy();
    expect(
      await detailsDialog.findByText(
        "No complete alternative groups are available for this component.",
      ),
    ).toBeTruthy();
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests/{id}", {
        params: { path: { id: requestId } },
      }),
    );
    // Sheet panels focus their title first so screen readers announce the record.
    expect(document.activeElement).toBe(
      detailsDialog.getByRole("heading", { name: "Request details" }),
    );
    const close = detailsDialog.getByRole("button", { name: "Close request details" });
    const refresh = detailsDialog.getByRole("button", { name: "Refresh comparison" });
    refresh.focus();
    fireEvent.keyDown(refresh, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(refresh);
    fireEvent.keyDown(refresh, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});
