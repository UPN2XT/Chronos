import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { profileSchema } from "../domains/accounts/contract.js";
import { notificationPageSchema } from "../domains/notifications/contract.js";
import { Notification } from "../domains/notifications/model.js";
import { demoAdvisorNoticeNotificationTypes } from "../domains/notifications/demo-advisor-notifications.js";
import {
  studentNoticeDemoCoordinatorNoticeCount,
  studentNoticeDemoExampleCount,
} from "../domains/notifications/demo-student-notifications.js";
import {
  coordinatorNoticeAcceptedPlanNoticeCount,
  coordinatorNoticeDemoEventIds,
} from "../domains/notifications/demo-coordinator-notifications.js";
import { weeklyScheduleSchema } from "../domains/schedules/calendar-contract.js";
import { attendedYearsSchema, transcriptSchema } from "../domains/transcripts/contract.js";
import { walletSummarySchema } from "../domains/finance/contract.js";
import { WalletTransaction } from "../domains/finance/model.js";
import { mandatoryCourseCandidatesSchema } from "../domains/advising/contract.js";
import { schedulingPreferencesViewSchema } from "../domains/advising/preferences-contract.js";
import { AcademicTerm } from "../domains/terms/model.js";
import { demoTermId } from "../domains/terms/demo-terms.js";
import { createAuth, type Auth } from "./auth.js";
import { demoUsers } from "./demo-fixtures.js";
import { provisionDemoSystem } from "./demo-system.js";
import { getTaggedDemoUsers } from "./demo-users.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("demo scenario acceptance", () => {
  const databaseName = `chronos_scenarios_test_${randomUUID().replaceAll("-", "")}`;
  const password = "ScenarioTestOnly123!";
  const origin = "http://localhost:5173";
  let auth: Auth;
  let server: Server;
  let base: string;
  let entries: Awaited<ReturnType<typeof getTaggedDemoUsers>>;
  const cookies = new Map<string, string>();

  async function request(key: string, path: string, options: RequestInit = {}) {
    return fetch(`${base}/api${path}`, {
      ...options,
      headers: {
        cookie: cookies.get(key) ?? "",
        origin,
        "content-type": "application/json",
        ...options.headers,
      },
    });
  }
  async function read(key: string, path: string) {
    const response = await request(key, path);
    expect(response.status, `${key}: ${path}`).toBe(200);
    return response.json();
  }
  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-demo-scenario-test-secret-at-least-32-characters");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:4000");
    vi.stubEnv("WEB_ORIGIN", origin);
    await mongoose.connect(process.env.MONGODB_TEST_URI!, { dbName: databaseName });
    auth = createAuth(mongoose.connection, async () => {});
    await provisionDemoSystem(auth, "create", password);
    entries = await getTaggedDemoUsers(auth);
    server = createApp(auth).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener");
    base = `http://127.0.0.1:${address.port}`;
    for (const [index, { fixture, user }] of entries.entries()) {
      // Exercise real HTTP sign-in without bypassing the per-client auth throttle.
      if (index > 0 && index % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 11_000));
      const response = await request(fixture.key, "/auth/sign-in/email", {
        method: "POST",
        body: JSON.stringify({ email: user.email, password }),
      });
      expect(response.status, fixture.key).toBe(200);
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      expect(cookie).not.toBe("");
      cookies.set(fixture.key, cookie);
    }
  }, 120_000);
  afterAll(async () => {
    try {
      if (server)
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      if (mongoose.connection.readyState === 1) {
        if (
          mongoose.connection.name !== databaseName ||
          !/^chronos_scenarios_test_[a-f\d]{32}$/.test(databaseName)
        )
          throw new Error("Refusing to drop a non-test database");
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("authenticates all standard demo actors and serves matching own profiles", async () => {
    expect(entries).toHaveLength(demoUsers.length);
    for (const { fixture, user } of entries) {
      const profile = profileSchema.parse(await read(fixture.key, "/accounts/profile"));
      expect(profile).toMatchObject({ id: user.id, fullName: fixture.name, role: fixture.role });
      if (fixture.role.endsWith("student"))
        expect(profile.student?.studentId).toMatch(/^64-100\d{2}$/);
      else expect(profile.student).toBeNull();
    }
  });

  it("provides a full inbox page, mixed read states, recipient isolation and preserved rerun state", async () => {
    const key = "advising-student-2";
    const first = notificationPageSchema.parse(await read(key, "/notifications?limit=20"));
    expect(first.items).toHaveLength(20);
    expect(first.unreadCount).toBe(14);
    expect(first.items.some((item) => item.type === "graduation.plan-accepted")).toBe(true);
    expect(first.nextCursor).not.toBeNull();
    const second = notificationPageSchema.parse(
      await read(key, `/notifications?limit=20&cursor=${encodeURIComponent(first.nextCursor!)}`),
    );
    expect(second.items).toHaveLength(6);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(26);
    const unread = notificationPageSchema.parse(
      await read(key, "/notifications?filter=unread&limit=50"),
    );
    expect(unread.items).toHaveLength(14);
    expect(unread.items.every((item) => item.readAt === null)).toBe(true);
    const target = unread.items[0]!;
    expect(
      (await request("normal-student", `/notifications/${target.id}/read`, { method: "PATCH" }))
        .status,
    ).toBe(404);
    expect(
      (await request(key, `/notifications/${target.id}/read`, { method: "PATCH" })).status,
    ).toBe(200);
    const readAt = (await Notification.findById(target.id).lean())!.readAt;
    const walletRows = await WalletTransaction.find().lean();
    const editedWallet = walletRows[0]!;
    await WalletTransaction.updateOne(
      { _id: editedWallet._id },
      { $set: { "related.label": "Tester edited demo transaction label" } },
    );
    await provisionDemoSystem(auth, "create", password);
    expect((await WalletTransaction.find().lean()).map((row) => row._id.toString()).sort()).toEqual(
      walletRows.map((row) => row._id.toString()).sort(),
    );
    expect((await WalletTransaction.findById(editedWallet._id).lean())!.related.label).toBe(
      "Tester edited demo transaction label",
    );
    expect((await Notification.findById(target.id).lean())!.readAt).toEqual(readAt);
    expect((await read(key, "/notifications/unread-count")).unreadCount).toBe(13);
    // Demo advisor examples are verified in advisor-notifications-demo.integration.test.ts.
    // 24 pagination examples, the student examples and one example per
    // event type for the Coordinator.
    expect(
      await Notification.countDocuments({
        type: { $nin: [...demoAdvisorNoticeNotificationTypes] },
      }),
    ).toBe(
      demoUsers.length +
        24 +
        studentNoticeDemoExampleCount() +
        Object.keys(coordinatorNoticeDemoEventIds).length +
        studentNoticeDemoCoordinatorNoticeCount +
        coordinatorNoticeAcceptedPlanNoticeCount,
    );
  }, 30_000);

  it("exposes the schedule visibility matrix from actual demo assignments", async () => {
    const visible = [
      "normal-student",
      "advising-student-2",
      "advising-student-7",
      "advising-student-9",
      "advising-student-10",
      "advising-student-11",
    ];
    const hidden = [
      "advising-student",
      "advising-student-3",
      "advising-student-4",
      "advising-student-6",
      "advising-student-8",
      "advising-student-14",
    ];
    for (const key of visible) {
      const weekly = weeklyScheduleSchema.parse(await read(key, "/schedules/me"));
      expect(weekly.availability, key).toBe("available");
      expect(weekly.schedule!.sessions.length).toBeGreaterThan(0);
    }
    for (const key of hidden) {
      const weekly = weeklyScheduleSchema.parse(await read(key, "/schedules/me"));
      expect(weekly.availability, key).not.toBe("available");
      expect(weekly.schedule, key).toBeNull();
    }
    const unscheduled = weeklyScheduleSchema.parse(
      await read("advising-student-5", "/schedules/me"),
    );
    expect(unscheduled.availability).toBe("no-schedule");
    expect(unscheduled.schedule).toBeNull();
    const normal = weeklyScheduleSchema.parse(await read("normal-student", "/schedules/me"));
    expect(
      normal.schedule!.sessions.filter(
        (slot) => slot.courseCode === "CSEN 502" && slot.component === "lecture",
      ),
    ).toHaveLength(2);
  });

  it("submits and updates preferences over authenticated HTTP without changing the schedule", async () => {
    // This positive scenario needs an open advising window regardless of the day the suite runs.
    // Only this suite's disposable database is changed; production deadline enforcement is exercised normally.
    await AcademicTerm.updateOne(
      { _id: demoTermId },
      { $set: { advisingDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000) } },
    );
    const studentKey = "advising-student-11";
    const student = entries.find((entry) => entry.fixture.key === studentKey)!.user;
    const studentId = student.id;

    const scheduleBefore = weeklyScheduleSchema.parse(await read(studentKey, "/schedules/me"));
    expect(scheduleBefore.availability).toBe("available");
    expect(scheduleBefore.schedule!.sessions.length).toBeGreaterThan(0);
    const initial = schedulingPreferencesViewSchema.parse(
      await read(studentKey, "/advising/preferences"),
    );
    expect(initial).toMatchObject({ revision: 0, preferences: [], note: "", updatedAt: null });
    expect(initial.groups.length).toBeGreaterThan(0);

    for (const staffKey of ["advisor", "coordinator"]) {
      const empty = schedulingPreferencesViewSchema.parse(
        await read(staffKey, `/advising/students/${studentId}/preferences`),
      );
      expect(empty).toMatchObject({
        academicTerm: { id: initial.academicTerm.id },
        revision: 0,
        preferences: [],
        note: "",
        updatedAt: null,
      });
    }

    const group = initial.groups[0]!;
    const rankedPreferences = [
      { kind: "day", direction: "preferred", day: 1 },
      { kind: "day", direction: "avoided", day: 2 },
      { kind: "time", direction: "preferred", day: null, startTime: "08:30", endTime: "10:30" },
      { kind: "time", direction: "avoided", day: 3, startTime: "13:00", endTime: "15:00" },
      {
        kind: "group",
        offeringId: group.offeringId,
        component: group.component,
        groupNumber: group.groupNumber,
      },
      { kind: "day-off", day: 5 },
    ] as const;
    const submittedResponse = await request(studentKey, "/advising/preferences", {
      method: "PUT",
      body: JSON.stringify({
        academicTermId: initial.academicTerm.id,
        revision: initial.revision,
        preferences: rankedPreferences,
        note: "  Prefer compact days.  ",
      }),
    });
    expect(submittedResponse.status).toBe(200);
    const submitted = schedulingPreferencesViewSchema.parse(await submittedResponse.json());
    expect(submitted).toMatchObject({
      revision: 1,
      preferences: rankedPreferences,
      note: "Prefer compact days.",
    });
    expect(submitted.updatedAt).not.toBeNull();

    const reorderedPreferences = [...rankedPreferences].reverse();
    const updateResponse = await request(studentKey, "/advising/preferences", {
      method: "PUT",
      body: JSON.stringify({
        academicTermId: initial.academicTerm.id,
        revision: submitted.revision,
        preferences: reorderedPreferences,
        note: "Updated priority order.",
      }),
    });
    expect(updateResponse.status).toBe(200);
    const updated = schedulingPreferencesViewSchema.parse(await updateResponse.json());
    expect(updated).toMatchObject({
      revision: 2,
      preferences: reorderedPreferences,
      note: "Updated priority order.",
    });
    expect(updated.updatedAt).not.toBeNull();

    for (const staffKey of ["advisor", "coordinator"]) {
      const latest = schedulingPreferencesViewSchema.parse(
        await read(staffKey, `/advising/students/${studentId}/preferences`),
      );
      expect(latest).toMatchObject({
        academicTerm: { id: initial.academicTerm.id },
        revision: updated.revision,
        preferences: reorderedPreferences,
        note: "Updated priority order.",
        updatedAt: updated.updatedAt,
      });
    }

    expect(
      (await request("administrator", `/advising/students/${studentId}/preferences`)).status,
    ).toBe(403);
    expect(
      (await request("normal-student", `/advising/students/${studentId}/preferences`)).status,
    ).toBe(403);
    expect(
      (await request("advising-student-2", `/advising/students/${studentId}/preferences`)).status,
    ).toBe(403);

    const scheduleAfter = weeklyScheduleSchema.parse(await read(studentKey, "/schedules/me"));
    expect(scheduleAfter).toEqual(scheduleBefore);
  }, 30_000);

  it("serves the historical transcript matrix and wallets for all advising students", async () => {
    for (const { fixture } of entries.filter(
      (entry) => entry.fixture.role === "advising-student",
    )) {
      const years = attendedYearsSchema.parse(
        await read(fixture.key, "/transcripts/me/academic-years"),
      );
      if (fixture.scheduleScenario) {
        expect(years).toEqual([]);
      } else {
        expect(years).toEqual(["2025/2026", "2024/2025"]);
        const empty = transcriptSchema.parse(
          await read(fixture.key, "/transcripts/me?academicYear=2024%2F2025"),
        );
        expect(empty.courses).toEqual([]);
        const transcript = transcriptSchema.parse(
          await read(fixture.key, "/transcripts/me?academicYear=2025%2F2026"),
        );
        expect(transcript.courses.length).toBeGreaterThanOrEqual(2);
      }
      const wallet = walletSummarySchema.parse(await read(fixture.key, "/finance/wallet"));
      expect(wallet).toMatchObject({
        balance:
          fixture.key === "advising-student"
            ? 1000
            : fixture.key === "advising-student-12"
              ? 250
              : 450,
        currency: "EGP",
      });
      expect(wallet.transactions.map((row) => row.type).sort()).toEqual(
        fixture.key === "advising-student-12"
          ? ["refund-credit"]
          : ["payment-debit", "refund-credit"],
      );
    }
    expect((await request("normal-student", "/finance/wallet")).status).toBe(403);
    expect((await request("normal-student", "/transcripts/me/academic-years")).status).toBe(403);
  });

  it("supplies mandatory candidates and nonempty pending-request filters through staff APIs", async () => {
    for (const [key, expectedCodes] of [
      ["advising-student", ["CSEN 401"]],
      ["advising-student-2", ["MATH 401"]],
      ["advising-student-3", []],
      ["advising-student-4", []],
    ] as const) {
      const user = entries.find((entry) => entry.fixture.key === key)!.user;
      const result = mandatoryCourseCandidatesSchema.parse(
        await read("advisor", `/advising/students/${user.id}/mandatory-course-candidates`),
      );
      expect(
        result.candidates.map((candidate) => candidate.courseCode),
        key,
      ).toEqual(expectedCodes);
      expect(
        (
          await request(
            "normal-student",
            `/advising/students/${user.id}/mandatory-course-candidates`,
          )
        ).status,
      ).toBe(403);
    }
    const pending = (await read(
      "advisor",
      "/advising/students?pendingRequestType=mandatory-course-removal",
    )) as { id: string }[];
    expect(pending.map((student) => student.id).sort()).toEqual(
      entries
        .filter((entry) => ["advising-student", "advising-student-2"].includes(entry.fixture.key))
        .map((entry) => entry.user.id)
        .sort(),
    );
  });
});
