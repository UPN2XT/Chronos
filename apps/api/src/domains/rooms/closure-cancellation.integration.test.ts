import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from "vitest";
import { Room } from "./model.js";
import { RoomBlock, RoomReservation } from "./occupancy-model.js";
import { Notification } from "../notifications/model.js";
import { notifications } from "../notifications/service.js";
import { createRoomStaffService } from "./staff-service.js";
import { createRoomReservationService } from "./reservation-service.js";
const actor = {
  id: "fictional-staff",
  role: "coordinator",
  active: true,
  email: "staff@chronos.example",
  name: "Fictional Staff",
};
const student = {
  id: "fictional-owner",
  role: "normal-student",
  active: true,
  email: "owner@student.chronos.example",
};
let mongo: MongoMemoryReplSet, roomId: string, now: Date;
const staff = createRoomStaffService({ now: () => now });
const booker = createRoomReservationService({ now: () => now });
const time = (hour: string) => `2030-01-02T${hour}:00Z`;
const block = (extra = {}) => ({
  roomId,
  startsAt: time("08:00"),
  endsAt: time("10:00"),
  reason: "Fictional maintenance",
  requestKey: randomUUID(),
  ...extra,
});
async function book(start = "08:00", end = "09:00", owner = student) {
  return (
    await booker.createReservation(owner, {
      roomId,
      startsAt: time(start),
      endsAt: time(end),
      purpose: "Fictional meeting",
      attendance: 2,
      requestKey: randomUUID(),
    })
  ).reservation;
}
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "chronos_closure_cancel_test" });
  await Promise.all([Room.init(), RoomReservation.init(), RoomBlock.init(), Notification.init()]);
  const room = await Room.create({
    code: "Fictional C1.101",
    building: "Fictional campus",
    capacity: 8,
    aliases: ["Fictional C1.101"],
    aliasKeys: ["fictional c1.101"],
    active: true,
    bookable: true,
    reviewedAt: new Date(),
    reviewedBy: actor.id,
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  });
  roomId = room.id;
}, 60_000);
beforeEach(async () => {
  now = new Date("2030-01-01T06:00:00Z");
  await RoomReservation.deleteMany({});
  await RoomBlock.deleteMany({});
  await Notification.deleteMany({});
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
it("cancels multiple future bookings, retaining actor/reason and notifying students and advisors", async () => {
  const first = await book();
  const second = await book("09:00", "10:00", {
    ...student,
    id: "advisor",
    role: "advisor",
    email: "advisor@chronos.example",
  });
  const result = await staff.createBlock(actor, block());
  expect(result.cancelledReservationCount).toBe(2);
  for (const id of [first.id, second.id])
    expect(await RoomReservation.findById(id).lean()).toMatchObject({
      status: "cancelled",
      cancelledBy: actor.id,
      cancellationReason: "Fictional maintenance",
    });
  const notices = await Notification.find({ type: "rooms.reservation-cancelled" }).lean();
  expect(notices).toHaveLength(2);
  expect(notices.every((notice) => notice.body.includes("Fictional maintenance"))).toBe(true);
  await staff.removeBlock(actor, result.id, "Repairs complete");
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(0);
});
it("leaves adjacent reservations alone", async () => {
  const booking = await book("10:00", "11:00");
  expect((await staff.createBlock(actor, block())).cancelledReservationCount).toBe(0);
  expect((await RoomReservation.findById(booking.id).lean())!.status).toBe("confirmed");
});
it("rejects ongoing overlap before cancelling any future reservation", async () => {
  await book();
  await book("09:00", "10:00");
  now = new Date(time("08:30"));
  await expect(staff.createBlock(actor, block())).rejects.toHaveProperty("conflicts");
  expect(await RoomBlock.countDocuments()).toBe(0);
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(2);
});
it("rejects an existing closure before any cancellation", async () => {
  await staff.createBlock(actor, block({ startsAt: time("09:00"), endsAt: time("10:00") }));
  await book();
  await expect(staff.createBlock(actor, block())).rejects.toMatchObject({ status: 409 });
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(1);
});
it("rolls back every cancellation and notice if publishing the second notice fails", async () => {
  await book();
  await book("09:00", "10:00");
  const publish = notifications.publish.bind(notifications);
  let calls = 0;
  vi.spyOn(notifications, "publish").mockImplementation(async (...args) => {
    if (++calls === 2) throw new Error("Fictional notification failure");
    return publish(...args);
  });
  await expect(staff.createBlock(actor, block())).rejects.toThrow("Fictional notification failure");
  expect(await RoomBlock.countDocuments()).toBe(0);
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(2);
  expect(await Notification.countDocuments()).toBe(2);
});
it("deduplicates parallel identical requests and rejects changed-payload key reuse", async () => {
  await book();
  const input = block();
  const results = await Promise.all([
    staff.createBlock(actor, input),
    staff.createBlock(actor, input),
  ]);
  expect(results[0]!.id).toBe(results[1]!.id);
  expect(results[1]!.cancelledReservationCount).toBe(1);
  expect(await Notification.countDocuments()).toBe(2);
  expect(await RoomBlock.countDocuments()).toBe(1);
  await expect(
    staff.createBlock(actor, { ...input, reason: "Different reason" }),
  ).rejects.toMatchObject({ status: 409 });
  await staff.removeBlock(actor, results[0]!.id, "Done");
  expect((await staff.createBlock(actor, input)).active).toBe(false);
});
it("serializes a closure against booking with no confirmed reservation left inside it", async () => {
  await Promise.allSettled([book(), staff.createBlock(actor, block())]);
  expect(await RoomBlock.countDocuments({ active: true })).toBe(1);
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(0);
});
