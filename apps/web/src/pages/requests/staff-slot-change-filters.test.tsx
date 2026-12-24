// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("Staff request filters", () => {
  it("offers search/status/advisor/course/date controls and sends search filters to the endpoint", async () => {
    const get = vi
      .spyOn(apiClient, "GET")
      .mockResolvedValue({ data: [], response: new Response() } as never);
    renderPage();

    expect(screen.getByLabelText("Search student ID, student name, or course code")).toBeTruthy();
    expect(screen.getByLabelText("Request status")).toBeTruthy();
    expect(screen.getByLabelText("Advisor")).toBeTruthy();
    expect(screen.getByLabelText("Course")).toBeTruthy();
    expect(screen.getByLabelText("Submitted from")).toBeTruthy();
    expect(screen.getByLabelText("Submitted through")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search student ID, student name, or course code"), {
      target: { value: "Omar" },
    });
    fireEvent.change(screen.getByLabelText("Request status"), { target: { value: "Pending" } });

    await waitFor(
      () =>
        expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests", {
          params: { query: { search: "Omar", status: "Pending" } },
        }),
      { timeout: 1500 },
    );
  });

  it("clears applied filters and keeps Advisor filtering hidden for Advisors", async () => {
    accountMock.role = "advisor";
    const get = vi
      .spyOn(apiClient, "GET")
      .mockResolvedValue({ data: [], response: new Response() } as never);
    renderPage();

    expect(screen.queryByLabelText("Advisor")).toBeNull();
    fireEvent.change(screen.getByLabelText("Request status"), { target: { value: "Approved" } });
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests", {
        params: { query: { status: "Approved" } },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests"));
  });
});
