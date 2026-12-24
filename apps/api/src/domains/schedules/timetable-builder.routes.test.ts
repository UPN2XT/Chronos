import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal } from "../../test-utils/local-http.js";
import { TimetableBuilderError } from "./timetable-builder-service.js";

const studentId = "507f1f77bcf86cd799439011";
const requestBody = {
  academicTermId: "507f1f77bcf86cd799439012",
  expectedRevision: 1,
  assignments: [{ courseCode: "CSEN 301", offeringRevision: 1, slotIds: ["lab"] }],
};

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

async function start(role?: string) {
  const auth = {
    api: {
      getSession: async () =>
        role
          ? {
              user: {
                id: role,
                name: "Fictional user",
                active: true,
                role,
                email: role.endsWith("student")
                  ? "student@student.chronos.example"
                  : "staff@chronos.example",
              },
            }
          : null,
    },
  } as unknown as Auth;
  const preview = vi.fn(async () => ({
    status: "blocked" as const,
    issues: ["Fictional blocker"],
  }));
  const apply = vi.fn(async () => {
    throw new TimetableBuilderError("The seat was taken.", 409);
  });
  server = createApp(auth, {
    scheduleHelpers: { previewAdvisingTimetable: preview, applyAdvisingTimetable: apply },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/api/schedules/students/${studentId}/draft-timetable-builder`;
  return { preview, apply, url };
}

function post(url: string, body: unknown, origin = "http://localhost:5173") {
  return requestLocal(url, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("timetable builder HTTP boundary", () => {
  it.each(["administrator", "advising-student", "normal-student", undefined])(
    "rejects preview and apply for %s",
    async (role) => {
      const { preview, apply, url } = await start(role);
      expect((await requestLocal(url)).status).toBe(role ? 403 : 401);
      expect((await post(url, requestBody)).status).toBe(role ? 403 : 401);
      expect(preview).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it.each(["advisor", "coordinator"])(
    "allows %s and returns actionable conflicts",
    async (role) => {
      const { preview, apply, url } = await start(role);
      const response = await requestLocal(url);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ status: "blocked" });
      expect(preview).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId);
      expect((await post(url, {})).status).toBe(400);
      expect((await post(url, requestBody, "https://untrusted.example")).status).toBe(403);
      expect(apply).not.toHaveBeenCalled();
      const conflict = await post(url, requestBody);
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({ message: "The seat was taken." });
      expect(apply).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId, requestBody);
    },
  );
});
