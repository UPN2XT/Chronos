// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { StaffSlotChangeRequestsPage } from "./StaffSlotChangeRequestsPage";

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: "advisor" }, isPending: false, isError: false }),
}));

const requestId = "507f1f77bcf86cd799439099";
const unknownRequestId = "507f1f77bcf86cd799439098";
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
const listItem = {
  id: requestId,
  student: { fullName: "Student Example", studentId: "64-12345" },
  course: { code: "CSEN 501", name: "Database Systems" },
  componentType: "lecture",
  currentSlot,
  replacementSlot: null,
  preferenceNote: null,
  responseNote: null,
  submittedAt: "2026-10-10T12:00:00.000Z",
  status: "Pending",
};
const detail = {
  ...listItem,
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
    prerequisites: [],
    requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
  },
  currentSlot: {
    ...currentSlot,
    capacity: { maximumCapacity: 30, assignedStudentCount: 24, remainingCapacity: 6 },
  },
};

function mockStaffApi(details: { data?: unknown; error?: { message: string }; status: number }) {
  return vi.spyOn(apiClient, "GET").mockImplementation((path) => {
    if (path === "/api/requests/slot-change-requests/{id}/comparison") {
      return Promise.resolve({
        data: {
          requestId,
          academicTermId: "2026-winter",
          scheduleRevision: 4,
          observedAt: "2026-11-02T10:00:00Z",
          course: listItem.course,
          componentType: "lecture",
          requestedSlotSnapshot: currentSlot,
          current: {
            groupNumber: "1",
            slotIds: ["lec-1"],
            meetings: [{ ...currentSlot, slotId: "lec-1", capacity: detail.currentSlot.capacity }],
            remainingSeats: 6,
            hasCapacity: true,
          },
          alternatives: [],
        },
        response: new Response(),
      } as never);
    }
    if (path === "/api/requests/slot-change-requests/{id}") {
      return Promise.resolve({
        ...details,
        response: new Response(null, { status: details.status }),
      } as never);
    }
    if (path === "/api/requests/slot-change-requests") {
      return Promise.resolve({ data: [listItem], response: new Response() } as never);
    }
    return Promise.resolve({ data: [], response: new Response() } as never);
  });
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(entry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <StaffSlotChangeRequestsPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Slot-change deep links", () => {
  it("opens the request named in the ?request= link and clears the link on close", async () => {
    const get = mockStaffApi({ data: detail, status: 200 });

    renderAt(`/slot-change-requests?request=${requestId}`);

    expect(await screen.findByRole("heading", { name: "Request details" })).toBeTruthy();
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("64-12345")).toBeTruthy();
    expect(dialog.getByText("CSEN 501 · Database Systems")).toBeTruthy();
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests/{id}", {
        params: { path: { id: requestId } },
      }),
    );

    fireEvent.click(dialog.getByRole("button", { name: "Close request details" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("location").textContent).toBe("/slot-change-requests");
  });

  it("shows the API message for an unknown or unavailable request without crashing", async () => {
    mockStaffApi({
      error: { message: "Slot-change request not found." },
      status: 404,
      data: undefined,
    });

    renderAt(`/slot-change-requests?request=${unknownRequestId}`);

    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Slot-change request not found.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Slot-change requests" })).toBeTruthy();
  });

  it("opens no details when the page is visited without a request link", async () => {
    mockStaffApi({ data: detail, status: 200 });

    renderAt("/slot-change-requests");

    expect(
      await screen.findByRole("button", { name: /Open request from Student Example/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
