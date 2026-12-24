import type { Server } from "node:http";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { RoomReservation } from "./occupancy-model.js";
import { createRoomStaffService } from "./staff-service.js";

const bookingId = "d71000000000000000000001",
  roomId = "d71000000000000000000002";
let mongo: MongoMemoryReplSet, server: Server | undefined;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "chronos_step7_lookup" });
  await RoomReservation.create([
    {
      _id: bookingId,
      roomId,
      roomCode: "Fiction 101",
      organizerId: "fictional-a",
      organizerName: "Fictional Student A",
      organizerEmail: "a@student.chronos.example",
      purpose: "Private A",
      startsAt: new Date("2030-01-02T08:00:00Z"),
      endsAt: new Date("2030-01-02T09:00:00Z"),
    },
    {
      _id: "d71000000000000000000003",
      roomId,
      roomCode: "Fiction 101",
      organizerId: "fictional-b",
      organizerName: "Fictional Student B",
      organizerEmail: "b@student.chronos.example",
      purpose: "Private B",
      startsAt: new Date("2030-01-02T09:00:00Z"),
      endsAt: new Date("2030-01-02T10:00:00Z"),
    },
  ]);
}, 60_000);
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
async function get(role: string, query = `reservationId=${bookingId}`, active = true) {
  const auth = {
    api: {
      getSession: async () => ({
        user: {
          id: "fictional-staff",
          role,
          active,
          email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
          name: "Fictional Staff",
        },
      }),
    },
  } as unknown as Auth;
  server = createApp(auth, {
    roomStaff: createRoomStaffService({ now: () => new Date("2030-01-01T06:00:00Z") }),
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return fetch(
    `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/staff/reservations?${query}`,
  );
}
describe("staff exact reservation conflict lookup", () => {
  it.each(["administrator", "coordinator"])(
    "finds only the requested booking for %s",
    async (role) => {
      const response = await get(role);
      expect(response.status).toBe(200);
      const page = await response.json();
      expect(page.total).toBe(1);
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        id: bookingId,
        purpose: "Private A",
        organizer: { fullName: "Fictional Student A" },
      });
      expect(JSON.stringify(page)).not.toContain("Private B");
    },
  );
  it("combines identity with existing room/status/date filters", async () => {
    const response = await get(
      "administrator",
      `reservationId=${bookingId}&roomId=${roomId}&status=cancelled&dateFrom=2030-01-02&dateTo=2030-01-02`,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).total).toBe(0);
  });
  it("normalizes hexadecimal IDs", async () => {
    const response = await get("coordinator", `reservationId=${bookingId.toUpperCase()}`);
    expect((await response.json()).items[0].id).toBe(bookingId);
  });
  it("returns an empty result for a missing booking", async () => {
    const result = await get("coordinator", "reservationId=d71000000000000000000099");
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ items: [], total: 0 });
  });
  it.each(["normal-student", "advising-student", "advisor"])(
    "keeps owner details unavailable to %s",
    async (role) => {
      const response = await get(role);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("Private A");
    },
  );
  it("rejects inactive staff", async () => {
    expect((await get("administrator", `reservationId=${bookingId}`, false)).status).toBe(401);
  });
  it.each([
    "reservationId=invalid",
    `reservationId=${bookingId}&reservationId=${bookingId}`,
    `reservationId[$ne]=${bookingId}`,
  ])("rejects malformed lookups (%s)", async (query) => {
    expect((await get("administrator", query)).status).toBe(400);
  });
  it("documents the new optional filter on the existing protected endpoint", () => {
    const op = generateOpenApiDocument().paths!["/api/rooms/staff/reservations"]!.get!;
    expect(op.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "reservationId", in: "query", required: false }),
      ]),
    );
  });
});
