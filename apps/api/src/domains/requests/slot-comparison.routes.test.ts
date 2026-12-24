import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { SlotChangeRequestError } from "./service.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

async function start(role: string, authenticated = true) {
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
  const auth = {
    api: { getSession: async () => (authenticated ? { user } : null) },
  } as unknown as Auth;
  const requests = { getSlotChangeComparison: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    user,
    requests,
    url: `http://127.0.0.1:${port}/api/requests/slot-change-requests/507f1f77bcf86cd799439099/comparison`,
  };
}

describe("Slot comparison HTTP route", () => {
  it.each(["advisor", "coordinator"])("allows the %s role to fetch a request", async (role) => {
    const { user, requests, url } = await start(role);
    requests.getSlotChangeComparison.mockResolvedValue({ id: "507f1f77bcf86cd799439099" });

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "507f1f77bcf86cd799439099" });
    expect(requests.getSlotChangeComparison).toHaveBeenCalledWith(user, "507f1f77bcf86cd799439099");
  });

  it("rejects non-staff roles and malformed request IDs", async () => {
    const { requests, url } = await start("advising-student");
    const forbidden = await fetch(url);
    expect(forbidden.status).toBe(403);
    expect(requests.getSlotChangeComparison).not.toHaveBeenCalled();

    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    const staff = await start("coordinator");
    const invalidId = await fetch(staff.url.replace("507f1f77bcf86cd799439099", "invalid"));
    expect(invalidId.status).toBe(400);
    expect(staff.requests.getSlotChangeComparison).not.toHaveBeenCalled();
  });
  it("requires authentication", async () => {
    const { requests, url } = await start("coordinator", false);
    expect((await fetch(url)).status).toBe(401);
    expect(requests.getSlotChangeComparison).not.toHaveBeenCalled();
  });
  it.each([404, 409] as const)("preserves domain error %s", async (status) => {
    const { requests, url } = await start("advisor");
    requests.getSlotChangeComparison.mockRejectedValue(
      new SlotChangeRequestError(status, "Comparison unavailable."),
    );
    const response = await fetch(url);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ message: "Comparison unavailable." });
  });
});
