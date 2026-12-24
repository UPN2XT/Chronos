// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { StaffSlotChangeRequestsPage } from "./StaffSlotChangeRequestsPage";

const accountMock = vi.hoisted(() => ({ role: "advisor" }));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: accountMock.role }, isPending: false, isError: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  accountMock.role = "advisor";
});

const slotChangeRequest = {
  id: "507f1f77bcf86cd799439099",
  student: { fullName: "Mariam Example", studentId: "64-12345" },
  course: { code: "CSEN 501", name: "Database Systems" },
  componentType: "lecture" as const,
  currentSlot: {
    id: "CSEN 501:lecture-1",
    courseCode: "CSEN 501",
    courseName: "Database Systems",
    component: "lecture" as const,
    groupNumber: "L1",
    sessionNumber: 1,
    day: 1,
    startTime: "08:30",
    endTime: "10:00",
    room: "C1.101",
    instructor: "Dr. Example",
  },
  replacementSlot: null,
  preferenceNote: "Tuesday preferred",
  responseNote: null,
  submittedAt: "2026-10-10T12:00:00.000Z",
  status: "Pending" as const,
};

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

describe("Staff slot-change request page", () => {
  it("shows populated student, course, slot, date and status details for an Advisor", async () => {
    vi.spyOn(apiClient, "GET").mockResolvedValue({
      data: [slotChangeRequest],
      response: new Response(),
    } as never);
    renderPage();

    expect(await screen.findByRole("heading", { name: "Mariam Example" })).toBeTruthy();
    expect(screen.getByText("Student ID: 64-12345")).toBeTruthy();
    expect(screen.getByText("CSEN 501 · Database Systems")).toBeTruthy();
    expect(screen.getByText("Monday, 08:30–10:00 · Group L1 · C1.101")).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(apiClient.GET).toHaveBeenCalledWith("/api/requests/slot-change-requests");
  });

  it("shows the Coordinator empty state when no requests exist", async () => {
    accountMock.role = "coordinator";
    vi.spyOn(apiClient, "GET").mockResolvedValue({ data: [], response: new Response() } as never);
    renderPage();

    expect(
      await screen.findByText("No advising-student slot-change requests have been submitted."),
    ).toBeTruthy();
  });
});
