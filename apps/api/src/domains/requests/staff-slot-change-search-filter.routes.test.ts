import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

async function start(role = "coordinator") {
  const user = {
    id: "507f1f77bcf86cd799439001",
    name: "Staff Example",
    email: "staff@chronos.example",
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

describe("Staff request query route", () => {
  it("passes valid search and filter parameters to the retained staff service", async () => {
    const { user, requests, url } = await start();
    requests.getSlotChangeRequestsForStaff.mockResolvedValue([]);

    const response = await fetch(
      `${url}?search=Omar&status=Pending&course=507f1f77bcf86cd799439003&startDate=2026-10-01&endDate=2026-10-15`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    expect(requests.getSlotChangeRequestsForStaff).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        search: "Omar",
        status: "Pending",
        course: "507f1f77bcf86cd799439003",
        startDate: "2026-10-01",
        endDate: "2026-10-15",
      }),
    );
  });

  it("rejects invalid statuses and reversed date ranges", async () => {
    const { requests, url } = await start();

    const invalidStatus = await fetch(`${url}?status=Open`);
    expect(invalidStatus.status).toBe(400);
    expect(requests.getSlotChangeRequestsForStaff).not.toHaveBeenCalled();

    const reversedRange = await fetch(`${url}?startDate=2026-10-15&endDate=2026-10-01`);
    expect(reversedRange.status).toBe(400);
    expect(requests.getSlotChangeRequestsForStaff).not.toHaveBeenCalled();
  });
});
