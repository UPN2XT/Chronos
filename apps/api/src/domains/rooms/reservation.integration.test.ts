import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Room, RoomBookingPolicy } from "./model.js";
import { RoomReservation, RoomBlock } from "./occupancy-model.js";
import { roomService, defaultBookingPolicy } from "./service.js";
import {
  createRoomReservationService,
  RoomBookingError,
  type ReservationActor,
} from "./reservation-service.js";
import { createReservationSchema, reservationSchema } from "./reservation-contract.js";
import { RoomReservationConflictError } from "./timetable-protection.js";
import { termService } from "../terms/service.js";
import { AcademicTerm } from "../terms/model.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import {
  createOffering,
  setOfferingPublication,
  updateOffering,
  getOfferingById,
} from "../offerings/service.js";
import { getPublishedRoomOccupancy } from "../offerings/room-occupancy.js";
import { createRoomAvailabilityService } from "./availability-service.js";
import { roomAvailabilityQuerySchema } from "./availability-contract.js";

const actor = (id: string, role = "normal-student"): ReservationActor => ({
  id,
  role,
  email: `${id}@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  active: true,
});
const first = actor("student-1"),
  second = actor("student-2", "advising-student");
let now: Date;
const service = createRoomReservationService({ now: () => now });
let mongo: MongoMemoryReplSet | undefined;
async function makeRoom(code = "C-204") {
  return Room.create({
    code,
    building: "C",
    capacity: 8,
    aliases: [code],
    aliasKeys: [code.toLowerCase()],
    facilities: [],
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
const input = (roomId: string, overrides: object = {}) =>
  createReservationSchema.parse({
    roomId,
    startsAt: "2030-01-02T08:00:00Z",
    endsAt: "2030-01-02T09:00:00Z",
    purpose: "Project meeting",
    attendance: 4,
    requestKey: randomUUID(),
    ...overrides,
  });
async function makeTeaching(teachingStartsAt = "2030-01-01T00:00:00Z") {
  const term = await termService.createTerm({
    name: "Winter 2030",
    academicYear: "2030/2031",
    season: "winter",
    startsAt: "2030-01-01T00:00:00Z",
    endsAt: "2030-02-01T00:00:00Z",
    teachingStartsAt,
    teachingEndsAt: "2030-01-31T20:00:00Z",
    advisingDeadline: "2030-01-15T00:00:00Z",
    swapDeadline: "2030-01-15T00:00:00Z",
  });
  await Course.create({
    code: "ROOM 101",
    name: "Room test course",
    creditHours: 3,
    courseType: "core",
    faculty: "MET",
    majors: ["CS"],
    recommendedSemesters: [1],
    offeringSeasons: ["winter"],
    prerequisites: [],
    requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
  });
  return term;
}
function offeringInput(termId: string, published = true, startTime = "10:00", endTime = "11:00") {
  return {
    academicTermId: termId,
    courseCode: "ROOM 101",
    instructors: ["Test Instructor"],
    eligibleGroups: [{ major: "CS", semester: 1 }],
    published,
    slots: [
      {
        component: "lecture" as const,
        groupNumber: "1",
        day: new Date("2030-01-02T12:00:00Z").getUTCDay(),
        startTime,
        endTime,
        room: " C-204 ",
        maximumCapacity: 8,
      },
    ],
  };
}

describe("safe student room reservations and timetable transactions", () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    await mongoose.connect(mongo.getUri(), { dbName: "chronos_room_booking_test" });
    await Promise.all([
      Room.init(),
      RoomReservation.init(),
      RoomBlock.init(),
      RoomBookingPolicy.init(),
      Course.init(),
      CourseOffering.init(),
      AcademicTerm.init(),
    ]);
  }, 60000);
  beforeEach(async () => {
    now = new Date("2030-01-01T06:00:00Z");
    await Promise.all([
      Room.deleteMany({}),
      RoomReservation.deleteMany({}),
      RoomBlock.deleteMany({}),
      RoomBookingPolicy.deleteMany({}),
      CourseOffering.deleteMany({}),
      Course.deleteMany({}),
      AcademicTerm.deleteMany({}),
    ]);
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it("creates a confirmed booking with UTC times, snapshots and owner-scoped history", async () => {
    const room = await makeRoom();
    const result = await service.createReservation(first, input(room.id));
    expect(result.created).toBe(true);
    expect(reservationSchema.parse(result.reservation)).toMatchObject({
      roomCode: "C-204",
      building: "C",
      status: "confirmed",
      purpose: "Project meeting",
      attendance: 4,
      startsAt: "2030-01-02T08:00:00.000Z",
    });
    const own = await service.listOwn(first, { view: "upcoming", limit: 50, offset: 0 });
    expect(own.items).toEqual([result.reservation]);
    expect((await service.listOwn(second, { view: "all", limit: 50, offset: 0 })).total).toBe(0);
    expect(JSON.stringify(own)).not.toContain("requestHash");
    expect(JSON.stringify(own)).not.toContain("organizerId");
  });

  it("allows only one competing room booking and makes stale availability harmless", async () => {
    const room = await makeRoom();
    expect(
      (
        await createRoomAvailabilityService().findAvailability(
          roomAvailabilityQuerySchema.parse({ date: "2030-01-02" }),
        )
      ).total,
    ).toBe(1);
    const results = await Promise.allSettled([
      service.createReservation(first, input(room.id)),
      service.createReservation(second, input(room.id)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
      RoomBookingError,
    );
    expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(1);
  });

  it("deduplicates concurrent requests and rejects request-key reuse with a different payload", async () => {
    const room = await makeRoom(),
      request = input(room.id);
    const results = await Promise.all([
      service.createReservation(first, request),
      service.createReservation(first, request),
    ]);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(results[0]!.reservation.id).toBe(results[1]!.reservation.id);
    expect(await RoomReservation.countDocuments()).toBe(1);
    expect(
      (
        await service.createReservation(first, {
          ...request,
          startsAt: "2030-01-02T10:00:00+02:00",
          endsAt: "2030-01-02T11:00:00+02:00",
        })
      ).created,
    ).toBe(false);
    await expect(
      service.createReservation(first, { ...request, purpose: "Different purpose" }),
    ).rejects.toThrow("request key");
    await service.cancelOwn(first, results[0]!.reservation.id, "Cancelled meeting");
    expect((await service.createReservation(first, request)).reservation.status).toBe("cancelled");
    expect(await RoomReservation.countDocuments()).toBe(1);
  });

  it("prevents personal overlap across rooms under concurrent requests", async () => {
    const a = await makeRoom("A"),
      b = await makeRoom("B");
    const results = await Promise.allSettled([
      service.createReservation(first, input(a.id)),
      service.createReservation(first, input(b.id)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await RoomReservation.countDocuments()).toBe(1);
  });

  it("enforces the upcoming limit even when two requests compete for the final allowance", async () => {
    const room = await makeRoom();
    await service.createReservation(first, input(room.id));
    await service.createReservation(
      first,
      input(room.id, { startsAt: "2030-01-03T08:00:00Z", endsAt: "2030-01-03T09:00:00Z" }),
    );
    const results = await Promise.allSettled([
      service.createReservation(
        first,
        input(room.id, { startsAt: "2030-01-04T08:00:00Z", endsAt: "2030-01-04T09:00:00Z" }),
      ),
      service.createReservation(
        first,
        input(room.id, { startsAt: "2030-01-05T08:00:00Z", endsAt: "2030-01-05T09:00:00Z" }),
      ),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      await RoomReservation.countDocuments({ organizerId: first.id, status: "confirmed" }),
    ).toBe(3);
  });

  it("cancels once, retains the original reason, releases occupancy and permits a new student", async () => {
    const room = await makeRoom();
    const booked = await service.createReservation(first, input(room.id));
    const [cancelled, replay] = await Promise.all([
      service.cancelOwn(first, booked.reservation.id, "Meeting cancelled"),
      service.cancelOwn(first, booked.reservation.id, "Meeting cancelled"),
    ]);
    expect(cancelled).toEqual(replay);
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledBy: first.id,
      cancelledAt: now.toISOString(),
      cancellationReason: "Meeting cancelled",
    });
    expect(await service.cancelOwn(first, booked.reservation.id, "Another reason")).toEqual(
      cancelled,
    );
    expect((await service.createReservation(second, input(room.id))).created).toBe(true);
  });

  it("hides other owners and disallows cancellation once the booking starts", async () => {
    const room = await makeRoom();
    const booked = await service.createReservation(first, input(room.id));
    await expect(service.cancelOwn(second, booked.reservation.id)).rejects.toMatchObject({
      status: 404,
    });
    now = new Date("2030-01-02T08:00:00Z");
    await expect(service.cancelOwn(first, booked.reservation.id)).rejects.toMatchObject({
      status: 409,
    });
    now = new Date("2030-01-02T09:00:00Z");
    expect(
      (await service.listOwn(first, { view: "history", limit: 50, offset: 0 })).items[0]!.status,
    ).toBe("completed");
    expect((await RoomReservation.findById(booked.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
  });

  it("rolls creation and cancellation back if a transaction participant fails", async () => {
    const room = await makeRoom();
    const failingCreate = createRoomReservationService({
      now: () => now,
      onCreated: async () => {
        throw new Error("outbox failed");
      },
    });
    await expect(failingCreate.createReservation(first, input(room.id))).rejects.toThrow(
      "outbox failed",
    );
    expect(await RoomReservation.countDocuments()).toBe(0);
    const booked = await service.createReservation(first, input(room.id));
    const failingCancel = createRoomReservationService({
      now: () => now,
      onCancelled: async () => {
        throw new Error("outbox failed");
      },
    });
    await expect(failingCancel.cancelOwn(first, booked.reservation.id)).rejects.toThrow(
      "outbox failed",
    );
    expect((await RoomReservation.findById(booked.reservation.id).lean())!.status).toBe(
      "confirmed",
    );
  });

  it.each([
    { startsAt: "2029-12-31T08:00:00Z", endsAt: "2029-12-31T09:00:00Z" },
    { startsAt: "2030-01-16T08:00:00Z", endsAt: "2030-01-16T09:00:00Z" },
    { startsAt: "2030-01-02T08:15:00Z", endsAt: "2030-01-02T09:15:00Z" },
    { startsAt: "2030-01-02T08:00:01Z", endsAt: "2030-01-02T09:00:01Z" },
    { startsAt: "2030-01-02T08:00:00Z", endsAt: "2030-01-02T10:30:00Z" },
    { startsAt: "2030-01-02T21:30:00Z", endsAt: "2030-01-02T22:30:00Z" },
  ])("rejects policy/time violations (%j)", async (overrides) => {
    const room = await makeRoom();
    await expect(service.createReservation(first, input(room.id, overrides))).rejects.toMatchObject(
      { status: 400 },
    );
    expect(await RoomReservation.countDocuments()).toBe(0);
  });

  it("uses Cairo calendar days for the inclusive advance-booking boundary", async () => {
    const room = await makeRoom();
    expect(
      (
        await service.createReservation(
          first,
          input(room.id, { startsAt: "2030-01-15T08:00:00Z", endsAt: "2030-01-15T09:00:00Z" }),
        )
      ).created,
    ).toBe(true);
    now = new Date("2030-01-01T22:30:00Z"); // January 2 in Cairo.
    expect(
      (
        await service.createReservation(
          first,
          input(room.id, { startsAt: "2030-01-16T08:00:00Z", endsAt: "2030-01-16T09:00:00Z" }),
        )
      ).created,
    ).toBe(true);
  });

  it("applies the latest policy and rejects capacity, disabled, closed and blocked rooms", async () => {
    const room = await makeRoom();
    await expect(
      service.createReservation(first, input(room.id, { attendance: 9 })),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.createReservation(
        first,
        input(room.id, { startsAt: "2030-01-02T04:00:00Z", endsAt: "2030-01-02T05:00:00Z" }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await Room.updateOne({ _id: room.id }, { $set: { bookable: false } });
    await expect(service.createReservation(first, input(room.id))).rejects.toMatchObject({
      status: 409,
    });
    await Room.updateOne({ _id: room.id }, { $set: { bookable: true } });
    await RoomBlock.create({
      roomId: room.id,
      startsAt: new Date("2030-01-02T08:00:00Z"),
      endsAt: new Date("2030-01-02T09:00:00Z"),
      active: true,
    });
    await expect(service.createReservation(first, input(room.id))).rejects.toMatchObject({
      status: 409,
    });
    await RoomBlock.deleteMany({});
    await RoomBookingPolicy.create({
      _id: "default",
      ...defaultBookingPolicy,
      incrementMinutes: 15,
      maxDurationMinutes: 30,
      revision: 1,
      updatedAt: new Date(),
      updatedBy: "staff",
    });
    expect(
      (
        await service.createReservation(
          first,
          input(room.id, { startsAt: "2030-01-02T08:15:00Z", endsAt: "2030-01-02T08:45:00Z" }),
        )
      ).created,
    ).toBe(true);
  });

  it.each([actor("staff", "coordinator"), { ...first, active: false }])(
    "checks student access in the service as well as HTTP",
    async (caller) => {
      await expect(
        service.createReservation(caller, input(new mongoose.Types.ObjectId().toString())),
      ).rejects.toMatchObject({ status: 403 });
    },
  );

  it("rejects published teaching and permits a booking adjacent to a class", async () => {
    const room = await makeRoom();
    const term = await makeTeaching();
    await createOffering(offeringInput(term.id));
    await expect(service.createReservation(first, input(room.id))).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (
        await service.createReservation(
          first,
          input(room.id, { startsAt: "2030-01-02T09:00:00Z", endsAt: "2030-01-02T10:00:00Z" }),
        )
      ).created,
    ).toBe(true);
  });

  it("rolls back conflicting published creation but allows an unpublished draft", async () => {
    const room = await makeRoom(),
      term = await makeTeaching();
    const booked = await service.createReservation(first, input(room.id));
    await expect(createOffering(offeringInput(term.id))).rejects.toBeInstanceOf(
      RoomReservationConflictError,
    );
    expect(await CourseOffering.countDocuments()).toBe(0);
    const draft = await createOffering(offeringInput(term.id, false));
    await expect(setOfferingPublication(draft.id, true)).rejects.toBeInstanceOf(
      RoomReservationConflictError,
    );
    expect((await getOfferingById(draft.id))!.published).toBe(false);
    await service.cancelOwn(first, booked.reservation.id);
    expect((await setOfferingPublication(draft.id, true))!.published).toBe(true);
  });

  it("rolls back conflicting published slot edits", async () => {
    const room = await makeRoom(),
      term = await makeTeaching();
    const offering = await createOffering(offeringInput(term.id, true, "11:00", "12:00"));
    await service.createReservation(first, input(room.id));
    await expect(
      updateOffering(offering.id, {
        slots: offering.slots.map((slot) => ({ ...slot, startTime: "10:00", endTime: "11:00" })),
      }),
    ).rejects.toBeInstanceOf(RoomReservationConflictError);
    expect((await getOfferingById(offering.id))!.slots[0]!.startTime).toBe("11:00");
  });

  it("rolls back a teaching-period expansion that would occupy a booked room", async () => {
    const room = await makeRoom(),
      term = await makeTeaching("2030-01-10T00:00:00Z");
    await createOffering(offeringInput(term.id));
    await service.createReservation(first, input(room.id));
    await expect(
      termService.updateTerm(term.id, { teachingStartsAt: "2030-01-01T00:00:00Z" }),
    ).rejects.toBeInstanceOf(RoomReservationConflictError);
    expect((await AcademicTerm.findById(term.id).lean())!.teachingStartsAt.toISOString()).toBe(
      "2030-01-10T00:00:00.000Z",
    );
  });

  it("serializes booking against offering publication so only a compatible outcome commits", async () => {
    const room = await makeRoom(),
      term = await makeTeaching();
    const draft = await createOffering(offeringInput(term.id, false));
    const results = await Promise.allSettled([
      service.createReservation(first, input(room.id)),
      setOfferingPublication(draft.id, true),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const bookings = await RoomReservation.find({ status: "confirmed" }).lean();
    const teaching = await getPublishedRoomOccupancy("2030-01-02", ["C-204"]);
    expect(
      bookings.some((booking) =>
        teaching.some((slot) => slot.startsAt < booking.endsAt && slot.endsAt > booking.startsAt),
      ),
    ).toBe(false);
  });

  it("serializes booking against teaching-date expansion", async () => {
    const room = await makeRoom(),
      term = await makeTeaching("2030-01-10T00:00:00Z");
    await createOffering(offeringInput(term.id));
    const results = await Promise.allSettled([
      service.createReservation(first, input(room.id)),
      termService.updateTerm(term.id, { teachingStartsAt: "2030-01-01T00:00:00Z" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const count = await RoomReservation.countDocuments({ status: "confirmed" });
    const expanded =
      (await AcademicTerm.findById(term.id).lean())!.teachingStartsAt.toISOString() ===
      "2030-01-01T00:00:00.000Z";
    expect(count === 1 && expanded).toBe(false);
  });

  it("protects room metadata until existing bookings are cancelled", async () => {
    const room = await makeRoom();
    const booked = await service.createReservation(first, input(room.id));
    await expect(
      roomService.updateRoom(room.id, { revision: 1, active: false }),
    ).rejects.toBeInstanceOf(RoomReservationConflictError);
    expect((await Room.findById(room.id).lean())!.active).toBe(true);
    await service.cancelOwn(first, booked.reservation.id);
    expect((await roomService.updateRoom(room.id, { revision: 1, active: false }))!.active).toBe(
      false,
    );
  });
});
