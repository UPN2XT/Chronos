import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { getChronosOperationCatalog } from "../ai/tools/operation-catalog.js";
import { RoomBookingError } from "./reservation-service.js";
import { RoomReservationConflictError } from "./timetable-protection.js";
import type { ReservationView } from "./reservation-contract.js";

const id = "c31000000000000000000099";
const body = {
  roomId: id,
  startsAt: "2030-01-02T08:00:00Z",
  endsAt: "2030-01-02T09:00:00Z",
  purpose: "Project meeting",
  attendance: 4,
  requestKey: randomUUID(),
};
const reservation: ReservationView = {
  id,
  roomId: id,
  roomCode: "C-204",
  building: "C",
  startsAt: "2030-01-02T08:00:00.000Z",
  endsAt: "2030-01-02T09:00:00.000Z",
  purpose: body.purpose,
  attendance: 4,
  status: "confirmed",
  createdAt: "2030-01-01T06:00:00.000Z",
  cancelledAt: null,
  cancelledBy: null,
  cancellationReason: null,
  timezone: "Africa/Cairo",
};
const user = (role: string, active = true) => ({
  id: "caller",
  name: "Caller",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});
const endpoints = [
  ["POST", "/rooms/reservations", body],
  ["GET", "/rooms/reservations", undefined],
  ["POST", `/rooms/reservations/${id}/cancel`, {}],
] as const;
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
async function start(sessionUser: unknown, extras: Parameters<typeof createApp>[1] = {}) {
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;
  const roomReservations = {
    createReservation: vi.fn(async () => ({ reservation, created: true })),
    listOwn: vi.fn(async () => ({ items: [reservation], total: 1, limit: 50, offset: 0 })),
    cancelOwn: vi.fn(async () => ({ ...reservation, status: "cancelled" as const })),
  };
  server = createApp(auth, { roomReservations, ...extras }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const send = (
    method: string,
    path: string,
    payload?: unknown,
    origin: string | null = "http://localhost:5173",
  ) =>
    fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
  return { roomReservations, send };
}
describe("student reservation HTTP contract", () => {
  it.each(["normal-student", "advising-student", "advisor"])(
    "allows %s to create, list and cancel own reservations",
    async (role) => {
      const caller = user(role),
        { roomReservations, send } = await start(caller);
      for (const [method, path, payload] of endpoints)
        expect((await send(method, path, payload)).status).toBe(
          method === "POST" && path === "/rooms/reservations" ? 201 : 200,
        );
      expect(roomReservations.createReservation).toHaveBeenCalledWith(caller, body);
      expect(roomReservations.listOwn).toHaveBeenCalledWith(caller, {
        view: "upcoming",
        limit: 50,
        offset: 0,
      });
      expect(roomReservations.cancelOwn).toHaveBeenCalledWith(caller, id, undefined);
    },
  );
  it("returns 200 for an idempotent creation replay", async () => {
    const { roomReservations, send } = await start(user("normal-student"));
    roomReservations.createReservation.mockResolvedValue({ reservation, created: false });
    const response = await send("POST", "/rooms/reservations", body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(reservation);
  });
  it.each([null, user("normal-student", false), user("advising-student", false)])(
    "requires an active authenticated student",
    async (caller) => {
      const { roomReservations, send } = await start(caller);
      for (const [method, path, payload] of endpoints)
        expect((await send(method, path, payload)).status).toBe(401);
      for (const mock of Object.values(roomReservations)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each(["coordinator", "administrator"])(
    "does not grant student reservation access to %s",
    async (role) => {
      const { roomReservations, send } = await start(user(role));
      for (const [method, path, payload] of endpoints)
        expect((await send(method, path, payload)).status).toBe(403);
      for (const mock of Object.values(roomReservations)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each([null, "https://untrusted.example"])(
    "requires a trusted origin on both writes (%s)",
    async (origin) => {
      const { roomReservations, send } = await start(user("normal-student"));
      for (const [method, path, payload] of endpoints)
        if (method === "POST") expect((await send(method, path, payload, origin)).status).toBe(403);
      expect(roomReservations.createReservation).not.toHaveBeenCalled();
      expect(roomReservations.cancelOwn).not.toHaveBeenCalled();
    },
  );
  it.each([
    { ...body, organizerId: "someone-else" },
    { ...body, requestKey: "not-a-uuid" },
    { ...body, attendance: 0 },
    { ...body, purpose: " " },
    { ...body, roomId: "invalid" },
    { ...body, endsAt: body.startsAt },
    { ...body, startsAt: "invalid" },
    { ...body, attendance: 1.5 },
  ])("rejects malformed creation without invoking the service (%j)", async (invalid) => {
    const { roomReservations, send } = await start(user("normal-student"));
    expect((await send("POST", "/rooms/reservations", invalid)).status).toBe(400);
    expect(roomReservations.createReservation).not.toHaveBeenCalled();
  });
  it("validates list filters and cancellation input", async () => {
    const { roomReservations, send } = await start(user("normal-student"));
    expect((await send("GET", "/rooms/reservations?view=history&limit=5&offset=2")).status).toBe(
      200,
    );
    expect(roomReservations.listOwn).toHaveBeenCalledWith(user("normal-student"), {
      view: "history",
      limit: 5,
      offset: 2,
    });
    expect((await send("GET", "/rooms/reservations?organizerId=other")).status).toBe(400);
    expect((await send("GET", "/rooms/reservations?view=invalid")).status).toBe(400);
    expect((await send("GET", "/rooms/reservations?reservationId=bad")).status).toBe(400);
    expect((await send("GET", `/rooms/reservations?view=all&reservationId=${id}`)).status).toBe(
      200,
    );
    expect(roomReservations.listOwn).toHaveBeenLastCalledWith(
      user("normal-student"),
      expect.objectContaining({ reservationId: id, view: "all" }),
    );
    expect((await send("POST", "/rooms/reservations/bad/cancel", {})).status).toBe(400);
    expect((await send("POST", `/rooms/reservations/${id}/cancel`, { reason: " " })).status).toBe(
      400,
    );
    expect(roomReservations.cancelOwn).not.toHaveBeenCalled();
  });
  it.each([400, 404, 409] as const)(
    "returns an actionable %s without disclosing another booking",
    async (status) => {
      const { roomReservations, send } = await start(user("normal-student"));
      roomReservations.createReservation.mockRejectedValue(
        new RoomBookingError(status, "Choose another interval."),
      );
      const response = await send("POST", "/rooms/reservations", body);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ message: "Choose another interval." });
    },
  );
  it("returns staff timetable conflicts as a documented 409", async () => {
    const conflicts = [
      {
        reservationId: id,
        roomId: id,
        roomCode: "C-204",
        startsAt: reservation.startsAt,
        endsAt: reservation.endsAt,
      },
    ];
    const terms = {
      createTerm: vi.fn(async () => {
        throw new Error("unused");
      }),
      listTerms: vi.fn(async () => []),
      updateTerm: vi.fn(async () => {
        throw new RoomReservationConflictError(conflicts);
      }),
    };
    const { send } = await start(user("administrator"), { terms });
    const response = await send("PATCH", `/terms/${id}`, {
      teachingStartsAt: "2030-01-01T00:00:00Z",
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ conflicts });
  });
  it("registers all three role-scoped reservation operations for confirmed assistant execution", () => {
    const paths = generateOpenApiDocument().paths!;
    expect(paths["/api/rooms/reservations"]!.post!.responses).toHaveProperty("201");
    expect(paths["/api/rooms/reservations"]!.post!.responses).toHaveProperty("200");
    expect(paths["/api/rooms/reservations"]!.get).toBeDefined();
    expect(paths["/api/rooms/reservations/{reservationId}/cancel"]!.post).toBeDefined();
    const operations = getChronosOperationCatalog().filter((operation) =>
      operation.path.startsWith("/api/rooms/reservations"),
    );
    expect(operations.map((operation) => `${operation.method} ${operation.path}`).sort()).toEqual([
      "GET /api/rooms/reservations",
      "POST /api/rooms/reservations",
      "POST /api/rooms/reservations/{reservationId}/cancel",
    ]);
    expect(
      operations.every(
        (operation) =>
          JSON.stringify(operation.allowedRoles) ===
          JSON.stringify(["normal-student", "advising-student", "advisor"]),
      ),
    ).toBe(true);
    expect(
      operations
        .filter((operation) => operation.method !== "GET")
        .every((operation) => operation.mutatesData),
    ).toBe(true);
  });
});
