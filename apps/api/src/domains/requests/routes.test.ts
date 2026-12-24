import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { SwapDestinationError } from "./service.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

async function start(session: unknown) {
  const auth = { api: { getSession: async () => session } } as unknown as Auth;
  const service = {
    getSwapDestinations: vi.fn(),
  };
  server = createApp(auth, { requests: service as any }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    service,
    url: `http://127.0.0.1:${port}/api/requests`,
    schedulesUrl: `http://127.0.0.1:${port}/api/schedules`,
  };
}

describe("requests HTTP boundary", () => {
  it.each([
    null,
    { user: { role: "normal-student", email: "s@student.chronos.example", active: false } },
  ])("rejects missing or inactive sessions with 401", async (session) => {
    const { service, url } = await start(session);
    expect((await fetch(`${url}/swap-destinations`)).status).toBe(401);
    expect(service.getSwapDestinations).not.toHaveBeenCalled();
  });

  it("handles valid authenticated swap destinations request", async () => {
    const user = {
      id: "student-1",
      name: "Normal Student",
      email: "normal@student.chronos.example",
      role: "normal-student",
      active: true,
    };
    const { service, url, schedulesUrl } = await start({ user });
    const mockResponse = {
      student: {
        id: "student-1",
        fullName: "Normal Student",
        studentId: "64-100",
        studentType: "normal-student",
        currentGroupNumber: "1",
        registeredCourseCodes: ["CSEN 501"],
      },
      term: {
        id: "term-1",
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
        swapDeadline: "2026-10-25T22:00:00.000Z",
      },
      destinationGroups: [],
    };
    service.getSwapDestinations.mockResolvedValue(mockResponse);

    const res = await fetch(`${url}/swap-destinations`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mockResponse);
    expect(service.getSwapDestinations).toHaveBeenCalledWith(user, undefined);

    // Also verify alias /eligible-groups
    const resAlias = await fetch(`${url}/eligible-groups`);
    expect(resAlias.status).toBe(200);

    // Also verify schedules alias /schedules/swap-destinations
    const resSched = await fetch(`${schedulesUrl}/swap-destinations`);
    expect(resSched.status).toBe(200);
  });

  it("translates SwapDestinationError to appropriate HTTP status", async () => {
    const user = {
      id: "student-adv",
      name: "Advising Student",
      email: "advising@student.chronos.example",
      role: "advising-student",
      active: true,
    };
    const { service, url } = await start({ user });
    service.getSwapDestinations.mockRejectedValue(
      new SwapDestinationError(
        403,
        "Only normal students may view eligible swap destination groups.",
      ),
    );

    const res = await fetch(`${url}/swap-destinations`);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.message).toContain("Only normal students");
  });
});
