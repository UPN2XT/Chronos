// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import type { StaffReservation, StaffReservationFilters } from "../../shared/api/staff-rooms";
import { StaffReservationsPage } from "./StaffReservationsPage";
import { RoomManagementPage } from "./RoomManagementPage";
import { fictionalRoom, fictionalReservation } from "./staff-room-fixtures";
import { cairoDate } from "./time";

const account = vi.hoisted(() => ({ role: "coordinator" }));
vi.mock("../accounts/session", () => ({ useAccount: () => ({ data: { role: account.role } }) }));
const clients: QueryClient[] = [];
let records: StaffReservation[], requests: StaffReservationFilters[], fail: boolean;
function record(
  i: number,
  startsAt = fictionalReservation.startsAt,
  endsAt = fictionalReservation.endsAt,
): StaffReservation {
  return {
    ...fictionalReservation,
    id: i.toString(16).padStart(24, "0"),
    startsAt,
    endsAt,
    purpose: `Fictional task ${i}`,
    organizer: {
      id: `organizer-${i}`,
      fullName: `Fictional organizer ${i}`,
      email: `fiction-${i}@student.chronos.example`,
    },
  };
}
function mount(path = "/room-management/reservations") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/room-management/reservations" element={<StaffReservationsPage />} />
          <Route path="/room-management" element={<RoomManagementPage />} />
          <Route path="/" element={<h1>Home destination</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  account.role = "coordinator";
  records = [record(1)];
  requests = [];
  fail = false;
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-08T06:00:00Z"));
  vi.spyOn(apiClient, "GET").mockImplementation(async (path, args) => {
    if (path === "/api/rooms/staff/reservations") {
      const q = (args as { params: { query: StaffReservationFilters } }).params.query;
      requests.push(q);
      if (fail) throw new Error("offline");
      const items = records.filter(
        (r) =>
          (!q.reservationId || r.id === q.reservationId) &&
          (!q.roomId || r.roomId === q.roomId) &&
          (!q.dateFrom || cairoDate(Date.parse(r.endsAt) - 1) >= q.dateFrom) &&
          (!q.dateTo || cairoDate(Date.parse(r.startsAt)) <= q.dateTo) &&
          (q.status === "all" ||
            (q.status === "cancelled" ? r.status === "cancelled" : r.status === "confirmed")),
      );
      return {
        data: {
          items: items.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 100)),
          total: items.length,
          offset: q.offset ?? 0,
          limit: q.limit ?? 100,
        },
        response: new Response(),
      } as never;
    }
    return {
      data: { items: [fictionalRoom], total: 1, limit: 50, offset: 0 },
      response: new Response(),
    } as never;
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
});
async function dayNine() {
  fireEvent.click(await screen.findByRole("button", { name: /^Wednesday, 9 December 2026/ }));
}

it.each(["administrator", "coordinator"])(
  "loads complete monthly counts and a paginated daily agenda for %s",
  async (role) => {
    account.role = role;
    records = Array.from({ length: 101 }, (_, i) => record(i + 1));
    mount();
    await screen.findByRole("button", { name: "Wednesday, 9 December 2026, 101 reservations" });
    expect(requests.map((q) => q.offset)).toEqual([0, 100]);
    expect(requests[0]).toMatchObject({
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      limit: 100,
      status: "upcoming",
    });
    expect(screen.queryByText("Fictional organizer 1")).toBeNull();
    await dayNine();
    await screen.findByText(/Fictional organizer 1 ·/);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Fictional task 11");
    expect(screen.queryByText("Fictional task 1")).toBeNull();
    const navigation = within(screen.getByRole("navigation", { name: "Room management" }));
    expect(
      navigation.getByRole("link", { name: "Reservations" }).getAttribute("aria-current"),
    ).toBe("page");
  },
);
it("applies room/status/date filters to month counts, clamps selection and resets paging", async () => {
  records = [
    record(1),
    { ...record(2), status: "cancelled", cancellationReason: "Fictional closure" },
  ];
  mount();
  await dayNine();
  fireEvent.change(screen.getByLabelText("Room", { selector: "select" }), {
    target: { value: fictionalRoom.id },
  });
  fireEvent.change(screen.getByLabelText("Reservation status"), { target: { value: "cancelled" } });
  fireEvent.change(screen.getByLabelText("From date (Cairo)"), { target: { value: "2026-12-09" } });
  fireEvent.change(screen.getByLabelText("Through date"), {
    target: { value: "2026-12-10" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply reservation filters" }));
  await screen.findByText("Fictional task 2");
  expect(screen.queryByText("Fictional task 1")).toBeNull();
  expect(requests.at(-1)).toMatchObject({
    roomId: fictionalRoom.id,
    status: "cancelled",
    dateFrom: "2026-12-09",
    dateTo: "2026-12-10",
    offset: 0,
  });
  expect(
    (
      screen.getByRole("button", {
        name: "Tuesday, 8 December 2026, 0 reservations",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect((screen.getByRole("button", { name: "Next month" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
it("changes month requests and shows honest empty/error/retry states", async () => {
  fail = true;
  mount();
  await screen.findByText("Could not load room reservations. Please try again.");
  expect(screen.queryByRole("button", { name: /0 reservations/ })).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("button", { name: "Wednesday, 9 December 2026, 1 reservation" });
  fireEvent.click(screen.getByRole("button", { name: "Next month" }));
  await screen.findByText("No reservations on this day");
  expect(requests.at(-1)).toMatchObject({ dateFrom: "2027-01-01", dateTo: "2027-01-31" });
});
it("keeps direct conflict targets visible outside the current month and returns to the calendar", async () => {
  records = [record(1, "2027-02-02T08:00:00Z", "2027-02-02T09:00:00Z")];
  mount(` /room-management/reservations?reservation=${records[0]!.id}`.trim());
  await screen.findByText("Fictional task 1");
  expect(requests).toEqual([
    { reservationId: records[0]!.id, status: "all", limit: 10, offset: 0 },
  ]);
  expect(screen.queryByRole("group", { name: "Choose a Cairo date" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to reservation calendar" }));
  await screen.findByRole("heading", { name: "December 2026" });
  await waitFor(() => expect(requests.at(-1)?.dateFrom).toBe("2026-12-01"));
});
it("refreshes counts and retains reason/history after target-specific staff cancellation", async () => {
  const post = vi.spyOn(apiClient, "POST").mockImplementation(async (_path, args) => {
    expect(args).toMatchObject({
      params: { path: { reservationId: records[0]!.id } },
      body: { reason: "Fictional maintenance" },
    });
    records[0] = {
      ...records[0]!,
      status: "cancelled",
      cancellationReason: "Fictional maintenance",
    };
    return { data: records[0], response: new Response() } as never;
  });
  mount();
  await dayNine();
  await screen.findByText("Fictional task 1");
  fireEvent.click(screen.getByRole("button", { name: /Cancel reservation for Study 101/ }));
  fireEvent.change(screen.getByLabelText("Reason (required)"), {
    target: { value: "Fictional maintenance" },
  });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Cancel reservation",
    }),
  );
  await screen.findByRole("button", { name: "Wednesday, 9 December 2026, 0 reservations" });
  expect(post).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("Reservation status"), { target: { value: "cancelled" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply reservation filters" }));
  await screen.findByText(/Fictional maintenance ·/);
});
it.each(["normal-student", "advising-student", "advisor"])(
  "does not fetch staff calendar/owner data for %s",
  async (role) => {
    account.role = role;
    mount();
    await screen.findByRole("heading", { name: "Home destination" });
    expect(apiClient.GET).not.toHaveBeenCalled();
  },
);
it("links to each room management view from the room directory", async () => {
  mount("/room-management");
  const nav = await screen.findByRole("navigation", { name: "Room management" });
  expect(
    within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual(["Rooms", "Reservations", "Hall requests", "Closures", "Booking limits"]);
});
