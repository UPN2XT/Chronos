import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { getChronosOperationCatalog, findAllowedOperation } from "../ai/tools/operation-catalog.js";
import { InvalidRoomError } from "./service.js";
import type { RoomAvailabilityView } from "./availability-contract.js";

const result: RoomAvailabilityView = {
  date: "2026-12-06",
  timezone: "Africa/Cairo",
  durationMinutes: 30,
  items: [],
  total: 0,
  limit: 50,
  offset: 0,
};
const user = (role: string, active = true) => ({
  id: "student-1",
  name: "Student",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
async function start(sessionUser: unknown) {
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;
  const roomAvailability = { findAvailability: vi.fn(async () => result) };
  server = createApp(auth, { roomAvailability }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    roomAvailability,
    get: (query = "date=2026-12-06") => fetch(`${base}/api/rooms/availability?${query}`),
    getStaffCatalogue: () => fetch(`${base}/api/rooms`),
  };
}
describe("student room availability API", () => {
  it.each(["normal-student", "advising-student", "advisor"])(
    "allows %s to search without granting staff catalogue access",
    async (role) => {
      const { roomAvailability, get, getStaffCatalogue } = await start(user(role));
      const response = await get();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(result);
      expect(roomAvailability.findAvailability).toHaveBeenCalledWith({
        date: "2026-12-06",
        durationMinutes: 30,
        attendance: 1,
        facilities: [],
        limit: 50,
        offset: 0,
      });
      expect((await getStaffCatalogue()).status).toBe(403);
    },
  );
  it("parses numeric filters, repeat facility parameters and pagination", async () => {
    const { roomAvailability, get } = await start(user("advising-student"));
    expect(
      (
        await get(
          "date=2026-12-06&durationMinutes=60&attendance=5&facilities=Whiteboard&facilities=Projector&limit=10&offset=2",
        )
      ).status,
    ).toBe(200);
    expect(roomAvailability.findAvailability).toHaveBeenCalledWith({
      date: "2026-12-06",
      durationMinutes: 60,
      attendance: 5,
      facilities: ["Whiteboard", "Projector"],
      limit: 10,
      offset: 2,
    });
  });
  it.each(["administrator", "coordinator"])(
    "does not enable student booking access for %s",
    async (role) => {
      const { roomAvailability, get } = await start(user(role));
      expect((await get()).status).toBe(403);
      expect(roomAvailability.findAvailability).not.toHaveBeenCalled();
    },
  );
  it.each([null, user("normal-student", false), user("advising-student", false)])(
    "requires an active authenticated student",
    async (sessionUser) => {
      const { roomAvailability, get } = await start(sessionUser);
      expect((await get()).status).toBe(401);
      expect(roomAvailability.findAvailability).not.toHaveBeenCalled();
    },
  );
  it.each([
    "",
    "date=2026-02-29",
    "date=2026-12-06&attendance=-1",
    "date=2026-12-06&durationMinutes=1.5",
    "date=2026-12-06&limit=101",
    "date=2026-12-06&organizerId=another-user",
    "date=2026-12-06&date=2026-12-07",
  ])("rejects malformed search (%s)", async (query) => {
    const { roomAvailability, get } = await start(user("normal-student"));
    expect((await get(query)).status).toBe(400);
    expect(roomAvailability.findAvailability).not.toHaveBeenCalled();
  });
  it("returns an actionable 400 for a duration incompatible with current policy", async () => {
    const { roomAvailability, get } = await start(user("normal-student"));
    roomAvailability.findAvailability.mockRejectedValue(
      new InvalidRoomError("Choose 30-minute increments."),
    );
    const response = await get("date=2026-12-06&durationMinutes=15");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Choose 30-minute increments." });
  });
  it("registers role-scoped student availability in OpenAPI and the reviewed operation catalog", () => {
    expect(generateOpenApiDocument().paths!["/api/rooms/availability"]!.get).toBeDefined();
    expect(
      getChronosOperationCatalog()
        .filter((operation) => operation.path === "/api/rooms/availability")
        .map((operation) => `${operation.method} ${operation.path}`),
    ).toEqual(["GET /api/rooms/availability"]);
    expect(
      findAllowedOperation("normal-student", "GET", "/api/rooms/availability")?.allowedRoles,
    ).toEqual(["normal-student", "advising-student", "advisor"]);
    expect(findAllowedOperation("coordinator", "GET", "/api/rooms/availability")).toBeNull();
  });
});
