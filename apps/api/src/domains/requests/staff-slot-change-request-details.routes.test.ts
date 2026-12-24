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
  const requests = { getStaffSlotChangeRequestById: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    user,
    requests,
    url: `http://127.0.0.1:${port}/api/requests/slot-change-requests/507f1f77bcf86cd799439099`,
  };
}

describe("Staff request detail HTTP route", () => {
  it.each(["advisor", "coordinator"])("allows the %s role to fetch a request", async (role) => {
    const { user, requests, url } = await start(role);
    requests.getStaffSlotChangeRequestById.mockResolvedValue({ id: "507f1f77bcf86cd799439099" });

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "507f1f77bcf86cd799439099" });
    expect(requests.getStaffSlotChangeRequestById).toHaveBeenCalledWith(
      user,
      "507f1f77bcf86cd799439099",
    );
  });

  it("rejects non-staff roles and malformed request IDs", async () => {
    const { requests, url } = await start("advising-student");
    const forbidden = await fetch(url);
    expect(forbidden.status).toBe(403);
    expect(requests.getStaffSlotChangeRequestById).not.toHaveBeenCalled();

    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    const staff = await start("coordinator");
    const invalidId = await fetch(`${staff.url.slice(0, staff.url.lastIndexOf("/") + 1)}invalid`);
    expect(invalidId.status).toBe(400);
    expect(staff.requests.getStaffSlotChangeRequestById).not.toHaveBeenCalled();
  });
});
