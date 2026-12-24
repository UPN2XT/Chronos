import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
const advisorId = "aaaaaaaaaaaaaaaaaaaaaaaa";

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
  const searchExtraHoursByStudentId = vi.fn(async () => []);
  const listRequestingAdvisors = vi.fn(async () => [
    { id: advisorId, fullName: "Historical Advisor" },
  ]);
  server = createApp(authFor(role, active), {
    finance: { searchExtraHoursByStudentId, listRequestingAdvisors },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, searchExtraHoursByStudentId, listRequestingAdvisors };
}

describe("Extra-hours filter route", () => {
  it("passes every active filter to the read-only search", async () => {
    const { port, searchExtraHoursByStudentId } = await start("coordinator");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=64-12345&advisorId=${advisorId}&decision=approved&settlementOption=next-installment&settlementStatus=outstanding`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    expect(searchExtraHoursByStudentId).toHaveBeenCalledWith("64-12345", {
      advisorId,
      decision: "approved",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
    });
  });

  it("returns requesting Advisors for the searched student without changing records", async () => {
    const { port, listRequestingAdvisors, searchExtraHoursByStudentId } =
      await start("coordinator");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/advisors?studentId=64-12345`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: advisorId, fullName: "Historical Advisor" }]);
    expect(listRequestingAdvisors).toHaveBeenCalledWith("64-12345");
    expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
  });

  it.each(["advisor", "administrator", "normal-student", "advising-student"])(
    "rejects %s",
    async (role) => {
      const { port, searchExtraHoursByStudentId, listRequestingAdvisors } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=64-12345&decision=pending`,
      );
      const advisors = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/advisors?studentId=64-12345`,
      );
      expect(response.status).toBe(403);
      expect(advisors.status).toBe(403);
      expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();
      expect(listRequestingAdvisors).not.toHaveBeenCalled();
    },
  );

  it("rejects an unauthenticated caller and an inactive Coordinator", async () => {
    const anonymous = await start(null);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${anonymous.port}/api/finance/extra-hours?studentId=64-12345&decision=pending`,
        )
      ).status,
    ).toBe(401);
    expect(anonymous.searchExtraHoursByStudentId).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    const inactive = await start("coordinator", false);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${inactive.port}/api/finance/extra-hours?studentId=64-12345&decision=pending`,
        )
      ).status,
    ).toBe(401);
    expect(inactive.searchExtraHoursByStudentId).not.toHaveBeenCalled();
  });

  it("rejects unsupported filter values, a malformed Advisor id, and repeated parameters", async () => {
    const { port, searchExtraHoursByStudentId } = await start("coordinator");
    const cases = [
      "/api/finance/extra-hours?studentId=64-12345&decision=declined",
      "/api/finance/extra-hours?studentId=64-12345&settlementOption=awaiting-payment-choice",
      "/api/finance/extra-hours?studentId=64-12345&settlementOption=deferred",
      "/api/finance/extra-hours?studentId=64-12345&settlementStatus=refunded",
      "/api/finance/extra-hours?studentId=64-12345&advisorId=not-an-id",
      "/api/finance/extra-hours?studentId=64-12345&decision=pending&decision=approved",
      `/api/finance/extra-hours?studentId=64-12345&advisorId=${advisorId}&advisorId=${advisorId}`,
      "/api/finance/extra-hours?studentId=64-12345&settlementOption=next-installment&settlementOption=next-installment",
      "/api/finance/extra-hours?studentId=64-12345&settlementStatus=outstanding&settlementStatus=settled",
    ];
    for (const path of cases) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(response.status).toBe(400);
    }
    expect(searchExtraHoursByStudentId).not.toHaveBeenCalled();

    const accepted = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=64-12345&decision=rejected`,
    );
    expect(accepted.status).toBe(200);
    expect(searchExtraHoursByStudentId).toHaveBeenCalledWith("64-12345", { decision: "rejected" });

    const payNow = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours?studentId=64-12345&settlementOption=pay-now`,
    );
    expect(payNow.status).toBe(200);
    expect(searchExtraHoursByStudentId).toHaveBeenLastCalledWith("64-12345", {
      settlementOption: "pay-now",
    });
  });
});
