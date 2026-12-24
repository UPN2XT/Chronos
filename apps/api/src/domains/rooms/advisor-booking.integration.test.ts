import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import { Room, RoomBookingPolicy } from "./model.js";
import { RoomReservation } from "./occupancy-model.js";
import { Notification } from "../notifications/model.js";
import { createRoomReservationService } from "./reservation-service.js";

const advisor = {
  id: "fictional-advisor",
  role: "advisor",
  email: "fictional@chronos.example",
  active: true,
  name: "Fictional Advisor",
};
const other = { ...advisor, id: "other-advisor", email: "other@chronos.example" };
const now = new Date("2030-01-01T06:00:00Z");
const service = createRoomReservationService({ now: () => now });
let mongo: MongoMemoryReplSet, roomId: string;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "chronos_advisor_booking_test" });
  await Promise.all([
    Room.init(),
    RoomBookingPolicy.init(),
    RoomReservation.init(),
    Notification.init(),
  ]);
  const room = await Room.create({
    code: "Fictional A101",
    building: "Fictional campus",
    capacity: 8,
    aliases: ["A101"],
    aliasKeys: ["a101"],
    active: true,
    bookable: true,
    reviewedAt: now,
    reviewedBy: "staff",
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  });
  roomId = room.id;
}, 60_000);
beforeEach(async () => {
  await RoomReservation.deleteMany({});
  await Notification.deleteMany({});
  await RoomBookingPolicy.deleteMany({});
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
function input(start = "08:00", end = "09:00") {
  return {
    roomId,
    startsAt: `2030-01-02T${start}:00Z`,
    endsAt: `2030-01-02T${end}:00Z`,
    purpose: "Fictional advising meeting",
    attendance: 3,
    requestKey: randomUUID(),
  };
}
it("lets an advisor book, list, cancel and receive exactly one notice per action", async () => {
  const request = input();
  const booking = await service.createReservation(advisor, request);
  expect((await service.createReservation(advisor, request)).reservation.id).toBe(
    booking.reservation.id,
  );
  expect((await service.listOwn(advisor, { view: "upcoming", limit: 10, offset: 0 })).total).toBe(
    1,
  );
  expect(
    (await service.cancelOwn(advisor, booking.reservation.id, "Meeting postponed")).status,
  ).toBe("cancelled");
  await service.cancelOwn(advisor, booking.reservation.id);
  expect((await service.listOwn(advisor, { view: "history", limit: 10, offset: 0 })).total).toBe(1);
  expect(await Notification.countDocuments({ recipientUserId: advisor.id })).toBe(2);
  expect(await Notification.countDocuments({ recipientUserId: other.id })).toBe(0);
});
it("keeps another organizer's reservations private and uncancellable", async () => {
  const { reservation } = await service.createReservation(advisor, input());
  expect((await service.listOwn(other, { view: "all", limit: 10, offset: 0 })).total).toBe(0);
  await expect(service.cancelOwn(other, reservation.id)).rejects.toMatchObject({ status: 404 });
});
it("applies configured upcoming limits to competing advisor requests", async () => {
  await RoomBookingPolicy.create({
    _id: "default",
    incrementMinutes: 30,
    maxDurationMinutes: 120,
    advanceDays: 14,
    maxUpcomingBookings: 1,
    revision: 1,
    updatedAt: now,
    updatedBy: "staff",
  });
  const result = await Promise.allSettled([
    service.createReservation(advisor, input()),
    service.createReservation(advisor, input("10:00", "11:00")),
  ]);
  expect(result.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(1);
});
it("applies duration and advance-window limits to advisors", async () => {
  await expect(service.createReservation(advisor, input("08:00", "11:00"))).rejects.toBeTruthy();
  await expect(
    service.createReservation(advisor, {
      ...input(),
      startsAt: "2030-02-02T08:00:00Z",
      endsAt: "2030-02-02T09:00:00Z",
    }),
  ).rejects.toBeTruthy();
  expect(await RoomReservation.countDocuments()).toBe(0);
});
it("rejects inactive advisors at the service boundary", async () => {
  await expect(
    service.createReservation({ ...advisor, active: false }, input()),
  ).rejects.toMatchObject({ status: 403 });
});
