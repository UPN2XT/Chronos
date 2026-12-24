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

async function start(
  role: string | null,
  active = true,
  searchExtraHoursFinancialRecords = vi.fn(async () => [
    {
      requestId: "507f1f77bcf86cd799439011",
      student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
      amount: 2400,
      status: "paid" as const,
      settlementOption: "pay-now" as const,
      paymentMethod: "wallet" as const,
      settlementStatus: "settled" as const,
      transactionReference: "507f1f77bcf86cd799439012",
      deferredChargeReference: null,
      recordedAt: "2026-11-07T10:00:00.000Z",
    },
  ]),
) {
  server = createApp(authFor(role, active), {
    finance: { searchExtraHoursFinancialRecords },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, searchExtraHoursFinancialRecords };
}

describe("Extra-hours financial record search routes", () => {
  it.each(["coordinator", "administrator"])(
    "allows %s to list all financial records without search parameters",
    async (role) => {
      const { port, searchExtraHoursFinancialRecords } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([
        expect.objectContaining({ requestId: "507f1f77bcf86cd799439011" }),
      ]);
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({});
    },
  );

  it.each(["coordinator", "administrator"])(
    "allows %s to search by each identifier",
    async (role) => {
      const { port, searchExtraHoursFinancialRecords } = await start(role);
      const student = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=64-12345`,
      );
      expect(student.status).toBe(200);
      expect(await student.json()).toEqual([
        expect.objectContaining({
          requestId: "507f1f77bcf86cd799439011",
          transactionReference: "507f1f77bcf86cd799439012",
        }),
      ]);
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({ studentId: "64-12345" });

      await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?requestId=507f1f77bcf86cd799439011`,
      );
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({
        requestId: "507f1f77bcf86cd799439011",
      });

      await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?transactionReference=507f1f77bcf86cd799439012`,
      );
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({
        transactionReference: "507f1f77bcf86cd799439012",
      });

      await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?deferredChargeReference=507f1f77bcf86cd799439013`,
      );
      expect(searchExtraHoursFinancialRecords).toHaveBeenCalledWith({
        deferredChargeReference: "507f1f77bcf86cd799439013",
      });
    },
  );

  it.each(["advisor", "normal-student", "advising-student"])(
    "rejects %s from financial-record search",
    async (role) => {
      const { port, searchExtraHoursFinancialRecords } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=64-12345`,
      );
      expect(response.status).toBe(403);
      expect(searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated and inactive staff", async () => {
    const anonymous = await start(null);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${anonymous.port}/api/finance/extra-hours/financial-records?studentId=64-12345`,
        )
      ).status,
    ).toBe(401);
    expect(anonymous.searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    for (const role of ["coordinator", "administrator"] as const) {
      const inactive = await start(role, false);
      expect(
        (
          await fetch(
            `http://127.0.0.1:${inactive.port}/api/finance/extra-hours/financial-records?studentId=64-12345`,
          )
        ).status,
      ).toBe(401);
      expect(inactive.searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("rejects duplicate parameters, combined criteria and malformed values", async () => {
    const { port, searchExtraHoursFinancialRecords } = await start("coordinator");
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=64-12345&studentId=64-99999`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=64-12345&requestId=507f1f77bcf86cd799439011`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records?studentId=bad`,
        )
      ).status,
    ).toBe(400);
    expect(searchExtraHoursFinancialRecords).not.toHaveBeenCalled();
  });
});
