import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { resetMarketplaceScanThrottle } from "./match-throttle.js";

let server: Server | undefined;
afterEach(async () => {
  await resetMarketplaceScanThrottle();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

async function start(session: unknown, marketplace: Record<string, unknown>) {
  const auth = { api: { getSession: async () => session } } as unknown as Auth;
  server = createApp(auth, {
    requests: {
      getSwapDestinations: vi.fn(),
    } as never,
    marketplace: marketplace as never,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return `http://127.0.0.1:${port}/api/requests`;
}

const student = {
  id: "student-1",
  name: "Normal Student",
  email: "normal@student.chronos.example",
  role: "normal-student",
  active: true,
};

describe("marketplace match HTTP boundary", () => {
  it("lists matches for normal students", async () => {
    const marketplace = {
      getMyMatches: vi.fn(async () => []),
    };
    const url = await start({ user: student }, marketplace);
    const response = await fetch(`${url}/marketplace/matches/mine`);
    expect(response.status).toBe(200);
    expect(marketplace.getMyMatches).toHaveBeenCalled();
  });

  it("rejects invalid match identifiers", async () => {
    const marketplace = {
      confirmMatch: vi.fn(),
    };
    const url = await start({ user: student }, marketplace);
    const response = await fetch(`${url}/marketplace/matches/bad-id/confirm`, { method: "POST" });
    expect(response.status).toBe(400);
    expect(marketplace.confirmMatch).not.toHaveBeenCalled();
  });

  it("confirms and declines with valid identifiers", async () => {
    const id = "507f1f77bcf86cd799439011";
    const marketplace = {
      confirmMatch: vi.fn(async () => ({ id, status: "AwaitingConfirmation" })),
      declineMatch: vi.fn(async () => ({ id, status: "Declined" })),
    };
    const url = await start({ user: student }, marketplace);
    expect(
      (await fetch(`${url}/marketplace/matches/${id}/confirm`, { method: "POST" })).status,
    ).toBe(200);
    expect(
      (await fetch(`${url}/marketplace/matches/${id}/decline`, { method: "POST" })).status,
    ).toBe(200);
  });

  it("accepts confirm and decline with no body or an empty JSON object", async () => {
    const id = "507f1f77bcf86cd799439011";
    const marketplace = {
      confirmMatch: vi.fn(async () => ({ id, status: "AwaitingConfirmation" })),
      declineMatch: vi.fn(async () => ({ id, status: "Declined" })),
    };
    const url = await start({ user: student }, marketplace);
    const json = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    };
    expect((await fetch(`${url}/marketplace/matches/${id}/confirm`, json)).status).toBe(200);
    expect((await fetch(`${url}/marketplace/matches/${id}/decline`, json)).status).toBe(200);
  });

  it("rejects unexpected confirm and decline body fields with 400", async () => {
    const id = "507f1f77bcf86cd799439011";
    const marketplace = { confirmMatch: vi.fn(), declineMatch: vi.fn() };
    const url = await start({ user: student }, marketplace);
    const post = (action: string, body: unknown) =>
      fetch(`${url}/marketplace/matches/${id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post("confirm", { participantId: "other" })).status).toBe(400);
    expect((await post("decline", { reason: "x" })).status).toBe(400);
    expect(marketplace.confirmMatch).not.toHaveBeenCalled();
    expect(marketplace.declineMatch).not.toHaveBeenCalled();
  });

  it("scans for the student's own term via scanForStudent when available", async () => {
    const marketplace = {
      scanForStudent: vi.fn(async () => ({ createdMatchIds: ["m1"] })),
      scanAndProposeMatches: vi.fn(),
    };
    const url = await start({ user: student }, marketplace);
    const response = await fetch(`${url}/marketplace/scan`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ createdMatchIds: ["m1"] });
    expect(marketplace.scanForStudent).toHaveBeenCalledWith(
      expect.objectContaining({ id: "student-1", role: "normal-student" }),
    );
    expect(marketplace.scanAndProposeMatches).not.toHaveBeenCalled();
  });

  it("rejects scan request bodies", async () => {
    const marketplace = { scanForStudent: vi.fn() };
    const url = await start({ user: student }, marketplace);
    const response = await fetch(`${url}/marketplace/scan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academicTermId: "507f1f77bcf86cd799439011" }),
    });
    expect(response.status).toBe(400);
    expect(marketplace.scanForStudent).not.toHaveBeenCalled();
  });

  it("forbids coordinators and advisors from triggering a scan", async () => {
    for (const role of ["coordinator", "advisor", "administrator"]) {
      const marketplace = { scanForStudent: vi.fn(), scanAndProposeMatches: vi.fn() };
      const url = await start(
        {
          user: {
            id: `${role}-1`,
            name: role,
            email: `${role}@chronos.example`,
            role,
            active: true,
          },
        },
        marketplace,
      );
      const response = await fetch(`${url}/marketplace/scan`, { method: "POST" });
      expect(response.status).toBe(403);
      expect(marketplace.scanForStudent).not.toHaveBeenCalled();
      expect(marketplace.scanAndProposeMatches).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("maps a rate-limited scan to 429 with Retry-After", async () => {
    const { MarketplaceMatchError } = await import("./match-service.js");
    const error = Object.assign(new MarketplaceMatchError(409, "Slow down."), {
      status: 429,
      retryAfterSeconds: 7,
    });
    const marketplace = {
      scanForStudent: vi.fn(async () => {
        throw error;
      }),
    };
    const url = await start({ user: student }, marketplace);
    const response = await fetch(`${url}/marketplace/scan`, { method: "POST" });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(await response.json()).toEqual({ message: "Slow down." });
  });

  it("rejects advisor oversight access", async () => {
    const marketplace = {
      getCoordinatorMatches: vi.fn(),
    };
    const url = await start(
      {
        user: {
          id: "advisor-1",
          name: "Advisor",
          email: "advisor@chronos.example",
          role: "advisor",
          active: true,
        },
      },
      marketplace,
    );
    expect((await fetch(`${url}/marketplace/oversight`)).status).toBe(403);
    expect(marketplace.getCoordinatorMatches).not.toHaveBeenCalled();
  });

  describe("coordinator oversight", () => {
    const coordinator = {
      id: "coord-1",
      name: "Coordinator",
      email: "coord@chronos.example",
      role: "coordinator",
      active: true,
    };
    const page = {
      items: [{ id: "m1" }],
      page: 1,
      pageSize: 50,
      totalItems: 1,
      totalPages: 1,
      availableTerms: [],
    };

    it("returns the paginated payload with default pagination", async () => {
      const marketplace = { getCoordinatorMatches: vi.fn(async () => page) };
      const url = await start({ user: coordinator }, marketplace);
      const response = await fetch(`${url}/marketplace/oversight?status=Executed&matchType=direct`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(page);
      expect(marketplace.getCoordinatorMatches).toHaveBeenCalledWith(
        expect.objectContaining({ role: "coordinator" }),
        { status: "Executed", matchType: "direct", page: 1, pageSize: 50 },
      );
    });

    it("passes pagination and term filters through", async () => {
      const marketplace = { getCoordinatorMatches: vi.fn(async () => page) };
      const url = await start({ user: coordinator }, marketplace);
      const term = "507f1f77bcf86cd799439011";
      const response = await fetch(
        `${url}/marketplace/oversight?academicTermId=${term}&page=2&pageSize=10`,
      );
      expect(response.status).toBe(200);
      expect(marketplace.getCoordinatorMatches).toHaveBeenCalledWith(expect.anything(), {
        academicTermId: term,
        page: 2,
        pageSize: 10,
      });
    });

    it.each([
      "unknown=1",
      "page=0",
      "pageSize=101",
      "pageSize=0",
      "page=1.5",
      "academicTermId=not-an-object-id",
      "academicTermId=",
      "status=Bogus",
      "proposedFrom=yesterday",
    ])("rejects invalid or unsupported query %s", async (query) => {
      const marketplace = { getCoordinatorMatches: vi.fn() };
      const url = await start({ user: coordinator }, marketplace);
      const response = await fetch(`${url}/marketplace/oversight?${query}`);
      expect(response.status).toBe(400);
      expect(marketplace.getCoordinatorMatches).not.toHaveBeenCalled();
    });
  });
});
