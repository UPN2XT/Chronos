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
  const requests = { withdrawSlotChangeRequest: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    user,
    requests,
    url: `http://127.0.0.1:${port}/api/requests/slot-change-requests/507f1f77bcf86cd799439011/withdraw`,
  };
}

describe("Slot-change request withdrawal HTTP route", () => {
  it("allows an Advising Student to withdraw a request", async () => {
    const { user, requests, url } = await start("advising-student");
    requests.withdrawSlotChangeRequest.mockResolvedValue({
      id: "507f1f77bcf86cd799439011",
      status: "Withdrawn",
    });

    const response = await fetch(url, { method: "PATCH" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: "507f1f77bcf86cd799439011",
      status: "Withdrawn",
    });
    expect(requests.withdrawSlotChangeRequest).toHaveBeenCalledWith(
      user,
      "507f1f77bcf86cd799439011",
    );
  });

  it("denies other roles before calling the service", async () => {
    const { requests, url } = await start("normal-student");

    const response = await fetch(url, { method: "PATCH" });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      message: "Only advising students may withdraw slot-change requests.",
    });
    expect(requests.withdrawSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects malformed request IDs", async () => {
    const { requests, url } = await start("advising-student");

    const response = await fetch(url.replace("507f1f77bcf86cd799439011", "invalid"), {
      method: "PATCH",
    });

    expect(response.status).toBe(400);
    expect(requests.withdrawSlotChangeRequest).not.toHaveBeenCalled();
  });
});
