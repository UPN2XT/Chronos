import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { createRoomAvailabilityService } from "./availability-service.js";
import { Event } from "../events/model.js";
import { Room } from "./model.js";
import { RoomReservation } from "./occupancy-model.js";
import {
  deletePresentationRoomActivity,
  deleteUnusedPresentationRooms,
  provisionPresentationRooms,
} from "./presentation-rooms.js";
import { createRoomReservationService } from "./reservation-service.js";

let database: MongoMemoryReplSet;
const student = {
  id: "omar-ahmed",
  name: "Omar Ahmed",
  email: "normal-student@student.chronos.example",
  role: "normal-student",
  active: true,
};
const auth = {
  $context: Promise.resolve({
    internalAdapter: {
      findUserByEmail: async (email: string) =>
        email === student.email ? { user: { ...student, seedTag: demoSeedTag } } : null,
    },
  }),
} as unknown as Auth;

beforeAll(async () => {
  database = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(database.getUri(), { dbName: "chronos_presentation_inventory" });
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await database?.stop();
});

it("makes bookable campus locations and owned history available while preserving later edits", async () => {
  await provisionPresentationRooms(auth);
  const availability = createRoomAvailabilityService();
  const filters = {
    date: "2035-03-10",
    durationMinutes: 30,
    attendance: 1,
    facilities: [],
    limit: 10,
    offset: 0,
  };
  const rooms = await availability.findAvailability(filters);
  const halls = await availability.findAvailability(filters, "lecture-hall");
  expect(rooms.items.map(({ code }) => code)).toEqual(["LC-214", "LC-216"]);
  expect(halls.items.map(({ code }) => code)).toEqual(["LC-301"]);
  expect([...rooms.items, ...halls.items].every(({ intervals }) => intervals.length > 0)).toBe(
    true,
  );

  const reservations = createRoomReservationService();
  const history = await reservations.listOwn(student, { view: "history", limit: 10, offset: 0 });
  expect(history.items).toEqual([
    expect.objectContaining({
      purpose: "Algorithms study group",
      status: "completed",
      roomCode: "LC-214",
    }),
  ]);
  expect(
    (
      await reservations.listOwn(
        { ...student, id: "another-student" },
        { view: "history", limit: 10, offset: 0 },
      )
    ).items,
  ).toEqual([]);
  const target = {
    view: "all" as const,
    reservationId: history.items[0]!.id,
    limit: 10,
    offset: 0,
  };
  expect((await reservations.listOwn(student, target)).items[0]?.id).toBe(target.reservationId);
  expect((await reservations.listOwn({ ...student, id: "another-student" }, target)).total).toBe(0);

  await Room.updateOne({ code: "LC-214" }, { $set: { capacity: 12, bookable: false } });
  await provisionPresentationRooms(auth);
  expect(await Room.countDocuments()).toBe(3);
  expect(await RoomReservation.countDocuments()).toBe(1);
  expect(await Room.findOne({ code: "LC-214" }).lean()).toMatchObject({
    capacity: 12,
    bookable: false,
  });

  const shared = await Room.findOne({ code: "LC-216" });
  const startsAt = new Date("2035-03-10T09:00:00Z");
  const endsAt = new Date("2035-03-10T10:00:00Z");
  await RoomReservation.create([
    { roomId: shared!.id, startsAt, endsAt, organizerId: "another-student" },
    {
      roomId: shared!.id,
      startsAt: endsAt,
      endsAt: new Date("2035-03-10T11:00:00Z"),
      organizerId: student.id,
    },
  ]);
  await Event.create({ ownerUserId: student.id, title: "Research workshop" });
  await deletePresentationRoomActivity([student.id]);
  await deleteUnusedPresentationRooms();
  expect(await Event.countDocuments()).toBe(0);
  expect(await RoomReservation.distinct("organizerId")).toEqual(["another-student"]);
  expect(await Room.distinct("code")).toEqual(["LC-216"]);
  await provisionPresentationRooms(auth);
  expect(await Room.distinct("code")).toEqual(["LC-214", "LC-216", "LC-301"]);
});
