import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Room } from "./model.js";
import { RoomBlock, RoomReservation } from "./occupancy-model.js";
import { createRoomService } from "./service.js";
import { createRoomReservationService, type ReservationActor } from "./reservation-service.js";
import { createRoomStaffService } from "./staff-service.js";
import { createReservationSchema } from "./reservation-contract.js";
import { staffReservationQuerySchema, staffBlockQuerySchema } from "./staff-contract.js";
import { RoomReservationConflictError } from "./timetable-protection.js";
import { createRoomAvailabilityService } from "./availability-service.js";
import { roomAvailabilityQuerySchema } from "./availability-contract.js";
import { notifications } from "../notifications/service.js";
import { Notification } from "../notifications/model.js";
import { AcademicTerm } from "../terms/model.js";
import { CourseOffering } from "../offerings/model.js";
import { AccountIdentity } from "../accounts/model.js";

const actor = (id: string, role = "normal-student"): ReservationActor => ({
  id,
  role,
  active: true,
  name: `${id} Test`,
  email: `${id}@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
});
const student = actor("student-a"),
  other = actor("student-b", "advising-student"),
  coordinator = actor("coordinator", "coordinator"),
  administrator = actor("administrator", "administrator");
let now: Date, mongo: MongoMemoryReplSet | undefined;
const bookings = createRoomReservationService({ now: () => now });
const staff = createRoomStaffService({ now: () => now });
const catalogue = createRoomService({ now: () => now });
async function makeRoom(code = "R-1") {
  return Room.create({
    code,
    building: "C",
    capacity: 8,
    aliases: [code],
    aliasKeys: [code.toLowerCase()],
    facilities: ["Whiteboard"],
    active: true,
    bookable: true,
    reviewedAt: new Date(),
    reviewedBy: "staff",
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  });
}
const request = (roomId: string, overrides: object = {}) =>
  createReservationSchema.parse({
    roomId,
    startsAt: "2030-01-02T08:00:00Z",
    endsAt: "2030-01-02T09:00:00Z",
    purpose: "Private project discussion",
    attendance: 4,
    requestKey: randomUUID(),
    ...overrides,
  });
const closure = (roomId: string, overrides: object = {}) => ({
  roomId,
  startsAt: "2030-01-02T08:00:00Z",
  endsAt: "2030-01-02T09:00:00Z",
  reason: "Maintenance",
  ...overrides,
});
const search = (overrides: object = {}) => staffReservationQuerySchema.parse(overrides);
const blockSearch = (overrides: object = {}) => staffBlockQuerySchema.parse(overrides);
const availability = () =>
  createRoomAvailabilityService().findAvailability(
    roomAvailabilityQuerySchema.parse({ date: "2030-01-02" }),
  );

describe("room staff oversight, closures and transactional notifications", () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    await mongoose.connect(mongo.getUri(), { dbName: "chronos_room_staff_test" });
    await Promise.all([
      Room.init(),
      RoomReservation.init(),
      RoomBlock.init(),
      Notification.init(),
      AccountIdentity.init(),
      AcademicTerm.init(),
      CourseOffering.init(),
    ]);
  }, 60000);
  beforeEach(async () => {
    now = new Date("2030-01-01T06:00:00Z");
    await Promise.all([
      Room.deleteMany({}),
      RoomReservation.deleteMany({}),
      RoomBlock.deleteMany({}),
      Notification.deleteMany({}),
      AcademicTerm.deleteMany({}),
      CourseOffering.deleteMany({}),
      AccountIdentity.deleteMany({}),
    ]);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it("publishes exactly one owner-only creation and cancellation notice across request retries", async () => {
    const room = await makeRoom(),
      input = request(room.id);
    const created = await bookings.createReservation(student, input);
    await bookings.createReservation(student, input);
    const notice = await Notification.findOne().lean();
    expect(await Notification.countDocuments()).toBe(1);
    expect(notice).toMatchObject({
      eventId: `rooms:reservation:${created.reservation.id}:created`,
      recipientUserId: student.id,
      type: "rooms.reservation-created",
      source: { area: "rooms", entityId: created.reservation.id },
      actionUrl: null,
    });
    expect(notice!.body).toContain("Cairo time");
    expect(notice!.body).not.toContain(input.purpose);
    await bookings.cancelOwn(student, created.reservation.id, "Meeting cancelled");
    await bookings.cancelOwn(student, created.reservation.id, "Another reason");
    expect(await Notification.countDocuments()).toBe(2);
    expect(await Notification.countDocuments({ recipientUserId: { $ne: student.id } })).toBe(0);
    expect(
      (await Notification.findOne({ type: "rooms.reservation-cancelled" }).lean())!.body,
    ).toContain("Meeting cancelled");
  });

  it("lets staff cancel explicitly, retain actor snapshots and notify only the owner", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    const cancelled = await staff.cancelReservation(
      coordinator,
      created.reservation.id,
      "Room needed for repairs",
    );
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledBy: coordinator.id,
      cancelledByName: coordinator.name,
      cancelledByEmail: coordinator.email,
      cancelledByRole: "coordinator",
      cancellationReason: "Room needed for repairs",
      organizer: { id: student.id, fullName: student.name, email: student.email },
    });
    expect(
      await staff.cancelReservation(administrator, created.reservation.id, "Another reason"),
    ).toEqual(cancelled);
    expect(await Notification.countDocuments({ type: "rooms.reservation-cancelled" })).toBe(1);
    expect(await Notification.countDocuments({ recipientUserId: coordinator.id })).toBe(0);
    expect(
      (await Notification.findOne({ type: "rooms.reservation-cancelled" }).lean())!.body,
    ).toContain("Room needed for repairs");
  });

  it("distinguishes repeated Cairo clock times with the actual UTC offsets in notices", async () => {
    now = new Date("2026-10-28T12:00:00Z");
    const room = await makeRoom();
    await Room.updateOne(
      { _id: room.id },
      {
        $set: {
          openingHours: Array.from({ length: 7 }, (_, day) => ({
            day,
            startTime: "22:00",
            endTime: "23:30",
          })),
        },
      },
    );
    const first = await bookings.createReservation(
      student,
      request(room.id, { startsAt: "2026-10-29T20:00:00Z", endsAt: "2026-10-29T20:30:00Z" }),
    );
    const second = await bookings.createReservation(
      student,
      request(room.id, { startsAt: "2026-10-29T21:00:00Z", endsAt: "2026-10-29T21:30:00Z" }),
    );
    expect(
      (await Notification.findOne({
        eventId: `rooms:reservation:${first.reservation.id}:created`,
      }).lean())!.body,
    ).toContain("GMT+3");
    expect(
      (await Notification.findOne({
        eventId: `rooms:reservation:${second.reservation.id}:created`,
      }).lean())!.body,
    ).toContain("GMT+2");
  });

  it("handles concurrent owner/staff cancellation once, preserving the winning reason", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    const results = await Promise.all([
      bookings.cancelOwn(student, created.reservation.id, "Student reason"),
      staff.cancelReservation(coordinator, created.reservation.id, "Staff reason"),
    ]);
    expect(results.every((result) => result.status === "cancelled")).toBe(true);
    const stored = await RoomReservation.findById(created.reservation.id).lean();
    expect(["Student reason", "Staff reason"]).toContain(stored!.cancellationReason);
    expect(await Notification.countDocuments({ type: "rooms.reservation-cancelled" })).toBe(1);
    expect(await Notification.countDocuments()).toBe(2);
  });

  it("rolls booking creation back on notification failure and permits retrying the same key", async () => {
    const room = await makeRoom(),
      input = request(room.id);
    const failure = vi
      .spyOn(notifications, "publish")
      .mockRejectedValueOnce(new Error("notification failed"));
    await expect(bookings.createReservation(student, input)).rejects.toThrow("notification failed");
    expect(await RoomReservation.countDocuments()).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
    failure.mockRestore();
    expect((await bookings.createReservation(student, input)).created).toBe(true);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it("rolls staff cancellation back if notification publication fails", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    vi.spyOn(notifications, "publish").mockRejectedValueOnce(new Error("notification failed"));
    await expect(
      staff.cancelReservation(coordinator, created.reservation.id, "Maintenance"),
    ).rejects.toThrow("notification failed");
    expect(await RoomReservation.findById(created.reservation.id).lean()).toMatchObject({
      status: "confirmed",
      cancelledBy: null,
      cancelledAt: null,
    });
    expect(await Notification.countDocuments()).toBe(1);
  });

  it("rolls back already-written notification and reservation changes when a later participant fails", async () => {
    const room = await makeRoom();
    const failingCreate = createRoomReservationService({
      now: () => now,
      onCreated: async () => {
        throw new Error("participant failed");
      },
    });
    await expect(failingCreate.createReservation(student, request(room.id))).rejects.toThrow(
      "participant failed",
    );
    expect(await RoomReservation.countDocuments()).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
    const created = await bookings.createReservation(student, request(room.id));
    const failingCancel = createRoomReservationService({
      now: () => now,
      onCancelled: async () => {
        throw new Error("participant failed");
      },
    });
    await expect(failingCancel.cancelOwn(student, created.reservation.id)).rejects.toThrow(
      "participant failed",
    );
    expect((await RoomReservation.findById(created.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
    expect(await Notification.countDocuments()).toBe(1);
  });

  it("creates/removes a closure and restores availability while retaining its history", async () => {
    const room = await makeRoom(),
      before = await availability();
    const block = await staff.createBlock(coordinator, closure(room.id));
    expect(block).toMatchObject({
      active: true,
      status: "upcoming",
      roomCode: room.code,
      reason: "Maintenance",
      createdBy: coordinator.id,
      createdByRole: coordinator.role,
    });
    expect((await availability()).items[0]!.intervals).toEqual([
      { startsAt: "2030-01-02T06:00:00.000Z", endsAt: "2030-01-02T08:00:00.000Z" },
      { startsAt: "2030-01-02T09:00:00.000Z", endsAt: "2030-01-02T16:00:00.000Z" },
    ]);
    await expect(bookings.createReservation(student, request(room.id))).rejects.toMatchObject({
      status: 409,
    });
    const removed = await staff.removeBlock(administrator, block.id, "Repairs completed");
    expect(removed).toMatchObject({
      active: false,
      status: "removed",
      removedBy: administrator.id,
      removedByEmail: administrator.email,
      removedByRole: administrator.role,
      removedAt: now.toISOString(),
      removalReason: "Repairs completed",
    });
    expect(await staff.removeBlock(coordinator, block.id, "Another reason")).toEqual(removed);
    expect(await RoomBlock.countDocuments()).toBe(1);
    expect(await availability()).toEqual(before);
    expect(await Notification.countDocuments()).toBe(0);
  });

  it("applies a conflicting future closure and cancels its booking", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    expect((await staff.createBlock(coordinator, closure(room.id))).cancelledReservationCount).toBe(
      1,
    );
    expect((await RoomReservation.findById(created.reservation.id).lean())!.status).toBe(
      "cancelled",
    );
    expect(await Notification.countDocuments()).toBe(2);
  });
  it("serializes closure creation against booking without leaving an active overlap", async () => {
    const room = await makeRoom();
    await Promise.allSettled([
      bookings.createReservation(student, request(room.id)),
      staff.createBlock(coordinator, closure(room.id)),
    ]);
    expect(await RoomBlock.countDocuments({ active: true })).toBe(1);
    expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(0);
    expect(await Notification.countDocuments()).toBe(2 * (await RoomReservation.countDocuments()));
  });

  it("prevents duplicate overlapping closures but permits adjacent intervals", async () => {
    const room = await makeRoom();
    const results = await Promise.allSettled([
      staff.createBlock(coordinator, closure(room.id)),
      staff.createBlock(administrator, closure(room.id)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await RoomBlock.countDocuments()).toBe(1);
    expect(
      (
        await staff.createBlock(
          coordinator,
          closure(room.id, { startsAt: "2030-01-02T09:00:00Z", endsAt: "2030-01-02T10:00:00Z" }),
        )
      ).active,
    ).toBe(true);
  });

  it("supports multi-day closures, computed completion and history without a scheduler", async () => {
    const room = await makeRoom();
    const block = await staff.createBlock(
      coordinator,
      closure(room.id, { startsAt: "2030-01-01T00:00:00Z", endsAt: "2030-01-03T00:00:00Z" }),
    );
    expect(block.status).toBe("ongoing");
    await expect(bookings.createReservation(student, request(room.id))).rejects.toMatchObject({
      status: 409,
    });
    now = new Date("2030-01-03T00:00:00Z");
    expect(
      (await staff.listBlocks(coordinator, blockSearch({ view: "history" }))).items[0]!.status,
    ).toBe("completed");
    expect((await RoomBlock.findById(block.id).lean())!.active).toBe(true);
    expect((await staff.listBlocks(coordinator, blockSearch({ view: "upcoming" }))).total).toBe(0);
  });

  it("requires reasons, valid room/state and a future closure end", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    await expect(
      staff.cancelReservation(coordinator, created.reservation.id, " "),
    ).rejects.toThrow();
    await expect(
      staff.createBlock(coordinator, closure(room.id, { reason: "" })),
    ).rejects.toThrow();
    await expect(
      staff.createBlock(
        coordinator,
        closure(room.id, { startsAt: "2029-01-01T00:00:00Z", endsAt: "2029-01-02T00:00:00Z" }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      staff.createBlock(coordinator, closure(new mongoose.Types.ObjectId().toString())),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      staff.removeBlock(coordinator, new mongoose.Types.ObjectId().toString(), "Reason"),
    ).rejects.toMatchObject({ status: 404 });
    now = new Date("2030-01-02T08:00:00Z");
    await expect(
      staff.cancelReservation(coordinator, created.reservation.id, "Reason"),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("allows compatible capacity and hours changes while keeping existing bookings", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    const updated = await catalogue.updateRoom(room.id, {
      revision: 1,
      capacity: 6,
      facilities: ["Whiteboard", "Projector"],
      openingHours: Array.from({ length: 7 }, (_, day) => ({
        day,
        startTime: "09:00",
        endTime: "12:00",
      })),
    });
    expect(updated).toMatchObject({ capacity: 6, bookable: false, reviewedAt: null });
    expect((await RoomReservation.findById(created.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
    expect(await Notification.countDocuments()).toBe(1);
    expect((await catalogue.reviewRoom(room.id, updated!.revision, coordinator.id))!.bookable).toBe(
      true,
    );
  });

  it.each([
    { capacity: 3 },
    { active: false },
    {
      openingHours: [
        { day: new Date("2030-01-02T12:00:00Z").getUTCDay(), startTime: "10:00", endTime: "10:30" },
      ],
    },
  ])("rejects destructive room edits with affected bookings (%j)", async (changes) => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    await expect(catalogue.updateRoom(room.id, { revision: 1, ...changes })).rejects.toBeInstanceOf(
      RoomReservationConflictError,
    );
    expect(await Room.findById(room.id).lean()).toMatchObject({
      revision: 1,
      capacity: 8,
      active: true,
      bookable: true,
    });
    expect((await RoomReservation.findById(created.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
  });

  it("guards legacy unknown attendance conservatively instead of inventing a value", async () => {
    const room = await makeRoom();
    await RoomReservation.create({
      roomId: room.id,
      startsAt: new Date("2030-01-02T08:00:00Z"),
      endsAt: new Date("2030-01-02T09:00:00Z"),
      status: "confirmed",
    });
    await expect(
      catalogue.updateRoom(room.id, { revision: 1, capacity: 7 }),
    ).rejects.toBeInstanceOf(RoomReservationConflictError);
    expect((await catalogue.updateRoom(room.id, { revision: 1, capacity: 9 }))!.capacity).toBe(9);
  });

  it("rejects alias edits exposing previously unrecognized teaching until the booking is cancelled", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    const term = await AcademicTerm.create({
      name: "Winter 2030",
      academicYear: "2030/2031",
      season: "winter",
      startsAt: new Date("2030-01-01T00:00:00Z"),
      endsAt: new Date("2030-02-01T00:00:00Z"),
      teachingStartsAt: new Date("2030-01-01T00:00:00Z"),
      teachingEndsAt: new Date("2030-01-31T00:00:00Z"),
      advisingDeadline: now,
      swapDeadline: now,
    });
    await CourseOffering.create({
      academicTermId: term.id,
      courseCode: "ROOM 101",
      published: true,
      slots: [
        {
          id: "lecture-1",
          component: "lecture",
          groupNumber: "1",
          sessionNumber: 1,
          day: new Date("2030-01-02T12:00:00Z").getUTCDay(),
          startTime: "10:00",
          endTime: "11:00",
          room: "Legacy room",
          maximumCapacity: 8,
        },
      ],
    });
    await expect(
      catalogue.updateRoom(room.id, { revision: 1, aliases: [" LEGACY ROOM "] }),
    ).rejects.toBeInstanceOf(RoomReservationConflictError);
    await staff.cancelReservation(coordinator, created.reservation.id, "Timetable correction");
    expect(
      (await catalogue.updateRoom(room.id, { revision: 1, aliases: ["Legacy room"] }))!.aliases,
    ).toContain("Legacy room");
  });

  it("serializes archival against booking without leaving a booked archived room", async () => {
    const room = await makeRoom();
    const results = await Promise.allSettled([
      bookings.createReservation(student, request(room.id)),
      catalogue.updateRoom(room.id, { revision: 1, active: false }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const active = (await Room.findById(room.id).lean())!.active;
    expect(!active && (await RoomReservation.countDocuments({ status: "confirmed" })) > 0).toBe(
      false,
    );
  });

  it("does not let completed bookings block room edits and retains history snapshots", async () => {
    const room = await makeRoom(),
      created = await bookings.createReservation(student, request(room.id));
    now = new Date("2030-01-02T09:00:00Z");
    await catalogue.updateRoom(room.id, { revision: 1, active: false, capacity: 1 });
    expect(
      (await staff.listReservations(coordinator, search({ status: "completed" }))).items[0],
    ).toMatchObject({
      id: created.reservation.id,
      status: "completed",
      roomCode: room.code,
      attendance: 4,
    });
    expect((await RoomReservation.findById(created.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
  });

  it("filters staff lists by room, owner, status and date with stable pagination", async () => {
    const room = await makeRoom(),
      anotherRoom = await makeRoom("R-2");
    const first = await bookings.createReservation(student, request(room.id));
    await bookings.createReservation(other, request(anotherRoom.id));
    const result = await staff.listReservations(
      coordinator,
      search({
        roomId: room.id,
        organizerId: student.id,
        status: "upcoming",
        dateFrom: "2030-01-02",
        dateTo: "2030-01-02",
        limit: 1,
      }),
    );
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      id: first.reservation.id,
      organizer: { id: student.id, fullName: student.name, email: student.email },
    });
    expect(JSON.stringify(result)).not.toContain("requestHash");
    expect((await staff.listReservations(administrator, search({ offset: 2 }))).items).toEqual([]);
    now = new Date("2030-01-02T08:30:00Z");
    expect((await staff.listReservations(coordinator, search({ status: "ongoing" }))).total).toBe(
      2,
    );
    expect((await staff.listReservations(coordinator, search({ status: "upcoming" }))).total).toBe(
      0,
    );
  });

  it("uses Cairo DST-safe inclusive date filters for staff history", async () => {
    const room = await makeRoom();
    for (const [start, end] of [
      ["2026-04-23T21:30:00Z", "2026-04-23T21:59:00Z"],
      ["2026-04-23T22:00:00Z", "2026-04-23T22:30:00Z"],
      ["2026-04-24T21:00:00Z", "2026-04-24T21:30:00Z"],
    ]) {
      await RoomReservation.create({
        roomId: room.id,
        organizerId: student.id,
        organizerName: student.name ?? null,
        organizerEmail: student.email,
        startsAt: new Date(start!),
        endsAt: new Date(end!),
        status: "confirmed",
      });
    }
    const result = await staff.listReservations(
      coordinator,
      search({ dateFrom: "2026-04-24", dateTo: "2026-04-24", status: "completed" }),
    );
    expect(result.total).toBe(1);
    expect(result.items[0]!.startsAt).toBe("2026-04-23T22:00:00.000Z");
  });

  it("resolves legacy owner details through the public account lookup without exposing credentials", async () => {
    const room = await makeRoom();
    const identity = await AccountIdentity.create({
      name: "Legacy Student",
      email: "legacy@student.chronos.example",
      role: "normal-student",
      active: false,
    });
    await RoomReservation.create({
      roomId: room.id,
      organizerId: identity.id,
      startsAt: new Date("2030-01-02T08:00:00Z"),
      endsAt: new Date("2030-01-02T09:00:00Z"),
    });
    expect((await staff.listReservations(coordinator, search())).items[0]!.organizer).toEqual({
      id: identity.id,
      fullName: "Legacy Student",
      email: "legacy@student.chronos.example",
    });
  });

  it("cancels ownerless legacy occupancy without guessing a notification recipient", async () => {
    const room = await makeRoom();
    const legacy = await RoomReservation.create({
      roomId: room.id,
      startsAt: new Date("2030-01-02T08:00:00Z"),
      endsAt: new Date("2030-01-02T09:00:00Z"),
      status: "confirmed",
    });
    expect(
      await staff.cancelReservation(coordinator, legacy.id, "Legacy record correction"),
    ).toMatchObject({ status: "cancelled", organizer: null, cancelledBy: coordinator.id });
    expect(await Notification.countDocuments()).toBe(0);
  });

  it.each([student, actor("advisor", "advisor"), { ...coordinator, active: false }])(
    "enforces staff permissions in service methods",
    async (caller) => {
      await expect(staff.listReservations(caller, search())).rejects.toMatchObject({ status: 403 });
      await expect(staff.listBlocks(caller, blockSearch())).rejects.toMatchObject({ status: 403 });
      await expect(
        staff.createBlock(caller, closure(new mongoose.Types.ObjectId().toString())),
      ).rejects.toMatchObject({ status: 403 });
      expect(await RoomBlock.countDocuments()).toBe(0);
    },
  );
});
