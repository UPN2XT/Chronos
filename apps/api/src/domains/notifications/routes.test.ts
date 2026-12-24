import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { roles } from "../accounts/contract.js";
import type { NotificationView } from "./contract.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});
const notification: NotificationView = {
  id: "507f1f77bcf86cd799439011",
  type: "schedule.processed",
  title: "Schedule processed",
  body: "Your schedule is available.",
  occurredAt: "2026-09-30T09:00:00Z",
  createdAt: "2026-09-30T09:00:00Z",
  readAt: "2026-09-30T10:00:00Z",
  actionUrl: null,
  source: null,
};
async function start(user: unknown) {
  const auth = { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
  const notifications = {
    listOwn: vi.fn(async () => ({ items: [notification], unreadCount: 2, nextCursor: null })),
    countOwnUnread: vi.fn(async () => 2),
    markOwnRead: vi.fn(async (_userId: string, id: string) =>
      id === notification.id ? notification : null,
    ),
  };
  server = createApp(auth, { notifications }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const address = server.address() as { port: number };
  return { base: `http://127.0.0.1:${address.port}/api/notifications`, notifications };
}
describe("notification authorization and validation", () => {
  it.each(roles)("scopes every %s inbox/read action to the session user", async (role) => {
    const { base, notifications } = await start({
      id: "self",
      name: "Self",
      email: `self@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
      role,
      active: true,
    });
    const list = await fetch(`${base}?recipientUserId=other&filter=unread&limit=4`);
    expect(list.status).toBe(200);
    expect(notifications.listOwn).toHaveBeenCalledWith("self", { filter: "unread", limit: 4 });
    expect(await (await fetch(`${base}/unread-count`)).json()).toEqual({ unreadCount: 2 });
    expect(notifications.countOwnUnread).toHaveBeenCalledWith("self");
    const read = await fetch(`${base}/${notification.id}/read`, {
      method: "PATCH",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(notification);
    expect(notifications.markOwnRead).toHaveBeenCalledWith("self", notification.id);
    const foreign = await fetch(`${base}/507f1f77bcf86cd799439099/read`, {
      method: "PATCH",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(foreign.status).toBe(404);
    expect(
      (
        await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(404);
  });
  it.each([null, { id: "self", email: "advisor@chronos.example", role: "advisor", active: false }])(
    "blocks unauthenticated/inactive accounts",
    async (user) => {
      const { base, notifications } = await start(user);
      expect((await fetch(base)).status).toBe(401);
      expect((await fetch(`${base}/unread-count`)).status).toBe(401);
      expect((await fetch(`${base}/${notification.id}/read`, { method: "PATCH" })).status).toBe(
        401,
      );
      expect(notifications.listOwn).not.toHaveBeenCalled();
      expect(notifications.markOwnRead).not.toHaveBeenCalled();
    },
  );
  it("rejects invalid filters, cursors, IDs and cross-origin writes before invoking the service", async () => {
    const { base, notifications } = await start({
      id: "self",
      email: "advisor@chronos.example",
      role: "advisor",
      active: true,
    });
    for (const query of ["limit=0", "limit=51", "cursor=bad", "filter=other"])
      expect((await fetch(`${base}?${query}`)).status).toBe(400);
    expect(notifications.listOwn).not.toHaveBeenCalled();
    expect(
      (
        await fetch(`${base}/bad/read`, {
          method: "PATCH",
          headers: { Origin: "http://localhost:5173" },
        })
      ).status,
    ).toBe(400);
    for (const headers of [{}, { Origin: "https://untrusted.example" }])
      expect(
        (await fetch(`${base}/${notification.id}/read`, { method: "PATCH", headers })).status,
      ).toBe(403);
    expect(notifications.markOwnRead).not.toHaveBeenCalled();
  });
});
