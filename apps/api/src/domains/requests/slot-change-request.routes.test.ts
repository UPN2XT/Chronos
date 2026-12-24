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
  const requests = { createSlotChangeRequest: vi.fn() };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return { user, requests, url: `http://127.0.0.1:${port}/api/requests/slot-change-requests` };
}

describe("Slot-change request HTTP route", () => {
  it("allows an authenticated Advising Student to submit a valid request", async () => {
    const { user, requests, url } = await start("advising-student");
    const body = {
      courseCode: "CSEN 501",
      componentType: "lecture",
      currentSlotId: "CSEN 501:lecture-slot-1",
      preferenceNote: "A Tuesday group would be helpful.",
    };
    requests.createSlotChangeRequest.mockResolvedValue({ id: "request-1", status: "Pending" });

    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "request-1", status: "Pending" });
    expect(requests.createSlotChangeRequest).toHaveBeenCalledWith(user, body);
  });

  it("rejects other roles before calling the service", async () => {
    const { requests, url } = await start("normal-student");

    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        courseCode: "CSEN 501",
        componentType: "lecture",
        currentSlotId: "CSEN 501:lecture-slot-1",
      }),
    });

    expect(response.status).toBe(403);
    expect(requests.createSlotChangeRequest).not.toHaveBeenCalled();
  });

  it("rejects unknown request fields at the HTTP boundary", async () => {
    const { requests, url } = await start("advising-student");

    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        courseCode: "CSEN 501",
        componentType: "lecture",
        currentSlotId: "CSEN 501:lecture-slot-1",
        replacementSlotId: "forbidden-client-controlled-change",
      }),
    });

    expect(response.status).toBe(400);
    expect(requests.createSlotChangeRequest).not.toHaveBeenCalled();
  });
});
