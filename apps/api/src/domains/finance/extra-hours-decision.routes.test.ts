import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
const requestId = "dddddddddddddddddddddddd";

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "bbbbbbbbbbbbbbbbbbbbbbbb",
        name: "Coordinator",
        email: role.endsWith("student") ? "user@student.chronos.example" : "user@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(role: string | null, active = true) {
  const decideExtraHoursRequest = vi.fn(async () => ({
    id: requestId,
    status: "awaiting-payment-choice" as const,
    decision: "approved" as const,
    responseNote: "Confirmed.",
    decidedAt: "2026-11-06T10:00:00.000Z",
    settlementOption: null,
    settlementStatus: null,
  }));
  server = createApp(authFor(role, active), { finance: { decideExtraHoursRequest } }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, decideExtraHoursRequest };
}

function post(port: number, body: unknown, id = requestId) {
  return fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/${id}/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Extra-hours decision route", () => {
  it("passes only the decision and note to the Coordinator service", async () => {
    const { port, decideExtraHoursRequest } = await start("coordinator");
    const response = await post(port, {
      decision: "approved",
      responseNote: "  Eligibility and cost confirmed.  ",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "awaiting-payment-choice",
      settlementOption: null,
      settlementStatus: null,
    });
    expect(decideExtraHoursRequest).toHaveBeenCalledWith(
      expect.objectContaining({ role: "coordinator" }),
      requestId,
      { decision: "approved", responseNote: "Eligibility and cost confirmed." },
    );
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { port, decideExtraHoursRequest } = await start(role);
      const response = await post(port, { decision: "rejected", responseNote: "No." });
      expect(response.status).toBe(403);
      expect(decideExtraHoursRequest).not.toHaveBeenCalled();
    },
  );

  it("rejects an unauthenticated caller and an inactive Coordinator", async () => {
    const anonymous = await start(null);
    expect((await post(anonymous.port, { decision: "approved", responseNote: "No." })).status).toBe(
      401,
    );
    expect(anonymous.decideExtraHoursRequest).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    const inactive = await start("coordinator", false);
    expect((await post(inactive.port, { decision: "approved", responseNote: "No." })).status).toBe(
      401,
    );
    expect(inactive.decideExtraHoursRequest).not.toHaveBeenCalled();
  });

  it("rejects a malformed id, an empty note, and spoofed fields", async () => {
    const { port, decideExtraHoursRequest } = await start("coordinator");
    const cases = [
      post(port, { decision: "approved", responseNote: "Confirmed." }, "not-an-id"),
      post(port, { decision: "approved", responseNote: "   " }),
      post(port, { decision: "approved" }),
      post(port, {
        decision: "approved",
        responseNote: "Confirmed.",
        status: "deferred",
        totalCost: 1,
        studentUserId: "aaaaaaaaaaaaaaaaaaaaaaaa",
        approvedAt: "2026-11-06T10:00:00.000Z",
      }),
      post(port, { decision: "pending", responseNote: "Confirmed." }),
    ];
    for (const pending of cases) {
      expect((await pending).status).toBe(400);
    }
    expect(decideExtraHoursRequest).not.toHaveBeenCalled();
  });
});
