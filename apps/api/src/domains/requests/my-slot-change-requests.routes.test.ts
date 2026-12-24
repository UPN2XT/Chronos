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
    id: "advising-student-1",
    name: "Advising Student",
    email: "advising@student.chronos.example",
    role,
    active: true,
  };
  const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
  const requests = { getMySlotChangeRequests: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    user,
    requests,
    url: `http://127.0.0.1:${port}/api/requests/slot-change-requests/mine`,
  };
}

describe("Own slot-change request HTTP route", () => {
  it("returns the authenticated Advising Student's requests", async () => {
    const { user, requests, url } = await start("advising-student");
    requests.getMySlotChangeRequests.mockResolvedValue([
      {
        id: "request-1",
        status: "Pending",
        course: { code: "CSEN 501", name: "Database Systems" },
      },
    ]);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        id: "request-1",
        status: "Pending",
        course: { code: "CSEN 501", name: "Database Systems" },
      },
    ]);
    expect(requests.getMySlotChangeRequests).toHaveBeenCalledWith(user);
  });

  it("denies other roles before calling the service", async () => {
    const { requests, url } = await start("normal-student");

    const response = await fetch(url);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      message: "Only advising students may view their slot-change requests.",
    });
    expect(requests.getMySlotChangeRequests).not.toHaveBeenCalled();
  });
});
