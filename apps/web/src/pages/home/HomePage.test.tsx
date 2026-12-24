// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { HomePage } from "./HomePage";

const state = vi.hoisted(() => ({ role: "coordinator" as string }));
const loaded = (data: unknown) => ({ data, isPending: false, isError: false, refetch: vi.fn() });
const idle = { data: undefined, isPending: true, isError: false, refetch: vi.fn() };

vi.mock("../../shared/api/accounts", () => ({
  useOwnProfile: () =>
    loaded({
      id: "user-1",
      fullName: "Fictional Person",
      email: "person@example.test",
      role: state.role,
      student: null,
    }),
}));
vi.mock("../accounts/session", () => ({
  useAccount: () => loaded({ id: "user-1", name: "Fictional Person", role: state.role }),
}));
vi.mock("../../shared/ui/NotificationInbox", () => ({
  NotificationInbox: () => <section aria-label="Notifications" />,
}));
vi.mock("./queries", () => ({
  usePendingWork: (enabled: boolean) =>
    enabled
      ? loaded([
          { requests: [{}], schedule: { blockingStep: null } },
          { requests: [], schedule: { blockingStep: null } },
        ])
      : idle,
}));
vi.mock("../requests/queries", () => ({
  useStaffSlotChangeRequests: (enabled: boolean) => (enabled ? loaded([{}, {}, {}]) : idle),
}));
vi.mock("../graduation/queries", () => ({
  useGraduationPlans: (enabled: boolean) => (enabled ? loaded([{}]) : idle),
}));
vi.mock("../advising/queries", () => ({
  useAdvisingStudents: (_search: string, _filters: unknown, enabled: boolean) =>
    enabled
      ? loaded([
          { assignedAdvisor: { id: "user-1" }, schedule: { status: "draft" } },
          { assignedAdvisor: { id: "user-1" }, schedule: { status: "processed" } },
          { assignedAdvisor: { id: "other" }, schedule: { status: "draft" } },
        ])
      : idle,
}));
vi.mock("../terms/queries", () => ({
  useTerms: (enabled: boolean) =>
    enabled
      ? loaded([
          {
            id: "term-1",
            name: "Winter 2026",
            startsAt: "2026-01-01T00:00:00Z",
            endsAt: "2099-01-01T00:00:00Z",
            teachingStartsAt: "2026-01-10T00:00:00Z",
            teachingEndsAt: "2098-12-01T00:00:00Z",
            advisingDeadline: "2026-01-05T00:00:00Z",
            swapDeadline: "2098-01-05T00:00:00Z",
          },
        ])
      : idle,
}));
vi.mock("../../shared/api/requests", () => ({
  useMySwapRequests: () => idle,
  useEligibleSwapRequests: () => idle,
  useMySlotChangeRequests: () => idle,
}));
vi.mock("../offerings/queries", () => ({
  useOfferings: (termId: string | null) =>
    termId ? loaded([{ published: true }, { published: false }]) : idle,
}));

afterEach(() => cleanup());

function renderHome(role: string) {
  state.role = role;
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
}

it("shows coordinator counts from the API, each linked to where it is handled", () => {
  renderHome("coordinator");
  const work = screen.getByRole("region", { name: "Open work" });
  const pending = within(work).getByRole("link", { name: /Students needing action/ });
  expect(pending.getAttribute("href")).toBe("/pending-work");
  expect(pending.textContent).toContain("1");
  expect(
    within(work).getByRole("link", { name: /Pending slot-change requests/ }).textContent,
  ).toContain("3");
  expect(
    within(work)
      .getByRole("link", { name: /Submitted graduation plans/ })
      .getAttribute("href"),
  ).toBe("/graduation-plans");
  // Nothing visited yet: shortcuts are offered instead of an empty history panel.
  expect(screen.queryByRole("region", { name: "Pick up where you left off" })).toBeNull();
  const tasks = screen.getByRole("navigation", { name: "Common tasks" });
  expect(within(tasks).getByRole("link", { name: "Decide extra hours" }).getAttribute("href")).toBe(
    "/extra-hours",
  );
  expect(screen.queryByText("Fictional Person")).toBeNull();
});

it("counts only the advisor's own unprocessed advisees", () => {
  renderHome("advisor");
  const advisees = screen.getByRole("link", { name: /Your advisees not yet processed/ });
  expect(advisees.getAttribute("href")).toBe("/advising");
  expect(advisees.textContent).toMatch(/1$/);
});

it("shows administrators the running term, its deadlines and unpublished offerings", () => {
  renderHome("administrator");
  const term = screen.getByRole("region", { name: "Winter 2026" });
  expect(within(term).getByText("Advising deadline")).toBeTruthy();
  expect(within(term).getByText("Passed")).toBeTruthy();
  const offerings = screen.getByRole("link", { name: /Unpublished offerings in Winter 2026/ });
  expect(offerings.getAttribute("href")).toBe("/offerings");
  expect(offerings.textContent).toContain("1");
});
