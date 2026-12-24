import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CalendarConnection } from "./model.js";
import { createCalendarIntegration } from "./service.js";
import { encrypt, calendarScope } from "../../integrations/google-calendar.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("Atomic calendar persistence", () => {
  const databaseName = `chronos_calendar_test_${randomUUID().replaceAll("-", "")}`;
  const user = {
    id: "fictional",
    role: "normal-student" as const,
    email: "fictional@student.chronos.example",
    name: "Fictional Student",
  };
  beforeAll(async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_REDIRECT_URI", "http://localhost:4000/api/calendar/google/callback");
    vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", "a".repeat(64));
    await mongoose.connect(process.env.MONGODB_TEST_URI!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
    });
    await CalendarConnection.init();
  });
  afterAll(async () => {
    try {
      if (
        mongoose.connection.readyState === 1 &&
        mongoose.connection.name === databaseName &&
        /^chronos_calendar_test_[a-f\d]{32}$/.test(databaseName)
      )
        await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
      vi.unstubAllEnvs();
    }
  });
  it("serializes concurrent operations and recovers an expired lease", async () => {
    await CalendarConnection.create({ _id: user.id, refreshToken: encrypt("refresh", user.id) });
    let release!: () => void;
    let signalEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const provider = {
      revoke: vi.fn(async () => {
        signalEntered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }),
    };
    const service = createCalendarIntegration({ provider: (() => provider) as never });
    const pending = service.disconnect(user);
    await entered;
    await expect(service.connect(user, "browser")).rejects.toMatchObject({ status: 409 });
    release();
    await pending;
    expect((await CalendarConnection.findById(user.id).lean())?.refreshToken).toBeUndefined();
    await CalendarConnection.updateOne(
      { _id: user.id },
      { $set: { lock: "crashed", lockUntil: new Date(0) } },
    );
    expect((await service.connect(user, "browser")).url).toContain("accounts.google.com");
  });
  it("consumes OAuth state only once, bound to the initiating session", async () => {
    const oauth = {
      generateAuthUrl: vi.fn((options) => `https://accounts.google.com/?state=${options.state}`),
      getToken: vi.fn(async () => ({
        tokens: {
          access_token: "ephemeral-access",
          refresh_token: "refresh",
          id_token: "identity",
          scope: calendarScope,
        },
      })),
      getTokenInfo: vi.fn(async () => ({ aud: "client", scopes: [calendarScope] })),
      verifyIdToken: vi.fn(async () => ({ getPayload: () => ({ sub: "google-student" }) })),
    };
    const service = createCalendarIntegration({ oauth: () => oauth as never });
    const { url } = await service.connect(user, "cookie");
    const state = new URL(url).searchParams.get("state")!;
    await expect(
      service.callback(user, "different", { state, code: "code" }),
    ).rejects.toMatchObject({ status: 400 });
    await service.callback(user, "cookie", { state, code: "code" });
    await expect(service.callback(user, "cookie", { state, code: "code" })).rejects.toMatchObject({
      status: 400,
    });
    expect(oauth.getToken).toHaveBeenCalledTimes(1);
    const row = await CalendarConnection.findById(user.id).lean();
    expect(row?.stateHash).toBeUndefined();
    expect(row?.refreshToken).not.toBe("refresh");
  });
});
