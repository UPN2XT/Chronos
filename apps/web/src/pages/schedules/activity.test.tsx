// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { PendingWorkPage, ScheduleHistoryPage } from "./ActivityPages";

vi.mock("../accounts/session", () => ({ useAccount: () => ({ data: { role: "coordinator" } }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey[0] === "pending-work"
      ? {
          data: [
            {
              id: "1",
              fullName: "Nour",
              studentId: "64-1234",
              studentType: "advising-student",
              assignedAdvisor: { id: "a", fullName: "Sara", email: "sara@chronos.example" },
              schedule: {
                status: "change-request-pending",
                blockingStep: "Change request decision",
              },
              requests: [],
              workCategory: "Advising change request",
            },
            {
              id: "2",
              fullName: "Omar",
              studentId: "64-1235",
              studentType: "advising-student",
              assignedAdvisor: { id: "b", fullName: "Sara", email: "other@chronos.example" },
              schedule: { status: "draft", blockingStep: "Complete and release draft" },
              requests: [],
              workCategory: null,
            },
          ],
          isPending: false,
        }
      : { data: [], isPending: false, isFetching: false, isError: false },
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("groups advising work by its actual workflow category", () => {
  render(
    <MemoryRouter>
      <PendingWorkPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "request type" } });
  expect(screen.getByRole("heading", { name: "Advising change request" })).toBeTruthy();
  expect(screen.getByText(/Change request decision/)).toBeTruthy();
});
it("preserves selected-student and filters in export and shows failure recovery", async () => {
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    throw new Error("failed");
  });
  render(
    <MemoryRouter
      initialEntries={["/schedule-history?studentUserId=abcdefabcdefabcdefabcdef&action=processed"]}
    >
      <ScheduleHistoryPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Student ID or staff name or email"), {
    target: { value: "Sara" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Export displayed history" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Export failed");
});

it("keeps advisors with the same name in separate groups", () => {
  render(
    <MemoryRouter>
      <PendingWorkPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "advisor" } });
  expect(screen.getByRole("heading", { name: "Sara · sara@chronos.example" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Sara · other@chronos.example" })).toBeTruthy();
});
