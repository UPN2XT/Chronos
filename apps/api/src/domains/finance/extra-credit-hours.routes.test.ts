import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

const studentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "bbbbbbbbbbbbbbbbbbbbbbbb",
        name: "Advisor",
        email: role.endsWith("student") ? "user@student.chronos.example" : "user@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(role: string | null, createExtraCreditHoursRequest = vi.fn(), active = true) {
  server = createApp(authFor(role, active), { finance: { createExtraCreditHoursRequest } }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, createExtraCreditHoursRequest };
}

const body = { studentId, courseCodes: ["CSEN 401"], requestedHours: 3 };

describe("Extra credit hours route", () => {
  it("creates a pending request for an Advisor and ignores client policy fields", async () => {
    const created = {
      id: "request-1",
      studentId,
      advisorId: "bbbbbbbbbbbbbbbbbbbbbbbb",
      academicTermId: "term-1",
      status: "pending" as const,
      requestedHours: 3,
      courses: [],
      totalCost: 2400,
      currentCreditHours: 30,
      maximumTotalHours: 33,
      submittedAt: "2026-11-06T08:00:00.000Z",
    };
    const { port, createExtraCreditHoursRequest } = await start(
      "advisor",
      vi.fn(async () => created),
    );
    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...body,
        advisorId: "cccccccccccccccccccccccc",
        status: "awaiting-payment-choice",
        totalCost: 1,
      }),
    });
    expect(response.status).toBe(400);
    expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();

    const accepted = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(accepted.status).toBe(201);
    expect(await accepted.json()).toMatchObject({ status: "pending", totalCost: 2400 });
    expect(createExtraCreditHoursRequest).toHaveBeenCalledWith(
      expect.objectContaining({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", role: "advisor" }),
      body,
    );
  });

  it.each(["coordinator", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { port, createExtraCreditHoursRequest } = await start(role);
      const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(403);
      expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();
    },
  );

  it("rejects an unauthenticated caller", async () => {
    const { port, createExtraCreditHoursRequest } = await start(null);
    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(401);
    expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();
  });

  it("rejects an inactive account through the shared authentication policy", async () => {
    const { port, createExtraCreditHoursRequest } = await start("advisor", vi.fn(), false);
    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(401);
    expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();
  });

  it("rejects missing courses and non-integer hours", async () => {
    const { port, createExtraCreditHoursRequest } = await start("advisor");
    const missing = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ studentId, courseCodes: [], requestedHours: 3 }),
    });
    const fractional = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ studentId, courseCodes: ["CSEN 401"], requestedHours: 1.5 }),
    });
    expect(missing.status).toBe(400);
    expect(fractional.status).toBe(400);
    expect(createExtraCreditHoursRequest).not.toHaveBeenCalled();
  });
});
