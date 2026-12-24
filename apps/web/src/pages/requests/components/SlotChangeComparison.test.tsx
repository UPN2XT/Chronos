// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../shared/api/client";
import type { SlotChangeComparison as Comparison } from "../queries";
import { SlotChangeComparison } from "./SlotChangeComparison";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fixture(): Comparison {
  const meeting = {
    id: "CSEN 501:a",
    slotId: "a",
    courseCode: "CSEN 501",
    courseName: "Database Systems",
    component: "tutorial" as const,
    groupNumber: "1",
    sessionNumber: 1,
    day: 0,
    startTime: "10:00",
    endTime: "11:00",
    room: "C1",
    instructor: null,
    capacity: { maximumCapacity: 10, assignedStudentCount: 4, remainingCapacity: 6 },
  };
  const current = {
    groupNumber: "1",
    slotIds: ["a"],
    meetings: [meeting],
    remainingSeats: 6,
    hasCapacity: true,
  };
  const candidate = { ...meeting, id: "CSEN 501:b", slotId: "b", groupNumber: "2" };
  return {
    requestId: "first",
    academicTermId: "winter",
    scheduleRevision: 2,
    observedAt: "2026-11-02T10:00:00Z",
    course: { code: "CSEN 501", name: "Database Systems" },
    componentType: "tutorial",
    requestedSlotSnapshot: meeting,
    current,
    alternatives: [
      {
        ...current,
        groupNumber: "2",
        slotIds: ["b", "c"],
        meetings: [
          candidate,
          { ...candidate, id: "CSEN 501:c", slotId: "c", sessionNumber: 2, day: 1 },
        ],
        usable: true,
        hasClashes: false,
        clashes: [],
        unavailableReasons: [],
      },
      {
        ...current,
        groupNumber: "3",
        remainingSeats: 0,
        hasCapacity: false,
        usable: false,
        hasClashes: true,
        unavailableReasons: ["full", "timetable-clash"],
        clashes: [
          {
            candidateSlotId: "b",
            candidate,
            conflictingSession: { ...meeting, courseCode: "MATH 501", component: "lecture" },
          },
        ],
      },
    ],
  };
}
function setup(id = "first") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (requestId: string) => (
    <QueryClientProvider client={client}>
      <SlotChangeComparison requestId={requestId} />
    </QueryClientProvider>
  );
  const view = render(wrap(id));
  return { ...view, change: (requestId: string) => view.rerender(wrap(requestId)) };
}

describe("Comparison UI", () => {
  it("renders live current assignment, complete alternatives, seats and structured clashes without mutation controls", async () => {
    vi.spyOn(apiClient, "GET").mockResolvedValue({
      data: fixture(),
      response: new Response(),
    } as never);
    setup();
    expect(await screen.findByText("Current tutorial group 1")).toBeTruthy();
    const alternative = within(screen.getByRole("article", { name: "Tutorial group 2" }));
    expect(alternative.getByText("Available")).toBeTruthy();
    expect(alternative.getByText("Remaining group seats: 6")).toBeTruthy();
    expect(alternative.getByText(/Session 2 · Monday/)).toBeTruthy();
    expect(alternative.getByText("Timetable clashes: None")).toBeTruthy();
    const blocked = within(screen.getByRole("article", { name: "Tutorial group 3" }));
    expect(blocked.getByText("Unavailable — Full; Timetable clash")).toBeTruthy();
    expect(blocked.getByText(/overlaps MATH 501 lecture/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /approve|reassign|select group/i })).toBeNull();
  });
  it("renders no alternatives distinctly from failure", async () => {
    vi.spyOn(apiClient, "GET").mockResolvedValue({
      data: { ...fixture(), alternatives: [] },
      response: new Response(),
    } as never);
    setup();
    expect(
      await screen.findByText("No complete alternative groups are available for this component."),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows loading and then a stale-state error with retry", async () => {
    let resolve!: (value: never) => void;
    vi.spyOn(apiClient, "GET").mockImplementation(
      () =>
        new Promise<never>((done) => {
          resolve = done;
        }),
    );
    setup();
    expect(screen.getByText("Comparing slots…")).toBeTruthy();
    resolve({
      error: { message: "Schedule changed. Refresh the request." },
      response: new Response(null, { status: 409 }),
    } as never);
    expect(await screen.findByText("Schedule changed. Refresh the request.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Timetable clashes: None")).toBeNull();
  });
  it("does not retain another request's comparison while switching", async () => {
    const get = vi.spyOn(apiClient, "GET").mockImplementation((_path, options) => {
      const id = (options as { params: { path: { id: string } } }).params.path.id;
      return id === "first"
        ? Promise.resolve({ data: fixture(), response: new Response() } as never)
        : new Promise<never>(() => {});
    });
    const view = setup();
    await screen.findByText("Current tutorial group 1");
    view.change("second");
    expect(screen.queryByText("Current tutorial group 1")).toBeNull();
    expect(screen.getByText("Comparing slots…")).toBeTruthy();
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/api/requests/slot-change-requests/{id}/comparison", {
        params: { path: { id: "second" } },
      }),
    );
  });
  it("hides an earlier result if refresh fails and allows recovery", async () => {
    const get = vi
      .spyOn(apiClient, "GET")
      .mockResolvedValueOnce({ data: fixture(), response: new Response() } as never)
      .mockResolvedValueOnce({
        error: { message: "Offering is inconsistent." },
        response: new Response(null, { status: 409 }),
      } as never)
      .mockResolvedValue({ data: fixture(), response: new Response() } as never);
    setup();
    await screen.findByText("Current tutorial group 1");
    fireEvent.click(screen.getByRole("button", { name: "Refresh comparison" }));
    await screen.findByText("Offering is inconsistent.");
    expect(screen.queryByText("Current tutorial group 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Current tutorial group 1");
    expect(get).toHaveBeenCalledTimes(3);
  });
});
