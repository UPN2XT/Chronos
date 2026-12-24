import type { Server } from "node:http";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { Room } from "./model.js";
import { roomService } from "./service.js";
import { getRoomFacilities, mergeRoomFacilities } from "./facilities-service.js";
import { CourseOffering } from "../offerings/model.js";
import { createRoomAvailabilityService } from "./availability-service.js";
import { roomAvailabilityQuerySchema } from "./availability-contract.js";
import { generateOpenApiDocument } from "../../openapi.js";
import { findAllowedOperation, getChronosOperationCatalog } from "../ai/tools/operation-catalog.js";

let mongo: MongoMemoryReplSet, server: Server | undefined;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "chronos_rooms_facilities_search" });
  await Promise.all([Room.init(), CourseOffering.init()]);
  for (let i = 0; i < 13; i++)
    await Room.create({
      code: `Fiction ${String(i).padStart(2, "0")}`,
      building: i === 12 ? "Learning Centre" : "North",
      capacity: 8,
      aliases: [`Fiction ${i}`, ...(i === 12 ? [" C1.101 [Lab] "] : [])],
      aliasKeys: [`fiction ${i}`],
      facilities: i === 12 ? [" whiteboard ", "Legacy scanner"] : ["Whiteboard", "Projector"],
      active: i !== 11,
      bookable: true,
      reviewedAt: new Date(),
      reviewedBy: "staff",
      openingHours: Array.from({ length: 7 }, (_, day) => ({
        day,
        startTime: "08:00",
        endTime: "18:00",
      })),
    });
  await CourseOffering.create({
    academicTermId: "f11000000000000000000001",
    courseCode: "FICTION 101",
    slots: [
      {
        id: "a",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 1,
        startTime: "08:00",
        endTime: "09:00",
        room: "Unmapped [Lab]",
        maximumCapacity: 8,
      },
      {
        id: "b",
        component: "lecture",
        groupNumber: "2",
        sessionNumber: 1,
        day: 1,
        startTime: "09:00",
        endTime: "10:00",
        room: "Another room",
        maximumCapacity: 8,
      },
    ],
  });
}, 60_000);
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
async function http(role: string | null, path: string, active = true) {
  const auth = {
    api: {
      getSession: async () =>
        role
          ? {
              user: {
                id: "fictional-reader",
                name: "Fictional Reader",
                role,
                active,
                email: `reader@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
              },
            }
          : null,
    },
  } as unknown as Auth;
  server = createApp(auth).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms${path}`);
}
describe("shared facilities and searchable room catalogue", () => {
  it("merges canonical choices with legacy facilities without rewriting records", async () => {
    expect(mergeRoomFacilities([" whiteboard ", "WHITEBOARD", "", " Legacy scanner "])).toContain(
      "Legacy scanner",
    );
    const { options } = await getRoomFacilities();
    expect(options.filter((value) => value.toLowerCase() === "whiteboard")).toEqual(["Whiteboard"]);
    expect(options).toContain("Legacy scanner");
    expect((await Room.findOne({ code: "Fiction 12" }).lean())!.facilities).toContain(
      " whiteboard ",
    );
  });
  it.each(["normal-student", "advising-student", "advisor", "administrator", "coordinator"])(
    "exposes only facility choices to active %s",
    async (role) => {
      const response = await http(role, "/facilities");
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(Object.keys(data)).toEqual(["options"]);
      expect(data.options).toContain("Projector");
      expect(JSON.stringify(data)).not.toContain("Learning Centre");
    },
  );
  it.each([null, "inactive"])("rejects missing/inactive access (%s)", async (mode) => {
    expect((await http(mode ? "advisor" : null, "/facilities", false)).status).toBe(401);
  });
  it("searches building and aliases literally before counting and pagination", async () => {
    for (const q of ["learning", "[lab]", "c1.101", "Fiction 12"]) {
      const page = await roomService.listRooms({ status: "active", limit: 1, offset: 0, q });
      expect(page.total).toBe(1);
      expect(page.items[0]!.code).toBe("Fiction 12");
    }
    expect(
      (await roomService.listRooms({ status: "active", limit: 1, offset: 0, q: ".*" })).total,
    ).toBe(0);
    expect(
      (await roomService.listRooms({ status: "all", limit: 1, offset: 0, q: " " })).total,
    ).toBe(13);
    expect(
      (await roomService.listRooms({ status: "archived", limit: 10, offset: 0, q: "fiction" }))
        .total,
    ).toBe(1);
  });
  it("filters discovery candidates before pagination and supports empty searches", async () => {
    const result = await roomService.discoverRooms({ limit: 1, offset: 0, q: "[LAB]" });
    expect(result.total).toBe(1);
    expect(result.items[0]!.label).toBe("Unmapped [Lab]");
    expect((await roomService.discoverRooms({ limit: 1, offset: 0, q: "missing" })).total).toBe(0);
    expect((await roomService.discoverRooms({ limit: 1, offset: 0, q: "" })).total).toBe(2);
  });
  it("requires every selected facility, matching stored casing and whitespace", async () => {
    const page = await createRoomAvailabilityService().findAvailability(
      roomAvailabilityQuerySchema.parse({
        date: "2030-01-02",
        facilities: ["Whiteboard", "Legacy scanner"],
      }),
    );
    expect(page.total).toBe(1);
    expect(page.items[0]!.code).toBe("Fiction 12");
  });
  it.each(["/?q=%5BlAb%5D", "/discovery?q=%5BlAb%5D"])("routes staff search %s", async (path) => {
    const response = await http("coordinator", path);
    expect(response.status).toBe(200);
    expect((await response.json()).total).toBe(1);
  });
  it.each(["/?q=a&q=b", "/discovery?q=a&q=b", "/?q=" + "a".repeat(201)])(
    "rejects malformed search %s",
    async (path) => {
      expect((await http("administrator", path)).status).toBe(400);
    },
  );
  it("keeps catalogue searches staff-only", async () => {
    expect((await http("normal-student", "/?q=North")).status).toBe(403);
  });
  it("registers role-scoped typed choices as a reviewed AI operation", () => {
    expect(generateOpenApiDocument().paths!["/api/rooms/facilities"]!.get).toBeTruthy();
    expect(
      getChronosOperationCatalog()
        .filter((operation) => operation.path === "/api/rooms/facilities")
        .map((operation) => `${operation.method} ${operation.path}`),
    ).toEqual(["GET /api/rooms/facilities"]);
    expect(findAllowedOperation("advisor", "GET", "/api/rooms/facilities")?.allowedRoles).toEqual([
      "normal-student",
      "advising-student",
      "advisor",
      "coordinator",
      "administrator",
    ]);
  });
});
