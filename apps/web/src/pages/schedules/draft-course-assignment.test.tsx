// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssignDraftCourseSlots } from "./components/AssignDraftCourseSlots";
import type { ComponentProps } from "react";

const api = vi.hoisted(() => ({ POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("../../shared/api/client", () => ({ apiClient: api }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const offering: ComponentProps<typeof AssignDraftCourseSlots>["offering"] = {
  id: "offering",
  academicTermId: "term",
  academicTerm: null,
  course: {
    code: "CSEN 501",
    name: "Fictional course",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
  },
  revision: 3,
  published: true,
  instructors: [],
  eligibleGroups: [],
  slotCount: 5,
  maximumCapacity: 10,
  assignedStudentCount: 0,
  remainingCapacity: 10,
  slots: [
    ...["lecture", "tutorial", "tutorial", "lab", "lab"].map((component, i) => ({
      id: `slot-${i}`,
      component: component as "lecture" | "tutorial" | "lab",
      groupNumber: i === 4 ? "2" : "1",
      sessionNumber: i === 2 ? 2 : 1,
      day: i,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1",
      instructor: null,
      maximumCapacity: 10,
      assignedStudentCount: i === 4 ? 10 : 0,
      remainingCapacity: i === 4 ? 0 : 10,
    })),
    {
      id: "slot-5",
      component: "lecture",
      groupNumber: "2",
      sessionNumber: 1,
      day: 5,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1",
      instructor: null,
      maximumCapacity: 10,
      assignedStudentCount: 0,
      remainingCapacity: 10,
    },
  ],
};
function setup(assigned = false, assignedSlotIds: string[] = []) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssignDraftCourseSlots
        studentId="student"
        revision={7}
        offering={offering}
        assigned={assigned}
        assignedSlotIds={assignedSlotIds}
      />
    </QueryClientProvider>,
  );
  return client;
}
function choose() {
  for (const component of ["lecture", "tutorial", "lab"])
    fireEvent.change(screen.getByLabelText(`${component} group`), { target: { value: "1" } });
}
describe("Course assignment interaction", () => {
  it("assigns complete multi-meeting groups with both revisions and refreshes the schedule", async () => {
    const updated = { schedule: { revision: 8 } };
    api.POST.mockResolvedValue({ data: updated, response: { ok: true } });
    const client = setup();
    expect(
      (screen.getByRole("button", { name: "Assign course slots" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("option", { name: "Group 2 · Full" }) as HTMLOptionElement).disabled,
    ).toBe(true);
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Assign course slots" }));
    await waitFor(() =>
      expect(api.POST).toHaveBeenCalledWith(expect.stringContaining("/slots"), {
        params: { path: { studentId: "student", courseCode: "CSEN 501" } },
        body: {
          expectedRevision: 7,
          offeringRevision: 3,
          slotIds: ["slot-0", "slot-1", "slot-2", "slot-3"],
        },
      }),
    );
    await waitFor(() =>
      expect(client.getQueryData(["weekly-schedule", "student"])).toEqual(updated),
    );
  });
  it("keeps the form available with an actionable capacity failure", async () => {
    api.POST.mockResolvedValue({
      error: { message: "No seat is available." },
      response: { ok: false },
    });
    setup();
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Assign course slots" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("No seat is available."),
    );
    expect(
      (screen.getByRole("button", { name: "Assign course slots" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it("disables selectors and duplicate submission while assignment is pending", async () => {
    let finish!: (result: unknown) => void;
    api.POST.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    setup();
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Assign course slots" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Assigning slots…" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    expect((screen.getByRole("group") as HTMLFieldSetElement).disabled).toBe(true);
    finish({ data: {}, response: { ok: true } });
    await waitFor(() => expect(screen.queryByText("Assigning slots…")).toBeNull());
  });
});

describe("Course slot change and removal interaction", () => {
  it("preselects current groups and changes one component while keeping the other groups", async () => {
    api.PUT.mockResolvedValue({ data: { schedule: { revision: 8 } }, response: { ok: true } });
    const current = ["slot-0", "slot-1", "slot-2", "slot-3"];
    const client = setup(true, current);
    expect((screen.getByLabelText("lecture group") as HTMLSelectElement).value).toBe("1");
    expect((screen.getByLabelText("tutorial group") as HTMLSelectElement).value).toBe("1");
    fireEvent.change(screen.getByLabelText("lecture group"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Change course slots" }));
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(expect.stringContaining("/slots"), {
        params: { path: { studentId: "student", courseCode: "CSEN 501" } },
        body: {
          expectedRevision: 7,
          offeringRevision: 3,
          slotIds: ["slot-1", "slot-2", "slot-3", "slot-5"],
        },
      }),
    );
    await waitFor(() =>
      expect(client.getQueryData(["weekly-schedule", "student"])).toEqual({
        schedule: { revision: 8 },
      }),
    );
  });
  it("keeps the change form open after a capacity conflict for retry", async () => {
    api.PUT.mockResolvedValue({
      error: { message: "No seat is available." },
      response: { ok: false },
    });
    setup(true, ["slot-0", "slot-1", "slot-2", "slot-3"]);
    fireEvent.change(screen.getByLabelText("lecture group"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Change course slots" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("No seat is available."),
    );
    expect(
      (screen.getByRole("button", { name: "Change course slots" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it("removes the persisted tutorial group and refreshes the weekly schedule", async () => {
    api.DELETE.mockResolvedValue({ data: { schedule: { revision: 8 } }, response: { ok: true } });
    const current = ["slot-0", "slot-1", "slot-2", "slot-3"];
    const client = setup(true, current);
    fireEvent.click(screen.getByRole("button", { name: "Remove tutorial group" }));
    await waitFor(() =>
      expect(api.DELETE).toHaveBeenCalledWith(
        "/api/schedules/students/{studentId}/draft-courses/{courseCode}/slots/{component}",
        {
          params: { path: { studentId: "student", courseCode: "CSEN 501", component: "tutorial" } },
          body: { expectedRevision: 7, offeringRevision: 3 },
        },
      ),
    );
    await waitFor(() =>
      expect(client.getQueryData(["weekly-schedule", "student"])).toEqual({
        schedule: { revision: 8 },
      }),
    );
  });
  it("allows restoring a missing component after removal", () => {
    setup(true, ["slot-0", "slot-3"]);
    fireEvent.change(screen.getByLabelText("tutorial group"), { target: { value: "1" } });
    expect(
      (screen.getByRole("button", { name: "Change course slots" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it("keeps removal actions tied to persisted groups, not unsaved form selection", () => {
    setup(true, ["slot-0", "slot-3"]);
    fireEvent.change(screen.getByLabelText("tutorial group"), { target: { value: "1" } });
    expect(screen.queryByRole("button", { name: "Remove tutorial group" })).toBeNull();
  });
  it("keeps removal failure near the action and allows a retry", async () => {
    api.DELETE.mockResolvedValue({
      error: { message: "This draft changed." },
      response: { ok: false },
    });
    setup(true, ["slot-0", "slot-1", "slot-2", "slot-3"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove tutorial group" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("This draft changed."),
    );
    expect(
      (screen.getByRole("button", { name: "Remove tutorial group" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it("disables removal and schedule controls while removal is pending", async () => {
    let finish!: (result: unknown) => void;
    api.DELETE.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    setup(true, ["slot-0", "slot-1", "slot-2", "slot-3"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove tutorial group" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Removing tutorial group…" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    expect((screen.getByRole("group") as HTMLFieldSetElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Change course slots" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    finish({ data: { schedule: { revision: 8 } }, response: { ok: true } });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Remove tutorial group" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });
});
