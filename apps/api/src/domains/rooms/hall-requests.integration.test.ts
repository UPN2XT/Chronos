import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import { Club } from "../clubs/model.js";
import { clubService } from "../clubs/service.js";
import { notifications } from "../notifications/service.js";
import { Notification } from "../notifications/model.js";
import { HallRequest } from "./hall-request-model.js";
import { createHallRequestService } from "./hall-request-service.js";
import { hallRequestQuerySchema, hallDecisionSchema } from "./hall-request-contract.js";
import { Room, RoomBookingPolicy } from "./model.js";
import { RoomReservation, RoomBlock } from "./occupancy-model.js";
import { createRoomReservationService, type ReservationActor } from "./reservation-service.js";
let mongo: MongoMemoryReplSet, hallId: string, roomId: string;
let advisor: ReservationActor, other: ReservationActor, staff: ReservationActor;
const initialNow = new Date("2030-01-01T06:00:00Z");
let now = initialNow;
const service = createHallRequestService({ now: () => now });
const bookings = createRoomReservationService({ now: () => now });
const query = (status = "all") => hallRequestQuerySchema.parse({ status });
function input(id = hallId, date = "2030-01-02") {
  return {
    roomId: id,
    startsAt: `${date}T08:00:00Z`,
    endsAt: `${date}T09:00:00Z`,
    purpose: "Fictional academic session",
    attendance: 5,
    requestKey: randomUUID(),
  };
}
async function identity(role: "advisor" | "coordinator") {
  const user = await AccountIdentity.create({
    name: `Fictional ${role}`,
    email: `${randomUUID()}@chronos.example`,
    role,
    active: true,
  });
  return { id: user.id, role, email: user.email!, active: true };
}
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([
    HallRequest.init(),
    RoomReservation.init(),
    Notification.init(),
    Room.init(),
    AccountIdentity.init(),
    RoomBlock.init(),
    RoomBookingPolicy.init(),
    StudentProfile.init(),
    Club.init(),
  ]);
}, 60000);
beforeEach(async () => {
  now = initialNow;
  for (const model of [
    HallRequest,
    RoomReservation,
    Notification,
    Room,
    AccountIdentity,
    RoomBlock,
    RoomBookingPolicy,
    StudentProfile,
    Club,
  ])
    await model.collection.deleteMany({});
  advisor = await identity("advisor");
  other = await identity("advisor");
  staff = await identity("coordinator");
  const fields = {
    building: "Fictional campus",
    capacity: 20,
    bookable: true,
    reviewedAt: now,
    reservationMode: "all-free" as const,
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  };
  hallId = (
    await Room.create({
      ...fields,
      code: "Fictional H1",
      aliases: ["H1"],
      aliasKeys: ["h1"],
      locationType: "lecture-hall",
    })
  ).id;
  roomId = (
    await Room.create({
      ...fields,
      code: "Fictional C1",
      aliases: ["C1"],
      aliasKeys: ["c1"],
      locationType: "room",
    })
  ).id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
it.each(["normal-student", "advising-student"] as const)(
  "lets an active %s club head submit and receive coordinator approval",
  async (role) => {
    const user = await AccountIdentity.create({
      name: "Fictional Club Head",
      email: "head@student.chronos.example",
      role,
      active: true,
    });
    await StudentProfile.create({
      userId: user.id,
      studentId: "64-12345",
      faculty: "MET",
      currentSemester: 5,
      academicStanding: "good-academic-standing",
      enrollmentStatus: "active",
    });
    const club = await clubService.create({ name: "Fictional Robotics Club" });
    await clubService.assign(club.id, { studentId: "64-12345" });
    const actor = { id: user.id, role, email: user.email!, active: true };
    const submitted = await service.submit(actor, input());
    expect(submitted.request.status).toBe("pending");
    expect(await RoomReservation.countDocuments()).toBe(0);
    const approved = await service.decide(staff, submitted.request.id, {
      revision: 1,
      decision: "approve",
    });
    expect(approved.status).toBe("approved");
    expect(
      await RoomReservation.countDocuments({ organizerId: user.id, status: "confirmed" }),
    ).toBe(1);
    expect((await service.list(actor, query())).items[0]?.reservationId).toBe(
      approved.reservationId,
    );
  },
);
it("enforces hall and actor eligibility without changing instant room booking", async () => {
  await expect(
    service.submit({ ...advisor, role: "normal-student" }, input()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.submit({ ...advisor, role: "advising-student" }, input()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(service.submit(staff, input())).rejects.toMatchObject({ status: 403 });
  await expect(service.submit(advisor, input(roomId))).rejects.toMatchObject({ status: 403 });
  await expect(bookings.createReservation(advisor, input())).rejects.toMatchObject({ status: 403 });
  expect((await bookings.createReservation(advisor, input(roomId))).reservation.status).toBe(
    "confirmed",
  );
});
it("keeps pending requests nonblocking, scopes ownership, and confirms only one competing approval", async () => {
  const first = await service.submit(advisor, input()),
    second = await service.submit(other, input());
  expect(await RoomReservation.countDocuments()).toBe(0);
  expect((await service.list(advisor, query())).total).toBe(1);
  expect((await service.list(staff, query("pending"))).total).toBe(2);
  await expect(service.withdraw(other, first.request.id, { revision: 1 })).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.decide(advisor, first.request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 403 });
  const results = await Promise.allSettled(
    [first, second].map(({ request }) =>
      service.decide(staff, request.id, { revision: 1, decision: "approve" }),
    ),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(1);
  expect(await HallRequest.countDocuments({ status: "pending" })).toBe(1);
  expect(await Notification.countDocuments({ type: "rooms.hall-request-approved" })).toBe(1);
});
it("counts future pending requests against ordinary bookings and preserves idempotent submission", async () => {
  await RoomBookingPolicy.create({
    _id: "default",
    incrementMinutes: 30,
    maxDurationMinutes: 120,
    advanceDays: 14,
    maxUpcomingBookings: 1,
    revision: 1,
    updatedAt: now,
    updatedBy: staff.id,
  });
  const payload = input();
  const first = await service.submit(advisor, payload),
    repeated = await service.submit(advisor, payload);
  expect(repeated.created).toBe(false);
  expect(repeated.request.id).toBe(first.request.id);
  await expect(service.submit(advisor, { ...payload, purpose: "Different" })).rejects.toMatchObject(
    { status: 409 },
  );
  await expect(bookings.createReservation(advisor, input(roomId))).rejects.toMatchObject({
    status: 409,
  });
  expect(
    (await service.decide(staff, first.request.id, { revision: 1, decision: "approve" })).status,
  ).toBe("approved");
});
it("requires rejection reasons and preserves rejection and withdrawal history", async () => {
  expect(
    hallDecisionSchema.safeParse({ revision: 1, decision: "reject", reason: " " }).success,
  ).toBe(false);
  const first = await service.submit(advisor, input());
  await expect(
    service.decide(staff, first.request.id, { revision: 9, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  const rejected = await service.decide(staff, first.request.id, {
    revision: 1,
    decision: "reject",
    reason: "Fictional reason",
  });
  expect(rejected).toMatchObject({
    status: "rejected",
    reason: "Fictional reason",
    decidedBy: staff.id,
  });
  await expect(
    service.decide(staff, first.request.id, { revision: 2, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  const second = await service.submit(advisor, input());
  expect((await service.withdraw(advisor, second.request.id, { revision: 1 })).status).toBe(
    "withdrawn",
  );
  expect((await service.withdraw(advisor, second.request.id, { revision: 1 })).revision).toBe(2);
  expect(await RoomReservation.countDocuments()).toBe(0);
  expect(await Notification.countDocuments({ type: "rooms.hall-request-rejected" })).toBe(1);
  expect(await Notification.countDocuments({ type: "rooms.hall-request-withdrawn" })).toBe(1);
});
it("derives expiration without rewriting history or consuming future limits", async () => {
  const first = await service.submit(advisor, input());
  now = new Date("2030-01-02T08:00:00Z");
  expect((await service.list(advisor, query("expired"))).items[0]!.status).toBe("expired");
  expect((await HallRequest.findById(first.request.id))!.status).toBe("pending");
  await expect(
    service.decide(staff, first.request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(service.withdraw(advisor, first.request.id, { revision: 1 })).rejects.toMatchObject({
    status: 409,
  });
  await RoomBookingPolicy.create({
    _id: "default",
    incrementMinutes: 30,
    maxDurationMinutes: 120,
    advanceDays: 14,
    maxUpcomingBookings: 1,
    revision: 1,
    updatedAt: now,
    updatedBy: staff.id,
  });
  expect((await service.submit(advisor, input(hallId, "2030-01-03"))).created).toBe(true);
});
it("revalidates organizer and approver account eligibility inside approval", async () => {
  const { request } = await service.submit(advisor, input());
  await AccountIdentity.updateOne({ _id: advisor.id }, { $set: { active: false } });
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 403 });
  await AccountIdentity.updateOne({ _id: advisor.id }, { $set: { active: true } });
  await AccountIdentity.updateOne(
    { _id: advisor.id },
    { $set: { advisorMembershipActive: false } },
  );
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 403 });
  await AccountIdentity.updateOne({ _id: advisor.id }, { $set: { advisorMembershipActive: true } });
  await AccountIdentity.updateOne({ _id: staff.id }, { $set: { role: "advisor" } });
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await RoomReservation.countDocuments()).toBe(0);
});
it("rechecks permissions, capacity and closures before approval", async () => {
  const { request } = await service.submit(advisor, input());
  await Room.updateOne({ _id: hallId }, { $set: { reservationMode: "closed" } });
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  await Room.updateOne(
    { _id: hallId },
    { $set: { reservationMode: "all-free" as const, capacity: 1 } },
  );
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  await Room.updateOne({ _id: hallId }, { $set: { capacity: 20 } });
  await RoomBlock.create({
    roomId: hallId,
    startsAt: new Date(request.startsAt),
    endsAt: new Date(request.endsAt),
    active: true,
  });
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await RoomReservation.countDocuments()).toBe(0);
});
it("rolls back confirmation and decision when notification delivery cannot be enqueued", async () => {
  const { request } = await service.submit(advisor, input());
  const publish = notifications.publish.bind(notifications);
  vi.spyOn(notifications, "publish").mockImplementation(async (...args) => {
    if (args[0].type === "rooms.hall-request-approved")
      throw new Error("Fictional enqueue failure");
    return publish(...args);
  });
  await expect(
    service.decide(staff, request.id, { revision: 1, decision: "approve" }),
  ).rejects.toThrow("Fictional enqueue failure");
  expect(await RoomReservation.countDocuments()).toBe(0);
  expect((await HallRequest.findById(request.id))!.status).toBe("pending");
});

it("supports idempotent approval and existing cancellation without erasing the request decision", async () => {
  const { request } = await service.submit(advisor, input());
  const approved = await service.decide(staff, request.id, { revision: 1, decision: "approve" });
  expect(
    (await service.decide(staff, request.id, { revision: 1, decision: "approve" })).reservationId,
  ).toBe(approved.reservationId);
  expect(await RoomReservation.countDocuments()).toBe(1);
  expect(
    (await bookings.cancelOwn(advisor, approved.reservationId!, "Fictional cancellation")).status,
  ).toBe("cancelled");
  expect((await HallRequest.findById(request.id))!.status).toBe("approved");
});
