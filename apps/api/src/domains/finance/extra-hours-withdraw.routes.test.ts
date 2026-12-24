import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

const advisorId = "bbbbbbbbbbbbbbbbbbbbbbbb";
const studentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const requestId = "dddddddddddddddddddddddd";

function authFor(role: string | null, active = true) {
  const email = role?.endsWith("student")
    ? "advisor@student.chronos.example"
    : "advisor@chronos.example";
  const user = role ? { id: advisorId, name: "Advisor", email, role, active } : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(role: string | null, overrides: Record<string, unknown> = {}, active = true) {
  const listOwnExtraHoursRequests = vi.fn(async () => []);
  const withdrawExtraHoursRequest = vi.fn(async () => ({
    id: requestId,
    status: "withdrawn" as const,
    withdrawnAt: "2026-11-16T10:00:00.000Z",
  }));
  server = createApp(authFor(role, active), {
    finance: { listOwnExtraHoursRequests, withdrawExtraHoursRequest, ...overrides },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    port: (server.address() as { port: number }).port,
    listOwnExtraHoursRequests,
    withdrawExtraHoursRequest,
  };
}

describe("Advisor routes", () => {
  it("lists requests for the selected currently assigned student and withdraws by request ID", async () => {
    const { port, listOwnExtraHoursRequests, withdrawExtraHoursRequest } = await start("advisor");
    const list = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/mine?studentId=${studentId}`,
    );
    expect(list.status).toBe(200);
    expect(listOwnExtraHoursRequests).toHaveBeenCalledWith(
      expect.objectContaining({ id: advisorId, role: "advisor" }),
      studentId,
    );
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/${requestId}/withdraw`,
      { method: "POST" },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: requestId, status: "withdrawn" });
    expect(withdrawExtraHoursRequest).toHaveBeenCalledWith(
      expect.objectContaining({ id: advisorId }),
      requestId,
    );
  });

  it.each(["coordinator", "administrator", "advising-student", "normal-student"])(
    "blocks %s",
    async (role) => {
      const { port, listOwnExtraHoursRequests, withdrawExtraHoursRequest } = await start(role);
      expect(
        (
          await fetch(
            `http://127.0.0.1:${port}/api/finance/extra-hours/mine?studentId=${studentId}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/${requestId}/withdraw`, {
            method: "POST",
          })
        ).status,
      ).toBe(403);
      expect(listOwnExtraHoursRequests).not.toHaveBeenCalled();
      expect(withdrawExtraHoursRequest).not.toHaveBeenCalled();
    },
  );

  it("validates identifiers and requires an active authenticated Advisor", async () => {
    const { port, listOwnExtraHoursRequests, withdrawExtraHoursRequest } = await start("advisor");
    expect(
      (await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/mine?studentId=bad`)).status,
    ).toBe(400);
    expect(
      (
        await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/no/withdraw`, {
          method: "POST",
        })
      ).status,
    ).toBe(400);
    expect(listOwnExtraHoursRequests).not.toHaveBeenCalled();
    expect(withdrawExtraHoursRequest).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated and inactive callers", async () => {
    const anonymous = await start(null);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${anonymous.port}/api/finance/extra-hours/${requestId}/withdraw`,
          { method: "POST" },
        )
      ).status,
    ).toBe(401);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    const inactive = await start("advisor", {}, false);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${inactive.port}/api/finance/extra-hours/${requestId}/withdraw`,
          { method: "POST" },
        )
      ).status,
    ).toBe(401);
    expect(inactive.withdrawExtraHoursRequest).not.toHaveBeenCalled();
  });
});
