// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { OfferingsPage } from "./OfferingsPage";

const session = vi.hoisted(() => ({ role: "administrator" }));

vi.mock("../accounts/session", () => ({
  useAccount: () => ({ data: { role: session.role } }),
}));
vi.mock("../terms/queries", () => ({
  useTerms: () => ({
    data: [
      {
        id: "a10000000000000000000001",
        name: "Winter 2025",
        academicYear: "2025/2026",
        season: "winter",
      },
    ],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("./queries", () => ({
  useOfferings: () => ({ data: [], isPending: false, isError: false, refetch: vi.fn() }),
  useOfferingDetail: () => ({
    data: undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateOffering: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteOffering: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteOfferingSlot: () => ({ mutate: vi.fn(), isPending: false }),
  useSetOfferingPublication: () => ({ mutate: vi.fn(), isPending: false }),
  useDuplicateOfferings: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./components/CreateOfferingForm", () => ({
  CreateOfferingForm: () => null,
}));

afterEach(() => {
  cleanup();
  session.role = "administrator";
});

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OfferingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("shows duplication controls to an administrator", () => {
  renderPage();
  expect(screen.queryByLabelText("Source academic year")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Copy from a previous term" }));
  expect(
    screen.getByRole("heading", { name: "Duplicate offerings from a previous term" }),
  ).toBeTruthy();
  expect(screen.getByLabelText("Source academic year")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Duplicate offerings" })).toBeTruthy();
});

it.each(["advisor", "coordinator", "normal-student", "advising-student"])(
  "does not show duplication controls to %s",
  (role) => {
    session.role = role;
    renderPage();
    expect(
      screen.queryByRole("heading", { name: "Duplicate offerings from a previous term" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Duplicate offerings" })).toBeNull();
  },
);
