// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { RosterPage } from "./RosterPage";

vi.mock("./session", () => ({ useAccount: () => ({ data: { role: "administrator" } }) }));
vi.mock("./components/StudentDetailsDrawer", () => ({
  StudentDetailsDrawer: ({ onClose }: { onClose: () => void }) => (
    <div>
      <h2 id="drawerStudentName">Mariam Example</h2>
      <button onClick={onClose}>Close details</button>
    </div>
  ),
}));

const student = {
  id: "student-1",
  fullName: "Mariam Example",
  email: "mariam@student.chronos.example",
  studentId: "64-10001",
  studentType: "advising-student",
  accountStatus: "active",
  major: "CS",
  currentSemester: 6,
  academicStanding: "good-academic-standing",
  assignedAdvisor: null,
  schedule: { status: "ready-for-student-review", blockingStep: null, updatedAt: null },
};
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.restoreAllMocks();
});

function renderRoster() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RosterPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("opens details without replacing the results and restores focus on Escape", async () => {
  vi.spyOn(apiClient, "GET").mockResolvedValue({
    data: [student],
    response: new Response(),
  } as never);
  renderRoster();
  const table = await screen.findByRole("table");
  const trigger = within(table).getByRole("button", { name: "View details for Mariam Example" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Mariam Example" });
  expect(document.activeElement).toBe(within(dialog).getByRole("heading"));
  expect(table.isConnected).toBe(true);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("keeps prior results and announces updating while a new filter is pending", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  vi.spyOn(apiClient, "GET")
    .mockResolvedValueOnce({ data: [student], response: new Response() } as never)
    .mockReturnValueOnce(pending as never);
  renderRoster();
  const table = await screen.findByRole("table");
  fireEvent.change(screen.getByLabelText("Filter by workflow status"), {
    target: { value: "processed" },
  });
  expect(await screen.findByText("Updating students…")).toBeTruthy();
  expect(table.isConnected).toBe(true);
  expect(
    within(table).getByRole("button", { name: "View details for Mariam Example" }),
  ).toBeTruthy();
  await act(async () => finish({ data: [], response: new Response() }));
  await waitFor(() =>
    expect(
      screen.getByText("No students found matching your search or filter criteria."),
    ).toBeTruthy(),
  );
});
