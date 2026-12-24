import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { findAllowedOperation, getChronosOperationCatalog } from "../ai/tools/operation-catalog.js";
import { roomService } from "./service.js";
import { getStudentRoomPolicy } from "./student-policy-routes.js";

const policy = {
  incrementMinutes: 15,
  maxDurationMinutes: 90,
  advanceDays: 7,
  maxUpcomingBookings: 2,
};
let server: Server | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
async function get(role: string | null, active = true) {
  const auth = {
    api: {
      getSession: async () =>
        role
          ? {
              user: {
                id: "fictional-student",
                name: "Fictional Student",
                email: `fiction@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
                role,
                active,
              },
            }
          : null,
    },
  } as unknown as Auth;
  const read = vi.fn(async () => policy);
  server = createApp(auth, { studentRoomPolicy: read }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const response = await fetch(
    `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/booking-policy`,
  );
  return { response, read };
}
describe("student booking policy", () => {
  it.each(["normal-student", "advising-student", "advisor"])(
    "exposes current configured limits to %s",
    async (role) => {
      const { response, read } = await get(role);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(policy);
      expect(read).toHaveBeenCalledOnce();
    },
  );
  it.each(["administrator", "coordinator"])("does not grant student access to %s", async (role) => {
    const { response, read } = await get(role);
    expect(response.status).toBe(403);
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    [null, true],
    ["normal-student", false],
    ["advising-student", false],
  ] as const)("requires an active session (%s, %s)", async (role, active) => {
    const { response, read } = await get(role, active);
    expect(response.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  });
  it("whitelists limits without leaking staff audit metadata", async () => {
    vi.spyOn(roomService, "getPolicy").mockResolvedValue({
      ...policy,
      revision: 4,
      updatedAt: "2026-12-08T10:00:00.000Z",
      updatedBy: "private-staff-id",
    });
    expect(await getStudentRoomPolicy()).toEqual(policy);
  });
  it("documents the endpoint and exposes only its reviewed student and advisor roles", () => {
    expect(generateOpenApiDocument().paths!["/api/rooms/booking-policy"]!.get).toBeDefined();
    expect(
      getChronosOperationCatalog()
        .filter((operation) => operation.path === "/api/rooms/booking-policy")
        .map((operation) => `${operation.method} ${operation.path}`),
    ).toEqual(["GET /api/rooms/booking-policy"]);
    expect(
      findAllowedOperation("normal-student", "GET", "/api/rooms/booking-policy")?.allowedRoles,
    ).toEqual(["normal-student", "advising-student", "advisor"]);
    expect(findAllowedOperation("administrator", "GET", "/api/rooms/booking-policy")).toBeNull();
  });
});
