import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

describe("Wallet authorization", () => {
  it("allows an advising student to view only their own wallet", async () => {
    const user = {
      id: "student-1",
      name: "Advising Student",
      email: "advising@student.chronos.example",
      role: "advising-student" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const getOwnWallet = vi.fn(async () => ({
      balance: 450,
      currency: "EGP" as const,
      transactions: [
        {
          id: "txn-2",
          type: "payment-debit" as const,
          amount: 750,
          occurredAt: "2026-10-02T11:15:00.000Z",
          related: { type: "payment" as const, id: "PAY-1", label: "Wallet payment" },
          resultingBalance: 450,
        },
      ],
    }));

    server = createApp(auth, { finance: { getOwnWallet } }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/finance/wallet`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      balance: 450,
      currency: "EGP",
      transactions: [
        {
          id: "txn-2",
          type: "payment-debit",
          amount: 750,
          occurredAt: "2026-10-02T11:15:00.000Z",
          related: { type: "payment", id: "PAY-1", label: "Wallet payment" },
          resultingBalance: 450,
        },
      ],
    });
    expect(getOwnWallet).toHaveBeenCalledWith("student-1");
  });

  it.each(["normal-student", "advisor", "coordinator", "administrator"] as const)(
    "forbids %s from viewing a wallet",
    async (role) => {
      const user = {
        id: "user-1",
        name: "Wrong Role",
        email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
        role,
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const getOwnWallet = vi.fn();

      server = createApp(auth, { finance: { getOwnWallet } }).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };

      const response = await fetch(`http://127.0.0.1:${address.port}/api/finance/wallet`);

      expect(response.status).toBe(403);
      expect(getOwnWallet).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated wallet requests", async () => {
    const auth = { api: { getSession: async () => null } } as unknown as Auth;
    const getOwnWallet = vi.fn();

    server = createApp(auth, { finance: { getOwnWallet } }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };

    const response = await fetch(`http://127.0.0.1:${address.port}/api/finance/wallet`);

    expect(response.status).toBe(401);
    expect(getOwnWallet).not.toHaveBeenCalled();
  });
});

describe("Deferred installment confirmation", () => {
  it("allows an advising student to list and confirm their approved request", async () => {
    const user = {
      id: "student-92",
      name: "Student",
      email: "s@student.chronos.example",
      role: "advising-student" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const getApprovedExtraHours = vi.fn(async () => []);
    const confirmDeferredExtraHours = vi.fn(async () => ({
      requestId: "aaaaaaaaaaaaaaaaaaaaaaaa",
      chargeId: "bbbbbbbbbbbbbbbbbbbbbbbb",
      installmentId: "cccccccccccccccccccccccc",
      installmentDueAt: "2026-12-15T00:00:00.000Z",
      amount: 1200,
      confirmedAt: "2026-10-31T10:00:00.000Z",
      activatedCourses: ["CSEN 501"],
    }));
    server = createApp(auth, {
      finance: { getApprovedExtraHours, confirmDeferredExtraHours },
    }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address() as { port: number };
    const listResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/finance/extra-hours/approved`,
    );
    const confirmResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/finance/extra-hours/aaaaaaaaaaaaaaaaaaaaaaaa/defer`,
      { method: "POST" },
    );
    expect(listResponse.status).toBe(200);
    expect(await confirmResponse.json()).toMatchObject({
      amount: 1200,
      activatedCourses: ["CSEN 501"],
    });
    expect(confirmDeferredExtraHours).toHaveBeenCalledWith(
      "student-92",
      "aaaaaaaaaaaaaaaaaaaaaaaa",
    );
  });

  it.each(["normal-student", "advisor", "coordinator", "administrator"] as const)(
    "forbids %s from confirming a deferred amount",
    async (role) => {
      const user = {
        id: "user-92",
        name: "Wrong Role",
        email: `user@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
        role,
        active: true,
      };
      const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
      const confirmDeferredExtraHours = vi.fn();
      server = createApp(auth, { finance: { confirmDeferredExtraHours } }).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/finance/extra-hours/aaaaaaaaaaaaaaaaaaaaaaaa/defer`,
        { method: "POST" },
      );
      expect(response.status).toBe(403);
      expect(confirmDeferredExtraHours).not.toHaveBeenCalled();
    },
  );
});
