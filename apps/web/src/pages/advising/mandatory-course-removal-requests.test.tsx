// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { MandatoryCourseRemovalRequestsPage } from "./MandatoryCourseRemovalRequestsPage";

const accountMock = vi.hoisted(() => ({ role: "coordinator" }));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: accountMock.role }, isPending: false, isError: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  accountMock.role = "coordinator";
});

const requestId = "507f1f77bcf86cd799439077";
const removalRequest = {
  id: requestId,
  studentUserId: "507f1f77bcf86cd799439011",
  student: { fullName: "Nour Hassan", studentId: "64-20011" },
  advisorUserId: "507f1f77bcf86cd799439022",
  advisorName: "Youssef Adel",
  advisorEmail: "youssef.adel@example.edu",
  courseCode: "CSEN 401",
  reason: "first-makeup",
  status: "pending",
  submittedAt: "2026-11-20T08:00:00.000Z",
  responseNote: null,
  decidedAt: null,
  decidedBy: null,
};

function mockRemovalApi() {
  return vi.spyOn(apiClient, "GET").mockImplementation((path) => {
    if (path === "/api/advising/mandatory-course-removal-requests/{requestId}") {
      return Promise.resolve({ data: removalRequest, response: new Response() } as never);
    }
    if (path === "/api/advising/mandatory-course-removal-requests") {
      return Promise.resolve({ data: [removalRequest], response: new Response() } as never);
    }
    if (path === "/api/accounts/advisors/options") {
      return Promise.resolve({ data: [], response: new Response() } as never);
    }
    return Promise.reject(new Error(`Unexpected request: ${path}`));
  });
}

function renderAt(entry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <MandatoryCourseRemovalRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Mandatory-course removal decision page", () => {
  it("lists pending requests and opens the request named in the notification link", async () => {
    const get = mockRemovalApi();

    renderAt(`/mandatory-course-removal-requests?request=${requestId}`);

    expect(await screen.findByRole("heading", { name: "Course-removal requests" })).toBeTruthy();
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("64-20011")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/api/advising/mandatory-course-removal-requests", {
      params: { query: { status: "pending" } },
    });
    expect(dialog.getByRole("button", { name: "Approve removal" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Reject request" })).toBeTruthy();
  });

  it("asks for a response note before recording an approval", async () => {
    mockRemovalApi();
    const patch = vi.spyOn(apiClient, "PATCH");

    renderAt(`/mandatory-course-removal-requests?request=${requestId}`);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("button", { name: "Approve removal" }));

    expect(await dialog.findByText("Enter a response note before you decide.")).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
  });

  it("records a rejection with the trimmed response note", async () => {
    mockRemovalApi();
    const patch = vi.spyOn(apiClient, "PATCH").mockResolvedValue({
      data: {
        id: requestId,
        studentUserId: removalRequest.studentUserId,
        courseCode: "CSEN 401",
        status: "rejected",
        responseNote: "Prerequisite already covered",
        decidedAt: "2026-11-21T09:00:00.000Z",
        decidedBy: "507f1f77bcf86cd799439033",
      },
      response: new Response(),
    } as never);

    renderAt(`/mandatory-course-removal-requests?request=${requestId}`);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(await dialog.findByLabelText("Response note"), {
      target: { value: "  Prerequisite already covered  " },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Reject request" }));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/api/advising/mandatory-course-removal-requests/{requestId}/decision",
        {
          params: { path: { requestId } },
          body: { decision: "rejected", responseNote: "Prerequisite already covered" },
        },
      ),
    );
    expect(await dialog.findByText("Request rejected. The course stays mandatory.")).toBeTruthy();
  });

  it("keeps the page away from non-coordinators", async () => {
    accountMock.role = "advisor";
    const get = mockRemovalApi();

    renderAt(`/mandatory-course-removal-requests?request=${requestId}`);

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Mandatory-course removal requests" }),
      ).toBeNull(),
    );
    expect(get).not.toHaveBeenCalledWith(
      "/api/advising/mandatory-course-removal-requests",
      expect.anything(),
    );
  });
});
