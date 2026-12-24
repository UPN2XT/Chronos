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

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "staff-100",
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

async function start(
  role: string | null,
  active = true,
  searchExtraHoursFinancialRecords = vi.fn(async () => []),
) {
  server = createApp(authFor(role, active), {
    finance: { searchExtraHoursFinancialRecords },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, searchExtraHoursFinancialRecords };
}

describe("Extra-hours financial record filter routes", () => {
  it.each(["coordinator", "administrator"])(
    "allows %s to filter by date, settlement option and status",
    async (role) => {
      const { port, searchExtraHoursFinancialRecords } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?dateFrom=2026-11-01&dateTo=2026-11-07&settlementOption=next-installment&status=outstanding`,
      );
      expect(response.status).toBe(200);
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({
        dateFrom: "2026-11-01",
        dateTo: "2026-11-07",
        settlementOption: "next-installment",
        status: "outstanding",
      });
    },
  );

  it("passes the awaiting-reversal filter to the search and rejects other values", async () => {
    const { port, searchExtraHoursFinancialRecords } = await start("coordinator");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?awaitingReversal=true`,
    );
    expect(response.status).toBe(200);
    expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({ awaitingReversal: "true" });

    const invalid = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?awaitingReversal=yes`,
    );
    expect(invalid.status).toBe(400);
  });

  it("composes one search identifier with filters", async () => {
    const { port, searchExtraHoursFinancialRecords } = await start("coordinator");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=64-12345&settlementOption=pay-now&status=settled&dateFrom=2026-11-01`,
    );
    expect(response.status).toBe(200);
    expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({
      studentId: "64-12345",
      settlementOption: "pay-now",
      status: "settled",
      dateFrom: "2026-11-01",
    });
  });

  it("rejects reversed dates, unsupported values and duplicate filter parameters", async () => {
    const { port, searchExtraHoursFinancialRecords } = await start("administrator");
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?dateFrom=2026-11-08&dateTo=2026-11-01`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?settlementOption=cash`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?status=pending`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?status=settled&status=outstanding`,
        )
      ).status,
    ).toBe(400);
    expect(searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
  });

  it.each(["advisor", "normal-student", "advising-student"])(
    "rejects %s from filtered financial-record search",
    async (role) => {
      const { port, searchExtraHoursFinancialRecords } = await start(role);
      expect(
        (
          await fetch(
            `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?status=settled`,
          )
        ).status,
      ).toBe(403);
      expect(searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
    },
  );
});
