import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { createRoomSchema, type RoomView } from "./contract.js";
import { defaultBookingPolicy, InvalidRoomError, RoomConflictError } from "./service.js";

const input = createRoomSchema.parse({ code: "C-204", building: "C", capacity: 8 });
const room: RoomView = {
  ...input,
  id: "c31000000000000000000099",
  aliases: ["C-204"],
  revision: 1,
  bookable: false,
  reviewedAt: null,
  reviewedBy: null,
  createdAt: "2026-12-07T12:00:00.000Z",
  updatedAt: "2026-12-07T12:00:00.000Z",
  timezone: "Africa/Cairo",
};
const policy = { ...defaultBookingPolicy, revision: 0, updatedAt: null, updatedBy: null };
const user = (role: string, active = true) => ({
  id: "staff-1",
  name: "Staff",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});
const endpoints = [
  ["GET", "", undefined],
  ["POST", "", input],
  ["GET", "/discovery", undefined],
  ["GET", "/policy", undefined],
  ["PUT", "/policy", { ...defaultBookingPolicy, revision: 0 }],
  ["GET", `/${room.id}`, undefined],
  ["PATCH", `/${room.id}`, { revision: 1, active: false }],
  ["POST", `/${room.id}/review`, { revision: 1 }],
] as const;
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
async function start(sessionUser: unknown) {
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;
  const rooms = {
    listRooms: vi.fn(async () => ({ items: [room], total: 1, limit: 50, offset: 0 })),
    getRoom: vi.fn(async (): Promise<RoomView | null> => room),
    createRoom: vi.fn(async () => room),
    updateRoom: vi.fn(async (): Promise<RoomView | null> => room),
    reviewRoom: vi.fn(async (): Promise<RoomView | null> => room),
    discoverRooms: vi.fn(async () => ({ items: [], total: 0, limit: 50, offset: 0 })),
    getPolicy: vi.fn(async () => policy),
    updatePolicy: vi.fn(async () => policy),
  };
  server = createApp(auth, { rooms }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms`;
  async function send(
    method: string,
    path = "",
    body?: unknown,
    origin: string | null = "http://localhost:5173",
  ) {
    return fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  return { rooms, send };
}

describe("staff room management HTTP boundaries", () => {
  it.each(["administrator", "coordinator"])(
    "allows %s to use each staff endpoint",
    async (role) => {
      const { rooms, send } = await start(user(role));
      for (const [method, path, body] of endpoints) {
        const response = await send(method, path, body);
        expect(response.status, `${method} ${path}`).toBe(
          method === "POST" && path === "" ? 201 : 200,
        );
      }
      expect(rooms.createRoom).toHaveBeenCalledWith(input);
      expect(rooms.reviewRoom).toHaveBeenCalledWith(room.id, 1, "staff-1");
      expect(rooms.updatePolicy).toHaveBeenCalledWith(
        { ...defaultBookingPolicy, revision: 0 },
        "staff-1",
      );
    },
  );
  it.each(["normal-student", "advising-student", "advisor"])(
    "forbids %s on every staff endpoint",
    async (role) => {
      const { rooms, send } = await start(user(role));
      for (const [method, path, body] of endpoints)
        expect((await send(method, path, body)).status).toBe(403);
      for (const mock of Object.values(rooms)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each([null, user("administrator", false), user("coordinator", false)])(
    "rejects absent or inactive accounts",
    async (sessionUser) => {
      const { rooms, send } = await start(sessionUser);
      for (const [method, path, body] of endpoints)
        expect((await send(method, path, body)).status).toBe(401);
      for (const mock of Object.values(rooms)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each([null, "https://untrusted.example"])(
    "rejects writes without a trusted origin (%s)",
    async (origin) => {
      const { rooms, send } = await start(user("coordinator"));
      for (const [method, path, body] of endpoints) {
        if (method !== "GET") expect((await send(method, path, body, origin)).status).toBe(403);
      }
      for (const mock of Object.values(rooms)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it("rejects invalid bodies, malformed IDs, queries and attempts to enable booking through edit", async () => {
    const { rooms, send } = await start(user("administrator"));
    for (const [method, path, body] of [
      ["POST", "", { code: "C-204" }],
      ["POST", "", { ...input, bookable: true }],
      ["PATCH", `/${room.id}`, { revision: 1, bookable: true }],
      ["POST", `/${room.id}/review`, {}],
      ["GET", "/not-an-id", undefined],
      ["GET", "?status=unknown", undefined],
      ["GET", "/discovery?limit=101", undefined],
      ["PUT", "/policy", { ...defaultBookingPolicy, revision: 0, maxDurationMinutes: 20 }],
    ] as const)
      expect((await send(method, path, body)).status).toBe(400);
    for (const mock of Object.values(rooms)) expect(mock).not.toHaveBeenCalled();
  });
  it("returns 404 for missing records and supports pagination/archive selection", async () => {
    const { rooms, send } = await start(user("coordinator"));
    rooms.getRoom.mockResolvedValue(null);
    rooms.updateRoom.mockResolvedValue(null);
    rooms.reviewRoom.mockResolvedValue(null);
    expect((await send("GET", `/${room.id}`)).status).toBe(404);
    expect((await send("PATCH", `/${room.id}`, { revision: 1, active: false })).status).toBe(404);
    expect((await send("POST", `/${room.id}/review`, { revision: 1 })).status).toBe(404);
    expect((await send("GET", "?status=archived&offset=10&limit=5")).status).toBe(200);
    expect(rooms.listRooms).toHaveBeenCalledWith({ status: "archived", offset: 10, limit: 5 });
    expect((await send("DELETE", `/${room.id}`)).status).toBe(404);
  });
  it("maps alias/revision conflicts and incomplete review to actionable errors", async () => {
    const { rooms, send } = await start(user("administrator"));
    rooms.createRoom.mockRejectedValue(new RoomConflictError("Alias is claimed."));
    const duplicate = await send("POST", "", input);
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ message: "Alias is claimed." });
    rooms.updatePolicy.mockRejectedValue(new RoomConflictError("Reload policy."));
    expect((await send("PUT", "/policy", { ...defaultBookingPolicy, revision: 0 })).status).toBe(
      409,
    );
    rooms.reviewRoom.mockRejectedValue(new InvalidRoomError("Opening hours required."));
    expect((await send("POST", `/${room.id}/review`, { revision: 1 })).status).toBe(400);
  });
  it("declares all eight operations in the generated OpenAPI source", () => {
    const paths = generateOpenApiDocument().paths!;
    for (const [method, path] of endpoints) {
      const template = path.replace(room.id, "{roomId}");
      expect(paths[`/api/rooms${template}`]).toHaveProperty(method.toLowerCase());
    }
  });
});
