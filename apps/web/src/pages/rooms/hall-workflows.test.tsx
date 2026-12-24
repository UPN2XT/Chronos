// @vitest-environment happy-dom
import { BookingDialog } from "./components/BookingDialog";
import { RoomApiError, type RoomBooking } from "../../shared/api/rooms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HallRequestsPage, StaffHallRequestsPage, RequestHallPage } from "./HallRequestsPage";
import { apiClient } from "../../shared/api/client";
import type { HallRequest } from "../../shared/api/halls";
const account = vi.hoisted(() => ({ role: "advisor" }));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: account.role }, isPending: false, isError: false }),
}));
vi.mock("../../shared/api/client", () => ({ apiClient: { GET: vi.fn(), POST: vi.fn() } }));
const request: HallRequest = {
  id: "a31000000000000000000001",
  roomId: "a31000000000000000000002",
  organizerId: "a31000000000000000000003",
  organizerName: "Fictional Advisor",
  organizerEmail: "fictional@chronos.example",
  roomCode: "Fictional H1",
  startsAt: "2090-01-02T08:00:00Z",
  endsAt: "2090-01-02T09:00:00Z",
  purpose: "Fictional workshop",
  attendance: 12,
  status: "pending",
  revision: 4,
  createdAt: "2026-12-09T08:00:00Z",
  decidedAt: null,
  decidedBy: null,
  reason: null,
  reservationId: null,
  timezone: "Africa/Cairo",
};
const clients: QueryClient[] = [];
let current: HallRequest;
function mount(staff = false, path = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        {staff ? <StaffHallRequestsPage /> : <HallRequestsPage />}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  account.role = "advisor";
  current = { ...request };
  vi.mocked(apiClient.GET).mockImplementation(async (_path, options) => {
    const status = (options as { params?: { query?: { status?: string } } })?.params?.query?.status;
    const items = status && status !== "all" && status !== current.status ? [] : [current];
    return {
      data: { items, total: items.length, limit: 10, offset: 0 },
      response: new Response(null, { status: 200 }),
    } as never;
  });
  vi.mocked(apiClient.POST).mockImplementation(async (path, options) => {
    const body = (options as { body?: { decision?: string; reason?: string } })?.body;
    current = {
      ...current,
      status: String(path).endsWith("/withdraw")
        ? "withdrawn"
        : body?.decision === "reject"
          ? "rejected"
          : "approved",
      revision: 5,
      reason: body?.reason ?? null,
    };
    return { data: current, response: new Response(null, { status: 200 }) } as never;
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
it("updates hall availability automatically while retaining explicit staff-approval submission", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2090-01-01T06:00:00Z"));
  vi.mocked(apiClient.GET).mockImplementation(
    async (path) =>
      ({
        data:
          path === "/api/rooms/booking-policy"
            ? {
                incrementMinutes: 30,
                maxDurationMinutes: 120,
                advanceDays: 14,
                maxUpcomingBookings: 3,
              }
            : path === "/api/rooms/facilities"
              ? { options: ["Projector"] }
              : {
                  items: [
                    {
                      id: request.roomId,
                      code: request.roomCode,
                      building: "Fictional campus",
                      capacity: 20,
                      facilities: ["Projector"],
                      intervals: [{ startsAt: request.startsAt, endsAt: request.endsAt }],
                    },
                  ],
                  total: 1,
                  limit: 10,
                  offset: 0,
                },
        response: new Response(),
      }) as never,
  );
  vi.mocked(apiClient.POST).mockResolvedValue({
    data: request,
    response: new Response(null, { status: 201 }),
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestHallPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: request.roomCode });
  expect(screen.queryByRole("button", { name: "Find available halls" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Date (Cairo)"), { target: { value: "2090-01-02" } });
  fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "60" } });
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  const people = screen.getByLabelText("Number of people");
  people.focus();
  fireEvent.change(people, { target: { value: "12" } });
  fireEvent.click(screen.getByRole("button", { name: "Required facilities (optional)" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Projector" }));
  await waitFor(() =>
    expect(apiClient.GET).toHaveBeenCalledWith(
      "/api/rooms/hall-requests/availability",
      expect.objectContaining({
        params: {
          query: expect.objectContaining({
            date: "2090-01-02",
            durationMinutes: 60,
            attendance: 12,
            facilities: ["Projector"],
            offset: 0,
          }),
        },
      }),
    ),
  );
  expect(apiClient.POST).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await screen.findByLabelText(`Start time for ${request.roomCode}`);
  fireEvent.change(screen.getByLabelText(`Start time for ${request.roomCode}`), {
    target: { value: new Date(request.startsAt).toISOString() },
  });
  fireEvent.click(screen.getByRole("button", { name: `Request ${request.roomCode}` }));
  await screen.findByRole("dialog");
  expect(screen.getByText(/Staff approval is required/)).toBeTruthy();
  expect(apiClient.POST).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Fictional workshop" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit hall request" }));
  await screen.findByText(/request submitted for staff approval; the hall is not reserved/);
  expect(apiClient.POST).toHaveBeenCalledWith(
    "/api/rooms/hall-requests",
    expect.objectContaining({
      body: expect.objectContaining({ attendance: 12, purpose: "Fictional workshop" }),
    }),
  );
});
it("shows own history and withdraws with the current revision", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Withdraw Fictional H1" }));
  fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
  await screen.findByText("Fictional H1: Withdrawn.");
  expect(apiClient.POST).toHaveBeenCalledWith(
    "/api/rooms/hall-requests/{requestId}/withdraw",
    expect.objectContaining({ body: { revision: 4 } }),
  );
  expect(screen.queryByRole("button", { name: "Approve Fictional H1" })).toBeNull();
});
it("shows readable staff organizer details and requires a rejection reason", async () => {
  account.role = "coordinator";
  mount(true);
  await screen.findByText("Fictional Advisor");
  expect(screen.queryByText(request.organizerId)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reject Fictional H1" }));
  const submit = screen.getByRole("button", { name: "Reject request" });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Reason for rejection"), {
    target: { value: "Fictional timetable conflict" },
  });
  fireEvent.click(submit);
  await screen.findByText("Fictional H1: Rejected.");
  expect(apiClient.POST).toHaveBeenCalledWith(
    "/api/rooms/hall-requests/{requestId}/decision",
    expect.objectContaining({
      body: { revision: 4, decision: "reject", reason: "Fictional timetable conflict" },
    }),
  );
});
it("approves only after confirmation and recovers from a stale decision", async () => {
  account.role = "administrator";
  mount(true);
  fireEvent.click(await screen.findByRole("button", { name: "Approve Fictional H1" }));
  expect(apiClient.POST).not.toHaveBeenCalled();
  vi.mocked(apiClient.POST).mockResolvedValueOnce({
    error: { message: "Request changed or expired." },
    response: new Response(null, { status: 409 }),
  } as never);
  fireEvent.click(screen.getByRole("button", { name: "Approve request" }));
  await screen.findByText("Request changed or expired.");
  expect(
    (screen.getByRole("button", { name: "Approve request" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reload request" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("does not expose hall workflows to students", () => {
  account.role = "normal-student";
  mount();
  expect(apiClient.GET).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: "My hall requests" })).toBeNull();
});
it("uses the notification target query without exposing another organizer's history", async () => {
  mount(false, `/?request=${request.id}`);
  await screen.findByText("Fictional workshop");
  expect(apiClient.GET).toHaveBeenCalledWith(
    "/api/rooms/hall-requests",
    expect.objectContaining({
      params: { query: expect.objectContaining({ requestId: request.id, status: "all" }) },
    }),
  );
});

it("submits a hall request with a stable retry key instead of confirming an instant booking", async () => {
  const client = new QueryClient();
  clients.push(client);
  const requestHall = vi
    .fn(async (_body: RoomBooking) => {})
    .mockRejectedValueOnce(new RoomApiError(503, "Fictional uncertain result"));
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BookingDialog
          selection={{
            room: {
              id: request.roomId,
              code: request.roomCode,
              building: "Fictional campus",
              capacity: 20,
              facilities: [],
              intervals: [{ startsAt: request.startsAt, endsAt: request.endsAt }],
            },
            startsAt: request.startsAt,
            endsAt: request.endsAt,
            attendance: 12,
          }}
          purpose="Fictional workshop"
          setPurpose={() => {}}
          onClose={() => {}}
          onDone={vi.fn()}
          onStale={vi.fn()}
          requestHall={requestHall}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Submit hall request" }));
  await screen.findByText("Fictional uncertain result");
  fireEvent.click(screen.getByRole("button", { name: "Retry hall request" }));
  await waitFor(() => expect(requestHall).toHaveBeenCalledTimes(2));
  expect(requestHall.mock.calls[0]![0].requestKey).toBe(requestHall.mock.calls[1]![0].requestKey);
  expect(apiClient.POST).not.toHaveBeenCalled();
});

it("does not reuse staff queue data while an advisor's own history is loading", async () => {
  account.role = "coordinator";
  current = { ...current, purpose: "Staff-only fictional request" };
  const ui = mount(true);
  await screen.findByText("Staff-only fictional request");
  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
  await waitFor(() =>
    expect(apiClient.GET).toHaveBeenCalledWith(
      "/api/rooms/hall-requests",
      expect.objectContaining({ params: { query: expect.objectContaining({ status: "all" }) } }),
    ),
  );
  const client = clients[clients.length - 1]!;
  await waitFor(() => expect(client.isFetching()).toBe(0));
  account.role = "advisor";
  vi.mocked(apiClient.GET).mockImplementation(() => new Promise(() => {}));
  ui.rerender(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HallRequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "My hall requests" });
  expect(screen.queryByText("Staff-only fictional request")).toBeNull();
});
