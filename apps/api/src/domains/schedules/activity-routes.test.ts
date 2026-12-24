import type { Server } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ history: vi.fn(), pending: vi.fn() }));
vi.mock("./activity-filter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./activity-filter.js")>()),
  filteredHistory: mocks.history,
}));
vi.mock("./activity-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./activity-service.js")>()),
  getPendingWork: mocks.pending,
}));
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.clearAllMocks();
});
it.each(["advisor", "normal-student", "advising-student"])(
  "rejects %s from activity endpoints",
  async (role) => {
    const auth = {
      api: {
        getSession: async () => ({
          user: {
            id: "1",
            role,
            email: role.includes("student")
              ? "user@student.chronos.example"
              : "user@chronos.example",
            name: "User",
            active: true,
          },
        }),
      },
    } as unknown as Auth;
    server = createApp(auth).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules`;
    for (const path of ["/pending-work", "/history", "/history/export"])
      expect((await fetch(base + path)).status).toBe(403);
  },
);
it("does not allow administrators to view coordinator pending work", async () => {
  const auth = {
    api: {
      getSession: async () => ({
        user: {
          id: "1",
          role: "administrator",
          email: "admin@chronos.example",
          name: "Admin",
          active: true,
        },
      }),
    },
  } as unknown as Auth;
  server = createApp(auth).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  expect(
    (
      await fetch(
        `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/pending-work`,
      )
    ).status,
  ).toBe(403);
});

async function activityServer(role: string, active = true) {
  const auth = {
    api: {
      getSession: async () => ({
        user: { id: "1", role, email: "staff@chronos.example", name: "Staff", active },
      }),
    },
  } as unknown as Auth;
  server = createApp(auth).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules`;
}
it.each(["coordinator", "administrator"])(
  "allows %s filtered history and CSV export",
  async (role) => {
    mocks.history.mockResolvedValue([
      {
        studentUserId: "s",
        studentId: "64-1234",
        studentName: "Student",
        action: "processed",
        revision: 1,
        staffName: "=danger",
        staffEmail: "staff@chronos.example",
        staffRole: "advisor",
        occurredAt: "2026-10-28T00:00:00.000Z",
        reason: null,
      },
    ]);
    const base = await activityServer(role);
    const query = "?action=processed&from=2026-10-01&to=2026-10-28&search=staff";
    const response = await fetch(base + "/history" + query);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveLength(1);
    const exported = await fetch(base + "/history/export" + query);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/csv");
    expect(exported.headers.get("content-disposition")).toContain("schedule-history.csv");
    expect(await exported.text()).toContain("'=danger");
    expect(mocks.history).toHaveBeenCalledTimes(2);
    expect(mocks.history).toHaveBeenLastCalledWith({
      action: "processed",
      from: "2026-10-01",
      to: "2026-10-28",
      search: "staff",
    });
    expect((await fetch(base + "/history?from=2026-10-29&to=2026-10-01")).status).toBe(400);
  },
);
it("allows coordinator pending work and rejects inactive session", async () => {
  mocks.pending.mockResolvedValue([]);
  let base = await activityServer("coordinator");
  expect((await fetch(base + "/pending-work")).status).toBe(200);
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  base = await activityServer("coordinator", false);
  expect((await fetch(base + "/history")).status).toBe(401);
});
