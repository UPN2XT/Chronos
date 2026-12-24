import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../../app.js";
import { CalendarAuthorizationError } from "./service.js";
import type { CurrentAccount } from "../accounts/service.js";
import type { Auth } from "../../infrastructure/auth.js";
let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});
async function start(role: string | null, sessionId: string | null = "stable-session") {
  const service = {
    status: vi.fn(async (_user: CurrentAccount) => ({
      configured: true,
      connected: false,
      lastSyncedAt: null,
    })),
    connect: vi.fn(async (_user: CurrentAccount, _browser: string) => ({
      url: "https://accounts.google.com/authorize",
    })),
    sync: vi.fn(),
    disconnect: vi.fn(),
    callback: vi.fn(),
  };
  const user = {
    id: "self",
    role,
    name: "Fictional Student",
    email: role?.endsWith("student") ? "demo@student.chronos.example" : "demo@chronos.example",
    active: true,
  };
  const auth = {
    api: {
      getSession: vi.fn(async () =>
        role ? { user, session: sessionId ? { id: sessionId } : undefined } : null,
      ),
    },
  } as unknown as Auth;
  server = createApp(auth, { calendar: service }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    service,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/calendar/google`,
  };
}
describe("Student-only HTTP boundary", () => {
  it.each([null, "advisor", "coordinator", "administrator"])(
    "denies %s on every calendar endpoint",
    async (role) => {
      const { url, service } = await start(role);
      for (const [method, path] of [
        ["GET", "status"],
        ["GET", "callback?state=x&code=y"],
        ["POST", "connect"],
        ["POST", "sync"],
        ["POST", "disconnect"],
      ] as const) {
        expect(
          (
            await fetch(`${url}/${path}`, {
              method,
              headers: { origin: "http://localhost:5173" },
              redirect: "manual",
            })
          ).status,
        ).toBe(role ? 403 : 401);
      }
      expect(service.status).not.toHaveBeenCalled();
      expect(service.sync).not.toHaveBeenCalled();
    },
  );
  it.each(["normal-student", "advising-student"])(
    "allows %s and ignores target user parameters",
    async (role) => {
      const { url, service } = await start(role);
      expect((await fetch(`${url}/status?userId=other`)).status).toBe(200);
      expect(service.status.mock.calls[0]?.[0]).toMatchObject({ id: "self" });
      expect(
        (
          await fetch(`${url}/connect`, {
            method: "POST",
            headers: { origin: "http://localhost:5173", cookie: "session=fictional" },
          })
        ).status,
      ).toBe(200);
      expect(service.connect.mock.calls[0]?.[1]).toBe("stable-session");
    },
  );
  it("keeps the OAuth binding stable when unrelated cookies change between requests", async () => {
    const { url, service } = await start("normal-student");
    await fetch(`${url}/connect`, {
      method: "POST",
      headers: { origin: "http://localhost:5173", cookie: "session=fictional; theme=light" },
    });
    const response = await fetch(`${url}/callback?state=x&code=private-code`, {
      headers: { cookie: "theme=dark; session=fictional; other=new" },
      redirect: "manual",
    });
    expect(service.connect.mock.calls[0]?.[1]).toBe("stable-session");
    expect(service.callback).toHaveBeenCalledWith(
      expect.objectContaining({ id: "self" }),
      "stable-session",
      { state: "x", code: "private-code" },
    );
    expect(response.headers.get("location")).toBe(
      "http://localhost:5173/schedule?google=connected",
    );
  });
  it("redirects missing calendar permission as a fixed reason without provider payloads", async () => {
    const { url, service } = await start("normal-student");
    service.callback.mockRejectedValueOnce(new CalendarAuthorizationError("missing-permission"));
    const response = await fetch(`${url}/callback?state=x&code=private-code`, {
      redirect: "manual",
    });
    expect(response.headers.get("location")).toBe(
      "http://localhost:5173/schedule?google=error&reason=missing-permission",
    );
  });
  it("requires a verified session identity rather than falling back to arbitrary cookies", async () => {
    const { url, service } = await start("normal-student", null);
    const response = await fetch(`${url}/connect`, {
      method: "POST",
      headers: { origin: "http://localhost:5173", cookie: "session=untrusted" },
    });
    expect(response.status).toBe(401);
    expect(service.connect).not.toHaveBeenCalled();
  });
  it("rejects cross-origin mutations and redirects callbacks without exposing provider data", async () => {
    const { url, service } = await start("normal-student");
    for (const path of ["connect", "sync", "disconnect"])
      expect(
        (
          await fetch(`${url}/${path}`, {
            method: "POST",
            headers: { origin: "https://untrusted.example" },
          })
        ).status,
      ).toBe(403);
    service.callback.mockRejectedValueOnce(new Error("secret-provider-data"));
    const response = await fetch(`${url}/callback?state=x&code=secret-code`, {
      redirect: "manual",
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:5173/schedule?google=error&reason=provider-unavailable",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
