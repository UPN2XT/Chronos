import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryAdapter } from "better-auth/adapters/memory";
import { configureAuth } from "./auth.js";
import { createApp } from "../app.js";
import { roles } from "../domains/accounts/policy.js";
import type { Server } from "node:http";
import { provisionDemoUsers } from "./demo-users.js";
import { demoUsers } from "./demo-fixtures.js";

describe("university authentication and password recovery", () => {
  let server: Server;
  let base: string;
  let auth: ReturnType<typeof configureAuth>;
  let db: Record<string, Record<string, unknown>[]>;
  let messages: { email: string; otp: string }[];
  beforeEach(async () => {
    process.env.BETTER_AUTH_SECRET = "test-secret-for-chronos-at-least-32-characters";
    db = { user: [], account: [], session: [], verification: [], rateLimit: [] };
    messages = [];
    auth = configureAuth(
      memoryAdapter(db),
      async (value, byId) =>
        (db.user!.find((user) => user[byId ? "id" : "email"] === value) as
          | { email: string; active: boolean; role: string }
          | undefined) ?? null,
      async (email, otp) => {
        messages.push({ email, otp });
      },
    );
    server = createApp(auth).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });
  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  async function seed(
    role: (typeof roles)[number] = "advisor",
    active = true,
    email = `${role}@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  ) {
    const context = await auth.$context;
    const user = await context.internalAdapter.createUser(
      { email, name: role, emailVerified: true, role, active },
      { method: "admin" },
    );
    await context.internalAdapter.createAccount({
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: await context.password.hash("Original123!"),
    });
    return user;
  }
  function post(path: string, body: unknown) {
    return fetch(`${base}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify(body),
    });
  }
  async function login(email: string, password = "Original123!") {
    return post("/sign-in/email", { email, password });
  }
  it.each(roles)("logs in an active %s and authenticates its cookie", async (role) => {
    const user = await seed(role);
    const response = await login(user.email.toUpperCase());
    expect(response.status).toBe(200);
    const session = await fetch(`${base}/api/accounts/session`, {
      headers: {
        Cookie: response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
      },
    });
    expect(session.status).toBe(200);
    expect((await session.json()).user.role).toBe(role);
  });
  it("rejects wrong passwords, inactive accounts and role/email mismatches", async () => {
    const user = await seed();
    expect((await login(user.email, "WrongPassword!")).status).toBe(401);
    const inactive = await seed("administrator", false);
    expect((await login(inactive.email)).status).toBe(401);
    const mismatch = await seed("normal-student", true, "student@chronos.example");
    expect((await login(mismatch.email)).status).toBe(401);
  });
  it("permits legacy advisor membership but rejects explicitly removed membership", async () => {
    const user = await seed("advisor");
    const record = db.user!.find((item) => item.id === user.id)!;
    delete record.advisorMembershipActive;
    expect((await login(user.email)).status).toBe(200);
    record.advisorMembershipActive = false;
    expect((await login(user.email)).status).toBe(401);
    expect(record.active).toBe(true);
  });
  it("blocks public signup and unused OTP endpoints", async () => {
    expect((await post("/sign-up/email", {})).status).toBe(404);
    expect((await post("/sign-in/email-otp", {})).status).toBe(404);
    expect((await fetch(`${base}/api/accounts/session`)).status).toBe(401);
  });
  it("signs out, expires the cookie, and rejects replay of the revoked session", async () => {
    const user = await seed();
    const signedIn = await login(user.email);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    const response = await fetch(`${base}/api/auth/sign-out`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookie,
      },
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(response.headers.getSetCookie().some((item) => item.includes("Max-Age=0"))).toBe(true);
    expect(db.session).toHaveLength(0);
    expect(
      (await fetch(`${base}/api/accounts/session`, { headers: { Cookie: cookie } })).status,
    ).toBe(401);
  });
  it("rejects logout requests from an untrusted origin", async () => {
    const user = await seed();
    const signedIn = await login(user.email);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    const response = await fetch(`${base}/api/auth/sign-out`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://untrusted.example",
        Cookie: cookie,
      },
      body: "{}",
    });
    expect(response.status).toBe(403);
    expect(
      (await fetch(`${base}/api/accounts/session`, { headers: { Cookie: cookie } })).status,
    ).toBe(200);
  });
  it("rechecks account activity for an existing session", async () => {
    const user = await seed();
    const response = await login(user.email);
    const record = db.user!.find((item) => item.id === user.id)!;
    record.active = false;
    const session = await fetch(`${base}/api/accounts/session`, {
      headers: {
        Cookie: response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
      },
    });
    expect(session.status).toBe(401);
  });
  it("sends no mail for unknown or inactive accounts without revealing existence", async () => {
    const inactive = await seed("advisor", false);
    for (const email of [inactive.email, "unknown@chronos.example"]) {
      const response = await post("/email-otp/request-password-reset", { email });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
    }
    expect(messages).toEqual([]);
  });
  it("resets with a hashed one-use OTP, rejects replay, and revokes prior sessions", async () => {
    const user = await seed();
    const loginResponse = await login(user.email);
    const cookie = loginResponse.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    expect((await post("/email-otp/request-password-reset", { email: user.email })).status).toBe(
      200,
    );
    const otp = messages[0]!.otp;
    expect(db.verification![0]!.value).not.toContain(otp);
    const body = { email: user.email, otp, password: "Replacement123!" };
    expect((await post("/email-otp/reset-password", body)).status).toBe(200);
    expect((await post("/email-otp/reset-password", body)).status).toBe(400);
    expect((await login(user.email)).status).toBe(401);
    expect((await login(user.email, body.password)).status).toBe(200);
    expect(
      (await fetch(`${base}/api/accounts/session`, { headers: { Cookie: cookie } })).status,
    ).toBe(401);
  });
  it("rejects expired codes", async () => {
    const user = await seed();
    await post("/email-otp/request-password-reset", { email: user.email });
    db.verification![0]!.expiresAt = new Date(Date.now() - 1000);
    expect(
      (
        await post("/email-otp/reset-password", {
          email: user.email,
          otp: messages[0]!.otp,
          password: "Replacement123!",
        })
      ).status,
    ).toBe(400);
  });
  it("creates all categories once and deletes only its tagged demo accounts", async () => {
    const existing = await seed("advisor", true, "advisor@chronos.example");
    await provisionDemoUsers(auth, "create", "DemoPassword123!");
    await provisionDemoUsers(auth, "create", "DemoPassword123!");
    expect(db.user).toHaveLength(demoUsers.length);
    for (const role of roles.filter((role) => role !== "advisor")) {
      db.rateLimit = [];
      const email = `${role}@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`;
      expect((await login(email, "DemoPassword123!")).status).toBe(200);
    }
    await provisionDemoUsers(auth, "delete");
    expect(db.user).toHaveLength(1);
    expect(db.user![0]!.id).toBe(existing.id);
    expect(db.account).toHaveLength(1);
    expect(db.session).toHaveLength(0);
  }, 30_000);
  it("rate-limits by the server-set client IP and ignores spoofed forwarded headers", async () => {
    const user = await seed();
    // Exhaust the shared local bucket (window 60s / max 20) with wrong-password attempts.
    let limited = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await fetch(`${base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          // Spoofing must not create a separate bucket; app.ts overwrites this header.
          "x-chronos-client-ip": `203.0.113.${attempt}`,
          "x-forwarded-for": `198.51.100.${attempt}`,
        },
        body: JSON.stringify({ email: user.email, password: "WrongPassword!" }),
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
    db.rateLimit = [];
    expect((await login(user.email)).status).toBe(200);
  }, 30_000);

  it("limits wrong OTP guesses", async () => {
    const user = await seed();
    await post("/email-otp/request-password-reset", { email: user.email });
    const wrong = messages[0]!.otp === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 3; attempt++)
      expect(
        (
          await post("/email-otp/reset-password", {
            email: user.email,
            otp: wrong,
            password: "Replacement123!",
          })
        ).status,
      ).toBe(400);
    expect(
      (
        await post("/email-otp/reset-password", {
          email: user.email,
          otp: messages[0]!.otp,
          password: "Replacement123!",
        })
      ).status,
    ).toBe(429);
    db.rateLimit = [];
    expect(
      (
        await post("/email-otp/reset-password", {
          email: user.email,
          otp: messages[0]!.otp,
          password: "Replacement123!",
        })
      ).status,
    ).toBe(403);
  });
});
