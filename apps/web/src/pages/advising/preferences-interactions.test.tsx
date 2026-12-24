// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { SchedulingPreferencesForm } from "./components/SchedulingPreferencesForm";
import { SchedulingPreferencesPage } from "./SchedulingPreferencesPage";
import type { PreferencesView } from "./preferences-queries";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  refetch: vi.fn(),
  reset: vi.fn(),
  error: { message: "Your preferences changed in another session. Reload before saving." },
}));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: "advising-student" }, isPending: false, isError: false }),
}));
vi.mock("./preferences-queries", () => ({
  useSchedulingPreferences: () => ({
    data: view,
    isPending: false,
    isError: false,
    refetch: mocks.refetch,
  }),
  useSaveSchedulingPreferences: () => ({
    mutate: mocks.mutate,
    isPending: false,
    error: mocks.error,
    reset: mocks.reset,
  }),
}));
const view: PreferencesView = {
  academicTerm: {
    id: "111111111111111111111111",
    name: "Winter 2026",
    advisingDeadline: "2026-10-10T20:59:59.000Z",
    timezone: "Africa/Cairo",
  },
  revision: 1,
  preferences: [{ kind: "day-off", day: 5 }],
  note: "Saved note",
  updatedAt: null,
  canEdit: true,
  groups: [
    {
      offeringId: "222222222222222222222222",
      courseCode: "CSEN 501",
      component: "lab",
      groupNumber: "G1",
    },
  ],
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe("Preferences form interactions", () => {
  it("edits all preference forms and submits the student's actual ranked state", () => {
    const save = vi.fn();
    render(
      <SchedulingPreferencesForm
        view={{ ...view, revision: 0, preferences: [], note: "" }}
        onSave={save}
        onReload={vi.fn()}
        saving={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add preference" }));
    fireEvent.change(screen.getByLabelText("Preference"), { target: { value: "avoided" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add preference" }));
    let rows = screen.getAllByRole("listitem");
    fireEvent.change(within(rows[1]!).getByLabelText("Preference type"), {
      target: { value: "time" },
    });
    fireEvent.change(within(rows[1]!).getByLabelText("Start time (Cairo)"), {
      target: { value: "10:00" },
    });
    fireEvent.change(within(rows[1]!).getByLabelText("End time (Cairo)"), {
      target: { value: "12:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add preference" }));
    rows = screen.getAllByRole("listitem");
    fireEvent.change(within(rows[2]!).getByLabelText("Preference type"), {
      target: { value: "group" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add preference" }));
    rows = screen.getAllByRole("listitem");
    fireEvent.change(within(rows[3]!).getByLabelText("Preference type"), {
      target: { value: "day-off" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Move priority 4 up" }));
    fireEvent.change(screen.getByLabelText("Optional context"), {
      target: { value: "  Please consider my commute.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit preferences" }));
    expect(save).toHaveBeenCalledWith({
      academicTermId: view.academicTerm.id,
      revision: 0,
      note: "Please consider my commute.",
      preferences: [
        { kind: "day", direction: "avoided", day: 1 },
        { kind: "time", direction: "preferred", day: null, startTime: "10:00", endTime: "12:00" },
        { kind: "day-off", day: 5 },
        {
          kind: "group",
          offeringId: view.groups[0]!.offeringId,
          component: "lab",
          groupNumber: "G1",
        },
      ],
    });
  });
  it("blocks invalid time ranges and allows removing a mistaken preference", () => {
    const save = vi.fn();
    render(
      <SchedulingPreferencesForm
        view={{
          ...view,
          preferences: [
            {
              kind: "time",
              direction: "preferred",
              day: null,
              startTime: "10:00",
              endTime: "09:00",
            },
          ],
        }}
        onSave={save}
        onReload={vi.fn()}
        saving={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update preferences" }));
    expect(screen.getByRole("alert").textContent).toContain("end after");
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove priority 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Update preferences" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ preferences: [] }));
  });
  it("keeps unsaved changes when reloading fails", async () => {
    mocks.refetch.mockResolvedValue({ isError: true });
    render(
      <MemoryRouter>
        <SchedulingPreferencesPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Optional context"), {
      target: { value: "Unsaved note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reload saved preferences" }));
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce());
    expect((screen.getByLabelText("Optional context") as HTMLTextAreaElement).value).toBe(
      "Unsaved note",
    );
    expect(mocks.reset).not.toHaveBeenCalled();
  });
  it("shows conflict feedback and explicitly reloads saved state before further edits", async () => {
    mocks.refetch.mockResolvedValue({ data: view });
    render(
      <MemoryRouter>
        <SchedulingPreferencesPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Optional context"), {
      target: { value: "Unsaved note" },
    });
    expect(screen.getByRole("alert").textContent).toContain("another session");
    fireEvent.click(screen.getByRole("button", { name: "Reload saved preferences" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Optional context") as HTMLTextAreaElement).value).toBe(
        "Saved note",
      ),
    );
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.reset).toHaveBeenCalledOnce();
  });
});
