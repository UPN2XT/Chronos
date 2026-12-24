import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { reviewSlotChangeRequestSchema } from "./contract.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
async function start(role: string) {
  const user = {
    id: "507f1f77bcf86cd799439001",
    name: "Fictional staff",
    email: role.endsWith("student") ? "fiction@student.chronos.example" : "fiction@chronos.example",
    role,
    active: true,
  };
  const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
  const requests = {
    getSlotChangeRequestDetails: vi.fn(async () => ({ id: "507f1f77bcf86cd799439002" })),
    reviewSlotChangeRequest: vi.fn(async () => ({ status: "Approved" })),
  };
  server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/requests/slot-change-requests/507f1f77bcf86cd799439002`;
  return { user, requests, url };
}
describe("Staff review HTTP boundaries", () => {
  it.each(["advisor", "coordinator"])(
    "allows the %s to load and decide a request",
    async (role) => {
      const f = await start(role);
      expect((await fetch(f.url)).status).toBe(200);
      const response = await fetch(`${f.url}/review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "Approved",
          replacementSlotId: "lecture-2",
          responseNote: "  Approved.  ",
        }),
      });
      expect(response.status).toBe(200);
      expect(f.requests.reviewSlotChangeRequest).toHaveBeenCalledWith(
        f.user,
        "507f1f77bcf86cd799439002",
        { decision: "Approved", replacementSlotId: "lecture-2", responseNote: "Approved." },
      );
    },
  );
  it.each(["advising-student", "normal-student", "administrator"])(
    "denies the %s role",
    async (role) => {
      const f = await start(role);
      expect((await fetch(f.url)).status).toBe(403);
      expect(
        (
          await fetch(`${f.url}/review`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decision: "Rejected" }),
          })
        ).status,
      ).toBe(403);
      expect(f.requests.reviewSlotChangeRequest).not.toHaveBeenCalled();
    },
  );
  it("requires an exact approval choice, permits note-free rejection, and rejects arbitrary mutations", () => {
    expect(reviewSlotChangeRequestSchema.safeParse({ decision: "Rejected" }).success).toBe(true);
    for (const body of [
      { decision: "Approved" },
      { decision: "Withdrawn" },
      { decision: "Rejected", replacementSlotId: "lecture-2" },
      { decision: "Approved", replacementSlotId: "lecture-2", currentSlot: {} },
      { decision: "Rejected", responseNote: "x".repeat(501) },
    ])
      expect(reviewSlotChangeRequestSchema.safeParse(body).success).toBe(false);
  });
  it("rejects malformed IDs and invalid approval bodies before calling the service", async () => {
    const f = await start("coordinator");
    expect((await fetch(f.url.replace(/[^/]+$/, "invalid"))).status).toBe(400);
    const response = await fetch(`${f.url}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "Approved" }),
    });
    expect(response.status).toBe(400);
    expect(f.requests.reviewSlotChangeRequest).not.toHaveBeenCalled();
  });
});
