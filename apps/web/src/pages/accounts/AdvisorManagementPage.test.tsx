// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { AdvisorManagementPage } from "./AdvisorManagementPage";

const hooks = vi.hoisted(() => ({
  useAccount: vi.fn(),
  useAdvisorCandidate: vi.fn(),
  useAdvisorOptions: vi.fn(),
  useAddAdvisor: vi.fn(),
  useRemoveAdvisor: vi.fn(),
}));

vi.mock("./session", () => ({ useAccount: hooks.useAccount }));
vi.mock("./queries", () => ({
  useAdvisorCandidate: hooks.useAdvisorCandidate,
  useAdvisorOptions: hooks.useAdvisorOptions,
  useAddAdvisor: hooks.useAddAdvisor,
  useRemoveAdvisor: hooks.useRemoveAdvisor,
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <AdvisorManagementPage />
    </MemoryRouter>,
  );
}

describe("advisor management workflow", () => {
  const add = vi.fn();
  const remove = vi.fn();
  const refetch = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    hooks.useAccount.mockReturnValue({ data: { role: "coordinator" }, isPending: false });
    hooks.useAdvisorCandidate.mockReturnValue({
      data: { fullName: "Salma Adel" },
      isError: false,
      isFetching: false,
      refetch,
    });
    hooks.useAdvisorOptions.mockReturnValue({
      data: [{ id: "advisor-1", fullName: "Salma Adel", email: "salma@chronos.example" }],
      isPending: false,
      isError: false,
    });
    hooks.useAddAdvisor.mockReturnValue({ mutateAsync: add, isPending: false });
    hooks.useRemoveAdvisor.mockReturnValue({ mutateAsync: remove, isPending: false });
  });

  afterEach(cleanup);

  it("looks up a university email, confirms the name, and adds the advisor", async () => {
    add.mockResolvedValue({ fullName: "Salma Adel" });
    renderPage();

    fireEvent.change(screen.getByLabelText("University email"), {
      target: { value: "salma@chronos.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Look up account" }));

    expect(await screen.findByText("Account found")).toBeTruthy();
    expect(screen.getAllByText("Salma Adel")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Add advisor" }));

    await waitFor(() => expect(add).toHaveBeenCalledWith("salma@chronos.example"));
    expect((await screen.findByRole("status")).textContent).toContain("was added");
  });

  it("removes an active advisor by their email", async () => {
    remove.mockResolvedValue({});
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Remove Salma Adel" }));
    expect(screen.getByRole("dialog").textContent).toContain("salma@chronos.example");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Salma Adel" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove advisor" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith("salma@chronos.example"));
    expect((await screen.findByRole("status")).textContent).toContain("was removed");
  });

  it("shows a removal failure in the open confirmation and cancels without another mutation", async () => {
    remove.mockRejectedValue(new Error("Advisor still has assigned students."));
    const view = renderPage();
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Remove Salma Adel" }));
    open();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();
    open();
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Remove advisor" }),
    );
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    hooks.useRemoveAdvisor.mockReturnValue({
      mutateAsync: remove,
      isPending: false,
      isError: true,
      error: new Error("Advisor still has assigned students."),
    });
    view.rerender(
      <MemoryRouter>
        <AdvisorManagementPage />
      </MemoryRouter>,
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Advisor still has assigned students.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(remove).toHaveBeenCalledOnce();
  });
});
