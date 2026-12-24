import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

async function start(role: string) {
  const user = {
    id: "507f1f77bcf86cd799439001",
    name: "Staff Example",
    email:
      role === "normal-student" || role === "advising-student"
        ? "student@student.chronos.example"
        : "staff@chronos.example",
    role,
    active: true,
  };
  const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
  const requests = { getSlotChangeRequestsForStaff: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    user,
    requests,
    url: `http://127.0.0.1:${port}/api/requests/slot-change-requests`,
  };
}

describe("Staff slot-change request HTTP route", () => {
  it.each(["advisor", "coordinator"])("allows the %s role", async (role) => {
    const { user, requests, url } = await start(role);
    requests.getSlotChangeRequestsForStaff.mockResolvedValue([]);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    expect(requests.getSlotChangeRequestsForStaff).toHaveBeenCalledWith(user);
  });

  it.each(["normal-student", "advising-student", "administrator"])(
    "denies the %s role",
    async (role) => {
      const { requests, url } = await start(role);

      const response = await fetch(url);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: "Only Advisors and Coordinators may view advising-student slot-change requests.",
      });
      expect(requests.getSlotChangeRequestsForStaff).not.toHaveBeenCalled();
    },
  );
});
