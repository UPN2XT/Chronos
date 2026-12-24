import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { SchedulingPreferencesPage } from "./SchedulingPreferencesPage";
import { SchedulingPreferencesForm } from "./components/SchedulingPreferencesForm";
import { movePreference, preferenceFormError, preferencePayload } from "./preferences-form";
import type { Preference, PreferencesView } from "./preferences-queries";

const state = vi.hoisted(() => ({ canEdit: true, revision: 1, pending: false, error: false }));
vi.mock("../accounts/session", () => ({
  useAccount: () => ({
    data: { role: "advising-student" },
    isPending: state.pending,
    isError: state.error,
    refetch: vi.fn(),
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
  preferences: [
    { kind: "day", day: 0, direction: "preferred" },
    { kind: "time", day: null, direction: "avoided", startTime: "15:00", endTime: "17:00" },
    { kind: "group", offeringId: "222222222222222222222222", component: "lab", groupNumber: "G1" },
    { kind: "day-off", day: 5 },
  ],
  note: "My note",
  updatedAt: "2026-10-09T10:00:00.000Z",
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
vi.mock("./preferences-queries", () => ({
  useSchedulingPreferences: () => ({
    data: { ...view, canEdit: state.canEdit, revision: state.revision },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useSaveSchedulingPreferences: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
}));
describe("Preferences UI", () => {
  it("renders saved variants, ranked controls, published groups and Cairo deadline", () => {
    state.canEdit = true;
    state.pending = false;
    state.error = false;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SchedulingPreferencesPage />
      </MemoryRouter>,
    );
    expect(html).toContain("10 Oct 2026, 23:59");
    expect(html).toContain("Africa/Cairo");
    expect(html).toContain("Priority 4");
    expect(html).toContain("CSEN 501");
    expect(html).toContain("Desired day off");
    expect(html).toContain("Move priority 2 up");
    expect(html).toContain("Update preferences");
    expect(html).toContain("not guaranteed");
    expect(html).toContain("approved extra-hour rules");
    expect(html).toContain('href="/schedule"');
  });
  it("shows persisted preferences read-only after expiry", () => {
    state.canEdit = false;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SchedulingPreferencesPage />
      </MemoryRouter>,
    );
    expect(html).toContain("View only");
    expect(html).toContain("<fieldset disabled=");
    expect(html).toContain("My note");
    expect(html).toContain("Priority 4");
    state.canEdit = true;
  });
  it("provides submit and optional empty preferences for the initial submission", () => {
    const html = renderToStaticMarkup(
      <SchedulingPreferencesForm
        view={{ ...view, revision: 0, preferences: [] }}
        onSave={vi.fn()}
        onReload={vi.fn()}
        saving={false}
      />,
    );
    expect(html).toContain("Submit preferences");
    expect(html).toContain("No preferences yet");
    expect(html).toContain("Add preference");
  });
  it("provides a retry when session loading fails", () => {
    state.error = true;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SchedulingPreferencesPage />
      </MemoryRouter>,
    );
    expect(html).toContain("Try again");
    expect(html).not.toContain("Loading scheduling preferences");
    state.error = false;
  });
  it("preserves the full ranking in the request after a student moves a priority", () => {
    const reordered = movePreference(view.preferences, 3, -1);
    expect(reordered[2]).toEqual({ kind: "day-off", day: 5 });
    const payload = preferencePayload(view, reordered, "  Updated note  ");
    expect(payload).toEqual({
      academicTermId: view.academicTerm.id,
      revision: 1,
      preferences: reordered,
      note: "Updated note",
    });
    expect(payload.preferences[3]).toEqual(view.preferences[2]);
    expect(view.preferences[3]).toEqual({ kind: "day-off", day: 5 });
  });
  it("blocks an inverted time range and duplicate priorities before submission", () => {
    const invalid: Preference[] = [
      { kind: "time", day: null, direction: "preferred", startTime: "10:00", endTime: "08:30" },
    ];
    expect(preferenceFormError(invalid, "")).toContain("end after");
    expect(preferenceFormError([view.preferences[0]!, view.preferences[0]!], "")).toContain(
      "duplicate",
    );
    expect(preferenceFormError([], "")).toBeNull();
  });
});
