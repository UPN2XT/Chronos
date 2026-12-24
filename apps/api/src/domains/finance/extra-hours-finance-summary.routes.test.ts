import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import type { ExtraHoursFinanceSummaryResponse } from "./contract.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "staff-99",
        name: "Staff",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

const fixtureResponse: ExtraHoursFinanceSummaryResponse = {
  terms: [
    {
      id: "c31000000000000000000001",
      name: "Winter 2026",
      academicYear: "2025/2026",
      season: "winter",
    },
  ],
  selectedTermId: "c31000000000000000000001",
  summary: {
    termId: "c31000000000000000000001",
    billedTotal: 2400,
    collected: { wallet: 2400, gateway: 0, viaInstallment: 0 },
    outstandingDeferred: { students: 0, amount: 0 },
    refunded: { count: 0, amount: 0 },
    chargeCancelled: { count: 0, amount: 0 },
    failedGatewayAttempts: { count: 0, attemptedAmount: 0 },
    awaitingSettlement: { requests: 0, amount: 0 },
    aging: [
      { bucket: "overdue", students: 0, amount: 0 },
      { bucket: "within-30-days", students: 0, amount: 0 },
      { bucket: "days-31-60", students: 0, amount: 0 },
      { bucket: "beyond-60-days", students: 0, amount: 0 },
    ],
    repeatDeferrers: [],
  },
};

async function start(
  role: string | null,
  active = true,
  getExtraHoursFinanceSummary = vi.fn(async () => fixtureResponse),
) {
  server = createApp(authFor(role, active), {
    finance: { getExtraHoursFinanceSummary },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, getExtraHoursFinanceSummary };
}

describe("extra-hours finance summary routes", () => {
  it.each(["coordinator", "administrator"])(
    "allows %s to load the default-term summary without a term id",
    async (role) => {
      const { port, getExtraHoursFinanceSummary } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/finance-summary`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(fixtureResponse);
      expect(getExtraHoursFinanceSummary).toHaveBeenCalledWith(undefined);
    },
  );

  it.each(["coordinator", "administrator"])(
    "passes an explicit academic term id through to the summary service",
    async (role) => {
      const { port, getExtraHoursFinanceSummary } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/finance-summary?termId=c31000000000000000000001`,
      );
      expect(response.status).toBe(200);
      expect(getExtraHoursFinanceSummary).toHaveBeenCalledWith("c31000000000000000000001");
    },
  );

  it.each(["advisor", "normal-student", "advising-student"])(
    "rejects %s from the finance summary",
    async (role) => {
      const { port, getExtraHoursFinanceSummary } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/finance-summary`,
      );
      expect(response.status).toBe(403);
      expect(getExtraHoursFinanceSummary).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated and inactive staff", async () => {
    const anonymous = await start(null);
    expect(
      (await fetch(`http://127.0.0.1:${anonymous.port}/api/finance/extra-hours/finance-summary`))
        .status,
    ).toBe(401);
    expect(anonymous.getExtraHoursFinanceSummary).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    for (const role of ["coordinator", "administrator"] as const) {
      const inactive = await start(role, false);
      expect(
        (await fetch(`http://127.0.0.1:${inactive.port}/api/finance/extra-hours/finance-summary`))
          .status,
      ).toBe(401);
      expect(inactive.getExtraHoursFinanceSummary).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("rejects malformed term ids and unknown query parameters", async () => {
    const { port, getExtraHoursFinanceSummary } = await start("coordinator");
    const invalid = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/finance-summary?termId=not-an-object-id`,
    );
    expect(invalid.status).toBe(400);
    expect(getExtraHoursFinanceSummary).not.toHaveBeenCalled();

    const unknown = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/finance-summary?season=winter`,
    );
    expect(unknown.status).toBe(400);
  });
});
