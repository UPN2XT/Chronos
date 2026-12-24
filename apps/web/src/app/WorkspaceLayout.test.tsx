// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceLayout, workspaceNavigation } from "./WorkspaceLayout";
import { RoomNavigation } from "../pages/rooms/components/RoomNavigation";
const account = vi.hoisted(() => ({ role: "administrator", clubHead: false }));
const unread = vi.hoisted(() => ({ data: 2 as number | undefined }));
vi.mock("../pages/accounts/session", () => ({
  useAccount: () => ({ data: { ...account, name: "Example" } }),
}));
vi.mock("../pages/accounts/LogoutButton", () => ({ LogoutButton: () => <button>Log out</button> }));
vi.mock("../shared/api/notifications", () => ({
  useUnreadNotificationCount: () => ({ data: unread.data }),
}));
afterEach(cleanup);
beforeEach(() => {
  unread.data = 2;
  account.clubHead = false;
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("role navigation", () => {
  it.each([
    ["normal-student", false, false],
    ["normal-student", true, true],
    ["advisor", false, true],
  ] as const)("groups booking links for %s (club head %s)", (role, clubHead, hallAccess) => {
    account.role = role;
    account.clubHead = clubHead;
    const paths = workspaceNavigation(role, clubHead).filter((item) =>
      item.to.startsWith("/rooms"),
    );
    expect(paths.map((item) => item.to)).toEqual(["/rooms"]);
    render(
      <MemoryRouter initialEntries={["/rooms/reservations"]}>
        <RoomNavigation />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "My reservations" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(Boolean(screen.queryByRole("link", { name: "Request a hall" }))).toBe(hallAccess);
    expect(Boolean(screen.queryByRole("link", { name: "My hall requests" }))).toBe(hallAccess);
  });
  it("keeps staff tools reachable from each room management page", () => {
    account.role = "coordinator";
    render(
      <MemoryRouter initialEntries={["/room-management/hall-requests"]}>
        <RoomNavigation staff />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Rooms",
      "Reservations",
      "Hall requests",
      "Closures",
      "Booking limits",
    ]);
    expect(screen.getByRole("link", { name: "Hall requests" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });
  it("collapses the sidebar without losing destinations and keeps sign out in account options", () => {
    account.role = "administrator";
    render(
      <MemoryRouter>
        <WorkspaceLayout />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(
      screen.getByRole("button", { name: "Expand sidebar" }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.getByRole("link", { name: /^Courses$/ }).getAttribute("href")).toBe("/courses");
    fireEvent.click(screen.getByRole("button", { name: "Account options" }));
    expect(screen.getByRole("button", { name: "Log out" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("button", { name: "Account options" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" }).getAttribute("aria-expanded"),
    ).toBe("true");
  });
  it("keeps the sidebar entry current on the pages behind its tabs", () => {
    account.role = "coordinator";
    for (const [path, entry] of [
      ["/mandatory-course-removal-requests", "Slot changes"],
      ["/extra-hours/finance-summary", "Extra hours"],
      ["/room-management/closures", "Manage rooms"],
    ] as const) {
      render(
        <MemoryRouter initialEntries={[path]}>
          <WorkspaceLayout />
        </MemoryRouter>,
      );
      const current = within(screen.getByRole("navigation", { name: "Main navigation" }))
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current.map((link) => link.textContent)).toEqual([entry]);
      cleanup();
    }
  });
  it("explains the open page from the help button", () => {
    account.role = "coordinator";
    render(
      <MemoryRouter initialEntries={["/pending-work"]}>
        <WorkspaceLayout />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "How this page works" })[0]!);
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByRole("heading", { name: "Pending work" })).toBeTruthy();
    expect(within(panel).getByText("Awaiting payment choice")).toBeTruthy();
  });
  it.each([
    [
      "normal-student",
      ["/timetable", "/schedule", "/requests"],
      ["/wallet", "/roster", "/courses", "/extra-hours", "/extra-hours/financial-records"],
    ],
    [
      "advising-student",
      ["/schedule", "/academic-history", "/transcript", "/scheduling-preferences", "/wallet"],
      ["/requests", "/roster", "/courses", "/extra-hours", "/extra-hours/financial-records"],
    ],
    [
      "advisor",
      ["/advising", "/slot-change-requests", "/graduation-plans"],
      [
        "/schedule",
        "/courses",
        "/schedule-templates",
        "/extra-hours",
        "/extra-hours/financial-records",
      ],
    ],
    [
      "coordinator",
      [
        "/roster",
        "/requests",
        "/schedule-templates",
        "/accounts/advisors",
        "/extra-hours",
        "/slot-change-requests",
      ],
      ["/advising", "/courses", "/wallet"],
    ],
    [
      "administrator",
      [
        "/roster",
        "/requests",
        "/courses",
        "/offerings",
        "/terms",
        "/extra-hours/financial-records",
      ],
      ["/advising", "/schedule-templates", "/wallet", "/extra-hours"],
    ],
  ])("shows the expected destinations for %s", (role, present, absent) => {
    const paths = workspaceNavigation(role).map((item) => item.to);
    for (const path of present) expect(paths).toContain(path);
    for (const path of absent) expect(paths).not.toContain(path);
    expect(paths).toContain("/");
    // The profile lives in the top-bar account menu, not the sidebar.
    expect(paths).not.toContain("/profile");
    expect(new Set(paths).size).toBe(paths.length);
  });
  it.each(["normal-student", "advising-student", "advisor", "coordinator", "administrator"])(
    "exposes every %s destination in the mobile menu",
    (role) => {
      account.role = role;
      render(
        <MemoryRouter>
          <Routes>
            <Route element={<WorkspaceLayout />}>
              <Route path="*" element={<h1>Destination</h1>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = screen.getByRole("dialog", { name: "Chronos" });
      expect(within(dialog).getByRole("button", { name: "Log out" })).toBeTruthy();
      expect(within(dialog).queryByRole("button", { name: "Account options" })).toBeNull();
      for (const item of workspaceNavigation(role)) {
        expect(within(dialog).getByRole("link", { name: item.label }).getAttribute("href")).toBe(
          item.to,
        );
      }
    },
  );
  it("moves focus to content after mobile navigation", () => {
    account.role = "administrator";
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<WorkspaceLayout />}>
            <Route path="*" element={<h1>Destination</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", { name: "Open navigation" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Chronos" });
    for (const item of workspaceNavigation(account.role)) {
      expect(within(dialog).getByRole("link", { name: item.label }).getAttribute("href")).toBe(
        item.to,
      );
    }
    fireEvent.click(within(dialog).getByRole("link", { name: "Courses" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Courses");
  });

  it("keeps unique React keys when the unread badge remounts on repeated counts", () => {
    // Regression: bell and badge previously both used key={unreadCount}, so counts like 3/4
    // produced "Encountered two children with the same key" in every marketplace session.
    const keyWarnings: string[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation((...args) => {
      keyWarnings.push(args.map(String).join(" "));
    });
    account.role = "normal-student";
    for (const count of [3, 3, 4, 5, 6, 7]) {
      unread.data = count;
      cleanup();
      render(
        <MemoryRouter>
          <WorkspaceLayout />
        </MemoryRouter>,
      );
      expect(screen.getByRole("link", { name: `Notifications, ${count} unread` })).toBeTruthy();
      expect(screen.getByText(String(count))).toBeTruthy();
    }
    expect(keyWarnings.some((message) => /same key/i.test(message))).toBe(false);
    consoleError.mockRestore();
  });
});
