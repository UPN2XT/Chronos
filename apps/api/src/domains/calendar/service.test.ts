import { ScheduleExportError } from "../schedules/export-service.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCalendarIntegration } from "./service.js";
import { CalendarConnection } from "./model.js";
import { encrypt, decrypt, calendarScope } from "../../integrations/google-calendar.js";
import type { ProcessedSchedule } from "../schedules/calendar-contract.js";
import { buildEvents, cairoInstant } from "./events.js";

const user = {
  id: "student",
  role: "normal-student" as const,
  name: "Fictional Student",
  email: "student@student.chronos.example",
};
const schedule = {
  student: {
    id: user.id,
    fullName: user.name,
    studentId: "fictional",
    studentType: "normal-student",
  },
  availability: "available",
  schedule: {
    id: "schedule",
    revision: 1,
    kind: "standard",
    stage: "processed",
    workflow: { status: "schedule-assigned", blockingStep: null, updatedAt: null },
    groupNumber: "1",
    term: {
      id: "term",
      name: "Winter",
      academicYear: "2026/2027",
      season: "winter",
      timezone: "Africa/Cairo",
    },
    sessions: [
      {
        id: "slot",
        courseCode: "CSEN 501",
        courseName: "Database Systems",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 0,
        startTime: "09:00",
        endTime: "10:30",
        room: "Fictional room",
        instructor: "Fictional Teacher",
      },
    ],
    daysOff: [],
    blockingIssues: [],
    updatedAt: "2026-10-01T00:00:00Z",
  },
} as ProcessedSchedule;
const term = {
  teachingStartsAt: new Date("2026-10-01T00:00:00Z"),
  teachingEndsAt: new Date("2026-12-31T21:59:59Z"),
};

function fixture() {
  const row: Record<string, any> = {
    _id: user.id,
    refreshToken: encrypt("refresh-secret", user.id),
    subject: "google-student",
    calendarId: "calendar",
  };
  function matches(filter: Record<string, any>) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === "$or") return value.some((part: Record<string, any>) => matches(part));
      if (value && typeof value === "object") {
        if ("$exists" in value) return (row[key] !== undefined) === value.$exists;
        if ("$gt" in value) return row[key] > value.$gt;
        if ("$lt" in value) return row[key] < value.$lt;
      }
      return row[key] === value;
    });
  }
  function update(change: Record<string, any>) {
    Object.assign(row, change.$set);
    for (const key of Object.keys(change.$unset ?? {})) delete row[key];
  }
  const model = {
    updateOne: vi.fn(async (filter, change) => {
      if (!matches(filter)) return { matchedCount: 0 };
      update(change);
      return { matchedCount: 1 };
    }),
    findById: vi.fn(() => ({ lean: async () => ({ ...row }) })),
    findOneAndUpdate: vi.fn((filter, change) => {
      const previous = matches(filter) ? { ...row } : null;
      if (previous) update(change);
      return Object.assign(Promise.resolve(previous), { lean: async () => previous });
    }),
  };
  let existing: ReturnType<typeof buildEvents> = [];
  const provider = {
    createCalendar: vi.fn(async () => "calendar"),
    list: vi.fn(async () => [...existing]),
    put: vi.fn(async (_calendar, event) => {
      existing = [...existing.filter((item) => item.id !== event.id), event];
    }),
    remove: vi.fn(async (_calendar, id) => {
      existing = existing.filter((item) => item.id !== id);
    }),
    revoke: vi.fn(async () => {}),
  };
  const oauth = {
    generateAuthUrl: vi.fn((options) => `https://accounts.google.com/?state=${options.state}`),
    getToken: vi.fn(async () => ({
      tokens: {
        access_token: "ephemeral-access",
        refresh_token: "new-refresh",
        id_token: "identity",
        scope: `openid ${calendarScope}`,
      },
    })),
    getTokenInfo: vi.fn(async (_access: string) => ({
      aud: "client",
      scopes: [calendarScope, "openid"],
      expiry_date: Date.now() + 3600000,
    })),
    verifyIdToken: vi.fn(async () => ({ getPayload: () => ({ sub: "google-student" }) })),
  };
  const getSchedule = vi.fn(async () => structuredClone(schedule));
  const service = createCalendarIntegration({
    model: model as unknown as typeof CalendarConnection,
    provider: () => provider,
    getSchedule,
    getTerm: vi.fn(async () => term) as never,
    oauth: () => oauth as never,
  });
  return { row, provider, oauth, getSchedule, service };
}
beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("GOOGLE_REDIRECT_URI", "http://localhost:4000/api/calendar/google/callback");
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", "a".repeat(64));
});
describe("Calendar integration", () => {
  it("encrypts tokens with owner-bound authenticated encryption", () => {
    const token = encrypt("secret", "one");
    expect(token).not.toContain("secret");
    expect(decrypt(token, "one")).toBe("secret");
    expect(() => decrypt(token, "two")).toThrow();
  });
  it("uses Cairo recurring times and UTC teaching limits across DST", () => {
    const [event] = buildEvents(schedule, term);
    expect(event?.start).toEqual({ dateTime: "2026-10-04T09:00:00", timeZone: "Africa/Cairo" });
    expect(event?.recurrence).toEqual(["RRULE:FREQ=WEEKLY;UNTIL=20261231T215959Z"]);
    expect(event?.summary).toContain("CSEN 501 · Database Systems · lecture");
    expect(event?.description).toContain("Fictional Teacher");
    expect(event?.location).toBe("Fictional room");
    expect(cairoInstant("2026-10-04", "09:00").toISOString()).toBe("2026-10-04T06:00:00.000Z");
    expect(cairoInstant("2026-11-01", "09:00").toISOString()).toBe("2026-11-01T07:00:00.000Z");
    expect(
      buildEvents(schedule, { ...term, teachingEndsAt: new Date("2026-10-02T00:00:00Z") }),
    ).toEqual([]);
  });
  it.each(["normal-student", "advising-student"] as const)(
    "synchronizes %s without duplicates and removes obsolete events",
    async (role) => {
      const { service, provider, getSchedule } = fixture();
      expect(await service.sync({ ...user, role })).toMatchObject({
        created: 1,
        updated: 0,
        removed: 0,
      });
      expect(await service.sync({ ...user, role })).toMatchObject({ created: 0, updated: 1 });
      const changed = structuredClone(schedule);
      changed.schedule.sessions[0]!.room = "Updated room";
      getSchedule.mockResolvedValue(changed);
      await service.sync(user);
      expect(provider.put.mock.lastCall?.[1].location).toBe("Updated room");
      changed.schedule.sessions = [];
      expect(await service.sync(user)).toMatchObject({ removed: 1 });
    },
  );
  it("retains obsolete events after a partial failure and permits safe retries", async () => {
    const { service, provider, row } = fixture();
    provider.put.mockRejectedValueOnce(new Error("provider failure"));
    await expect(service.sync(user)).rejects.toMatchObject({ status: 502 });
    expect(provider.remove).not.toHaveBeenCalled();
    expect(row.lastSyncedAt).toBeUndefined();
    expect(await service.sync(user)).toMatchObject({ created: 1 });
    expect(row.lock).toBeUndefined();
  });
  it("does not delete old events when the schedule changes during synchronization", async () => {
    const { service, getSchedule, provider } = fixture();
    getSchedule
      .mockResolvedValueOnce(schedule)
      .mockResolvedValueOnce({ ...schedule, schedule: { ...schedule.schedule, revision: 2 } });
    await expect(service.sync(user)).rejects.toMatchObject({ status: 409 });
    expect(provider.remove).not.toHaveBeenCalled();
  });
  it("rejects parallel operations and missing connections", async () => {
    const { row, service } = fixture();
    row.lockUntil = new Date(Date.now() + 60000);
    await expect(service.sync(user)).rejects.toMatchObject({ status: 409 });
    delete row.lockUntil;
    delete row.refreshToken;
    await expect(service.sync(user)).rejects.toMatchObject({ status: 409 });
  });
  it("invalidates revoked tokens and supports disconnect", async () => {
    const { service, row, provider } = fixture();
    provider.list.mockRejectedValueOnce({ response: { status: 401 } });
    await expect(service.sync(user)).rejects.toMatchObject({ status: 409 });
    expect(row.refreshToken).toBeUndefined();
    row.refreshToken = encrypt("refresh", user.id);
    await service.disconnect(user);
    expect(provider.revoke).toHaveBeenCalled();
    expect(row.refreshToken).toBeUndefined();
    expect(row.calendarId).toBe("calendar");
  });
  it("exchanges one-use session-bound state with PKCE and stores only encrypted refresh tokens", async () => {
    const { service, oauth, row } = fixture();
    const { url } = await service.connect(user, "stable-session");
    const state = new URL(url).searchParams.get("state")!;
    expect(oauth.generateAuthUrl.mock.calls[0]?.[0]).toMatchObject({
      access_type: "offline",
      code_challenge_method: "S256",
      include_granted_scopes: true,
      scope: ["openid", "email", calendarScope],
      prompt: "consent",
    });
    await expect(
      service.callback(user, "other-session", { state, code: "code" }),
    ).rejects.toMatchObject({ status: 400 });
    await service.callback(user, "stable-session", { state, code: "code" });
    expect(decrypt(row.refreshToken, user.id)).toBe("new-refresh");
    expect(row.stateHash).toBeUndefined();
    await expect(
      service.callback(user, "stable-session", { state, code: "code" }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it("creates and persists a dedicated calendar only once", async () => {
    const { row, provider, service } = fixture();
    delete row.calendarId;
    await service.sync(user);
    await service.sync(user);
    expect(provider.createCalendar).toHaveBeenCalledTimes(1);
    expect(row.calendarId).toBe("calendar");
  });
  it("does not mutate Google when academic validation rejects the schedule", async () => {
    const { getSchedule, provider, service } = fixture();
    getSchedule.mockRejectedValue(new Error("Schedule is not processed"));
    await expect(service.sync(user)).rejects.toThrow("Schedule is not processed");
    expect(provider.list).not.toHaveBeenCalled();
    expect(provider.put).not.toHaveBeenCalled();
  });
  it("recovers a deleted calendar and retains credentials when revocation fails", async () => {
    const { row, provider, service } = fixture();
    provider.list.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(service.sync(user)).rejects.toMatchObject({ status: 409 });
    expect(row.calendarId).toBeUndefined();
    await service.sync(user);
    expect(provider.createCalendar).toHaveBeenCalledTimes(1);
    provider.revoke.mockRejectedValueOnce(new Error("Google unavailable"));
    await expect(service.disconnect(user)).rejects.toMatchObject({ status: 502 });
    expect(row.refreshToken).toBeTruthy();
  });
  it("does not abandon the dedicated calendar for an event-level 404", async () => {
    const { row, provider, service } = fixture();
    provider.put.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(service.sync(user)).rejects.toMatchObject({ status: 502 });
    expect(row.calendarId).toBe("calendar");
  });
  it("explains the processing requirement for sync without export wording", async () => {
    const { getSchedule, provider, service } = fixture();
    getSchedule.mockRejectedValue(
      new ScheduleExportError(
        409,
        "Your schedule must be validated and processed before you can download or print it.",
      ),
    );
    await expect(service.sync(user)).rejects.toMatchObject({
      status: 409,
      message:
        "Google Calendar sync requires a validated, processed schedule. Review-ready drafts cannot be synced.",
    });
    expect(provider.put).not.toHaveBeenCalled();
  });
  it.each([
    [
      "missing-permission",
      { refresh_token: "refresh", id_token: "identity", scope: calendarScope },
    ],
    ["offline-access", { id_token: "identity", scope: calendarScope }],
    ["identity-verification", { refresh_token: "refresh", scope: calendarScope }],
  ])("classifies %s without replacing a working connection", async (reason, tokens) => {
    const { service, oauth, row } = fixture();
    const original = row.refreshToken;
    oauth.getToken.mockResolvedValueOnce({
      tokens: { access_token: "ephemeral-access", ...tokens },
    } as never);
    if (reason === "missing-permission")
      oauth.getTokenInfo.mockResolvedValueOnce({
        aud: "client",
        scopes: ["openid"],
        expiry_date: Date.now() + 3600000,
      });
    const { url } = await service.connect(user, "session");
    await expect(
      service.callback(user, "session", {
        state: new URL(url).searchParams.get("state")!,
        code: "code",
      }),
    ).rejects.toMatchObject({ reason });
    expect(row.refreshToken).toBe(original);
  });
  it.each([
    ["invalid_grant", "code-expired"],
    ["invalid_client", "configuration"],
    ["server_error", "provider-unavailable"],
  ])("sanitizes token exchange failure %s", async (error, reason) => {
    const { service, oauth } = fixture();
    oauth.getToken.mockRejectedValueOnce({
      response: { data: { error, error_description: "secret-provider-payload" } },
    });
    const { url } = await service.connect(user, "session");
    await expect(
      service.callback(user, "session", {
        state: new URL(url).searchParams.get("state")!,
        code: "code",
      }),
    ).rejects.toMatchObject({ reason, message: "Google authorization could not be completed." });
  });
  it("connects on the first exchange when the token response omits scope but Google confirms Calendar access", async () => {
    const { service, oauth, row } = fixture();
    oauth.getToken.mockResolvedValueOnce({
      tokens: {
        access_token: "ephemeral-access",
        refresh_token: "first-refresh",
        id_token: "identity",
      },
    } as never);
    const { url } = await service.connect(user, "session");
    await service.callback(user, "session", {
      state: new URL(url).searchParams.get("state")!,
      code: "first-code",
    });
    expect(oauth.getToken).toHaveBeenCalledTimes(1);
    expect(oauth.getTokenInfo).toHaveBeenCalledWith("ephemeral-access");
    expect(decrypt(row.refreshToken, user.id)).toBe("first-refresh");
    expect(row.accessToken).toBeUndefined();
  });
  it("rejects an access token for another OAuth client even when the response claims Calendar scope", async () => {
    const { service, oauth } = fixture();
    oauth.getTokenInfo.mockResolvedValueOnce({
      aud: "other-client",
      scopes: [calendarScope],
      expiry_date: Date.now() + 3600000,
    });
    const { url } = await service.connect(user, "session");
    await expect(
      service.callback(user, "session", {
        state: new URL(url).searchParams.get("state")!,
        code: "code",
      }),
    ).rejects.toMatchObject({ reason: "identity-verification" });
  });
  it("rejects expired and cancelled OAuth attempts without exchanging codes", async () => {
    const { service, oauth, row } = fixture();
    let result = await service.connect(user, "browser");
    row.stateExpiresAt = new Date(0);
    await expect(
      service.callback(user, "browser", {
        state: new URL(result.url).searchParams.get("state")!,
        code: "code",
      }),
    ).rejects.toMatchObject({ status: 400 });
    result = await service.connect(user, "browser");
    await expect(
      service.callback(user, "browser", {
        state: new URL(result.url).searchParams.get("state")!,
        error: "access_denied",
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(oauth.getToken).not.toHaveBeenCalled();
  });
});
