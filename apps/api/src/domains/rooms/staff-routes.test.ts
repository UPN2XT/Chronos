import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { getChronosOperationCatalog } from "../ai/tools/operation-catalog.js";
import { RoomBookingError } from "./reservation-service.js";
import { RoomReservationConflictError } from "./timetable-protection.js";
import type { StaffReservationView, RoomBlockView } from "./staff-contract.js";

const id = "c31000000000000000000099";
const booking: StaffReservationView = {
  id,
  roomId: id,
  roomCode: "R-1",
  building: "C",
  startsAt: "2030-01-02T08:00:00.000Z",
  endsAt: "2030-01-02T09:00:00.000Z",
  purpose: "Private project",
  attendance: 4,
  status: "confirmed",
  createdAt: "2030-01-01T06:00:00.000Z",
  cancelledAt: null,
  cancelledBy: null,
  cancellationReason: null,
  timezone: "Africa/Cairo",
  organizer: { id: "student-a", fullName: "Test Student", email: "test@student.chronos.example" },
  cancelledByName: null,
  cancelledByEmail: null,
  cancelledByRole: null,
};
const block: RoomBlockView = {
  id,
  roomId: id,
  roomCode: "R-1",
  building: "C",
  startsAt: booking.startsAt,
  endsAt: booking.endsAt,
  active: true,
  status: "upcoming",
  reason: "Maintenance",
  createdAt: booking.createdAt,
  createdBy: "staff",
  createdByName: "Test Staff",
  createdByEmail: "staff@chronos.example",
  createdByRole: "coordinator",
  removedAt: null,
  removedBy: null,
  removedByName: null,
  removedByEmail: null,
  removedByRole: null,
  removalReason: null,
  timezone: "Africa/Cairo",
};
const blockInput = {
  roomId: id,
  startsAt: booking.startsAt,
  endsAt: booking.endsAt,
  reason: "Maintenance",
};
const user = (role: string, active = true) => ({
  id: "staff",
  name: "Test Staff",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});
const endpoints = [
  ["GET", "/reservations", undefined],
  ["POST", `/reservations/${id}/cancel`, { reason: "Maintenance" }],
  ["GET", "/blocks", undefined],
  ["POST", "/blocks", blockInput],
  ["POST", `/blocks/${id}/remove`, { reason: "Repairs completed" }],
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
  const roomStaff = {
    listReservations: vi.fn(async () => ({ items: [booking], total: 1, limit: 50, offset: 0 })),
    cancelReservation: vi.fn(async () => booking),
    listBlocks: vi.fn(async () => ({ items: [block], total: 1, limit: 50, offset: 0 })),
    createBlock: vi.fn(async () => block),
    removeBlock: vi.fn(async () => block),
  };
  server = createApp(auth, { roomStaff }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/staff`;
  const send = (
    method: string,
    path: string,
    body?: unknown,
    origin: string | null = "http://localhost:5173",
  ) =>
    fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { roomStaff, send };
}
describe("room staff HTTP permissions, privacy and validation", () => {
  it.each(["administrator", "coordinator"])(
    "allows active %s access to all oversight endpoints",
    async (role) => {
      const caller = user(role),
        { roomStaff, send } = await start(caller);
      for (const [method, path, body] of endpoints)
        expect((await send(method, path, body)).status).toBe(
          method === "POST" && path === "/blocks" ? 201 : 200,
        );
      expect(roomStaff.listReservations).toHaveBeenCalledWith(caller, {
        status: "all",
        limit: 50,
        offset: 0,
      });
      expect(roomStaff.listBlocks).toHaveBeenCalledWith(caller, {
        view: "all",
        limit: 50,
        offset: 0,
      });
      expect(roomStaff.cancelReservation).toHaveBeenCalledWith(caller, id, "Maintenance");
      expect(roomStaff.createBlock).toHaveBeenCalledWith(caller, blockInput);
      expect(roomStaff.removeBlock).toHaveBeenCalledWith(caller, id, "Repairs completed");
    },
  );
  it.each(["normal-student", "advising-student", "advisor"])(
    "does not expose booking identities or block reasons to %s",
    async (role) => {
      const { roomStaff, send } = await start(user(role));
      for (const [method, path, body] of endpoints) {
        const response = await send(method, path, body);
        expect(response.status).toBe(403);
        const json = JSON.stringify(await response.json());
        expect(json).not.toContain("test@student.chronos.example");
        expect(json).not.toContain("Private project");
      }
      for (const mock of Object.values(roomStaff)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each([null, user("administrator", false), user("coordinator", false)])(
    "requires an active authenticated staff account",
    async (caller) => {
      const { roomStaff, send } = await start(caller);
      for (const [method, path, body] of endpoints)
        expect((await send(method, path, body)).status).toBe(401);
      for (const mock of Object.values(roomStaff)) expect(mock).not.toHaveBeenCalled();
    },
  );
  it.each([null, "https://untrusted.example"])(
    "requires a trusted origin for staff writes (%s)",
    async (origin) => {
      const { roomStaff, send } = await start(user("coordinator"));
      for (const [method, path, body] of endpoints)
        if (method === "POST") expect((await send(method, path, body, origin)).status).toBe(403);
      expect(roomStaff.createBlock).not.toHaveBeenCalled();
      expect(roomStaff.cancelReservation).not.toHaveBeenCalled();
      expect(roomStaff.removeBlock).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["POST", `/reservations/${id}/cancel`, {}],
    ["POST", `/reservations/${id}/cancel`, { reason: " " }],
    ["POST", `/blocks/${id}/remove`, {}],
    ["POST", "/blocks", { ...blockInput, endsAt: blockInput.startsAt }],
    ["POST", "/blocks", { ...blockInput, createdBy: "forged-staff" }],
    ["POST", "/blocks", { ...blockInput, roomId: "bad" }],
    ["POST", "/blocks/bad/remove", { reason: "Reason" }],
    ["GET", "/reservations?dateFrom=2030-01-03&dateTo=2030-01-02", undefined],
    ["GET", "/blocks?dateFrom=2026-02-29", undefined],
    ["GET", "/reservations?status=invalid", undefined],
    ["GET", "/blocks?limit=101", undefined],
    ["GET", "/blocks?view=invalid", undefined],
  ] as const)("rejects invalid staff requests (%s %s)", async (method, path, body) => {
    const { roomStaff, send } = await start(user("administrator"));
    expect((await send(method, path, body)).status).toBe(400);
    for (const mock of Object.values(roomStaff)) expect(mock).not.toHaveBeenCalled();
  });
  it("parses reservation filters, owner and pagination", async () => {
    const { roomStaff, send } = await start(user("coordinator"));
    expect(
      (
        await send(
          "GET",
          `/reservations?roomId=${id}&organizerId=student-a&status=cancelled&dateFrom=2030-01-01&dateTo=2030-01-03&limit=5&offset=2`,
        )
      ).status,
    ).toBe(200);
    expect(roomStaff.listReservations).toHaveBeenCalledWith(user("coordinator"), {
      roomId: id,
      organizerId: "student-a",
      status: "cancelled",
      dateFrom: "2030-01-01",
      dateTo: "2030-01-03",
      limit: 5,
      offset: 2,
    });
  });
  it("returns actionable booking conflicts with no automatic cancellation", async () => {
    const { roomStaff, send } = await start(user("coordinator"));
    const conflicts = [
      {
        reservationId: id,
        roomId: id,
        roomCode: "R-1",
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
      },
    ];
    roomStaff.createBlock.mockRejectedValue(new RoomReservationConflictError(conflicts));
    const response = await send("POST", "/blocks", blockInput);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ conflicts });
    expect(roomStaff.cancelReservation).not.toHaveBeenCalled();
  });
  it.each([404, 409] as const)(
    "maps service %s errors without returning success",
    async (status) => {
      const { roomStaff, send } = await start(user("coordinator"));
      roomStaff.cancelReservation.mockRejectedValue(
        new RoomBookingError(status, "Reservation cannot be cancelled."),
      );
      const response = await send("POST", `/reservations/${id}/cancel`, { reason: "Reason" });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ message: "Reservation cannot be cancelled." });
    },
  );
  it("registers the five reviewed staff operations with staff-only scope", () => {
    const paths = generateOpenApiDocument().paths!;
    expect(paths["/api/rooms/staff/reservations"]!.get).toBeDefined();
    expect(paths["/api/rooms/staff/reservations/{reservationId}/cancel"]!.post).toBeDefined();
    expect(paths["/api/rooms/staff/blocks"]!.get).toBeDefined();
    expect(paths["/api/rooms/staff/blocks"]!.post).toBeDefined();
    expect(paths["/api/rooms/staff/blocks/{blockId}/remove"]!.post).toBeDefined();
    const operations = getChronosOperationCatalog().filter((operation) =>
      operation.path.startsWith("/api/rooms/staff/"),
    );
    expect(operations.map((operation) => `${operation.method} ${operation.path}`).sort()).toEqual([
      "GET /api/rooms/staff/blocks",
      "GET /api/rooms/staff/reservations",
      "POST /api/rooms/staff/blocks",
      "POST /api/rooms/staff/blocks/{blockId}/remove",
      "POST /api/rooms/staff/reservations/{reservationId}/cancel",
    ]);
    expect(
      operations.every(
        (operation) =>
          JSON.stringify(operation.allowedRoles) ===
          JSON.stringify(["coordinator", "administrator"]),
      ),
    ).toBe(true);
  });
});
