import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import type { roles } from "../accounts/policy.js";
import { Club } from "../clubs/model.js";
import { clubService } from "../clubs/service.js";
import { Notification } from "../notifications/model.js";
import { hallRequestQuerySchema } from "../rooms/hall-request-contract.js";
import { HallRequest } from "../rooms/hall-request-model.js";
import { createHallRequestService } from "../rooms/hall-request-service.js";
import { Room } from "../rooms/model.js";
import { RoomBlock, RoomReservation } from "../rooms/occupancy-model.js";
import {
  createRoomReservationService,
  type ReservationActor,
} from "../rooms/reservation-service.js";
import { createRoomStaffService } from "../rooms/staff-service.js";
import { advisorEventSchema } from "./contract.js";
import { Event } from "./model.js";
import { createEventService } from "./service.js";

let mongo: MongoMemoryReplSet;
let server: Server;
let sessionUser: ReservationActor | null;
let advisor: ReservationActor, other: ReservationActor, staff: ReservationActor;
let hallId: string, now: Date;
const events = createEventService(() => now);
const requests = createHallRequestService({ now: () => now });
const reservations = createRoomReservationService({ now: () => now });
const roomStaff = createRoomStaffService({ now: () => now });
const models = [
  AccountIdentity,
  StudentProfile,
  Club,
  Notification,
  HallRequest,
  Room,
  RoomBlock,
  RoomReservation,
  Event,
];

async function identity(role: (typeof roles)[number]): Promise<ReservationActor> {
  const domain = role.endsWith("-student") ? "student.chronos.example" : "chronos.example";
  const user = await AccountIdentity.create({
    name: `Fictional ${role}`,
    email: `${randomUUID()}@${domain}`,
    role,
    active: true,
  });
  return { id: user.id, role, email: user.email!, active: true };
}

function input(eventId?: string, day = "02") {
  return {
    roomId: hallId,
    startsAt: `2030-01-${day}T08:00:00.000Z`,
    endsAt: `2030-01-${day}T09:00:00.000Z`,
    purpose: "Fictional event",
    attendance: 10,
    requestKey: randomUUID(),
    ...(eventId ? { eventId } : {}),
  };
}

async function send(path = "", method = "GET", body?: object, origin = "http://localhost:5173") {
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/events${path}`, {
    method,
    headers: { Origin: origin, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const create = () => events.create(advisor, { title: "Advising workshop" });
const booking = async (id: string) => (await events.get(advisor, id)).booking;
const approve = (id: string) => requests.decide(staff, id, { decision: "approve", revision: 1 });
const closeHall = () =>
  roomStaff.createBlock(staff, {
    roomId: hallId,
    startsAt: input().startsAt,
    endsAt: input().endsAt,
    reason: "Fictional maintenance",
    requestKey: randomUUID(),
  });

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri());
  await Promise.all(models.map((model) => model.init()));
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;
  server = createApp(auth).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
}, 60_000);

beforeEach(async () => {
  for (const model of models) await model.collection.deleteMany({});
  now = new Date("2030-01-01T06:00:00Z");
  sessionUser = null;
  advisor = await identity("advisor");
  other = await identity("advisor");
  staff = await identity("coordinator");
  hallId = (
    await Room.create({
      code: "Fictional H1",
      building: "Fictional campus",
      aliases: ["H1"],
      aliasKeys: ["h1"],
      capacity: 20,
      locationType: "lecture-hall",
      bookable: true,
      reviewedAt: now,
      reservationMode: "all-free",
      openingHours: Array.from({ length: 7 }, (_, day) => ({
        day,
        startTime: "08:00",
        endTime: "18:00",
      })),
    })
  ).id;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongo?.stop();
});

it("creates, lists, reads and edits only the authenticated advisor's own events", async () => {
  sessionUser = advisor;
  const created = await send("", "POST", { title: " Workshop " });
  expect(created.status).toBe(201);
  const event = advisorEventSchema.parse(await created.json());
  expect(event).toMatchObject({
    ownerUserId: advisor.id,
    title: "Workshop",
    description: "",
    booking: {
      status: "not-requested",
      request: null,
      reservation: null,
      timezone: "Africa/Cairo",
    },
  });
  const path = `/${event.id}`;
  const updated = await send(path, "PATCH", { description: " Edited " });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({ title: "Workshop", description: "Edited" });
  const duplicate = await create();
  await events.create(other, { title: "Other event" });
  expect((await (await send()).json()).items.map(({ id }: { id: string }) => id)).toEqual([
    duplicate.id,
    event.id,
  ]);
  expect(await (await send(path)).json()).toMatchObject({ id: event.id, description: "Edited" });
  sessionUser = other;
  expect((await send(path)).status).toBe(404);
  expect((await send(path, "PATCH", { title: "Forbidden" })).status).toBe(404);
  expect(await Event.findById(event.id).lean()).toMatchObject({ title: "Workshop" });
});

it("requires an active advisor, trusted mutations and valid input", async () => {
  expect((await send()).status).toBe(401);
  sessionUser = { ...advisor, active: false };
  expect((await send()).status).toBe(401);
  sessionUser = staff;
  expect((await send()).status).toBe(403);
  expect((await send("", "POST", { title: "Workshop" })).status).toBe(403);
  sessionUser = advisor;
  const event = await create();
  expect((await send("", "POST", { title: "Workshop" }, "https://untrusted.invalid")).status).toBe(
    403,
  );
  expect((await send("", "POST", { title: "Workshop", ownerUserId: other.id })).status).toBe(400);
  expect((await send("/invalid")).status).toBe(400);
  await AccountIdentity.updateOne({ _id: advisor.id }, { advisorMembershipActive: false });
  expect((await send()).status).toBe(403);
  expect((await send(`/${event.id}`)).status).toBe(403);
  expect((await send(`/${event.id}`, "PATCH", { title: "Forbidden" })).status).toBe(403);
  expect((await send("", "POST", { title: "Forbidden" })).status).toBe(403);
});

it("normalizes event IDs, scopes submissions, and preserves request-key replay", async () => {
  const event = await create();
  const second = await create();
  const payload = input(event.id.toUpperCase());
  await expect(requests.submit(advisor, input("invalid"))).rejects.toHaveProperty("issues");
  await expect(requests.submit(other, payload)).rejects.toMatchObject({ status: 404 });
  await expect(requests.submit(staff, payload)).rejects.toMatchObject({ status: 403 });
  await expect(requests.submit({ ...advisor, active: false }, payload)).rejects.toMatchObject({
    status: 403,
  });
  const first = await requests.submit(advisor, payload);
  expect(first).toMatchObject({ created: true, request: { eventId: event.id, status: "pending" } });
  expect(await booking(event.id)).toMatchObject({
    status: "pending",
    request: { id: first.request.id, roomId: hallId, startsAt: payload.startsAt },
    actions: { canRequestHall: false, canWithdrawRequest: true, canCancelReservation: false },
  });
  expect(await requests.submit(advisor, { ...payload, eventId: event.id })).toEqual({
    request: first.request,
    created: false,
  });
  for (const changed of [{ eventId: second.id }, { purpose: "Changed" }, { eventId: undefined }]) {
    await expect(requests.submit(advisor, { ...payload, ...changed })).rejects.toMatchObject({
      status: 409,
    });
  }
  await events.update(advisor, event.id, { title: "Updated title" });
  expect((await requests.list(staff, hallRequestQuerySchema.parse({}))).items).toMatchObject([
    { eventId: event.id, eventTitle: "Updated title" },
  ]);
  expect((await requests.list(advisor, hallRequestQuerySchema.parse({}))).items).toMatchObject([
    { eventId: event.id, eventTitle: "Updated title" },
  ]);
  expect((await requests.list(other, hallRequestQuerySchema.parse({}))).items).toEqual([]);
  await AccountIdentity.updateOne({ _id: advisor.id }, { active: false });
  await expect(requests.submit(advisor, payload)).rejects.toMatchObject({ status: 403 });
  expect(await HallRequest.countDocuments()).toBe(1);
});

it("serializes different keys and blocks new requests while pending or confirmed", async () => {
  const event = await create();
  const outcomes = await Promise.allSettled([
    requests.submit(advisor, input(event.id)),
    requests.submit(advisor, input(event.id, "03")),
  ]);
  const winner = outcomes.find((result) => result.status === "fulfilled");
  expect(winner).toBeDefined();
  expect(outcomes.filter((result) => result.status === "rejected")).toMatchObject([
    { reason: { status: 409 } },
  ]);
  expect(await HallRequest.countDocuments({ eventId: event.id })).toBe(1);
  expect(await RoomReservation.countDocuments()).toBe(0);
  await expect(requests.submit(advisor, input(event.id, "04"))).rejects.toMatchObject({
    status: 409,
  });
  const requestId = winner!.value.request.id;
  await expect(
    requests.decide(advisor, requestId, { revision: 1, decision: "approve" }),
  ).rejects.toMatchObject({ status: 403 });
  const approved = await approve(requestId);
  expect(await booking(event.id)).toMatchObject({
    status: "confirmed",
    request: { id: requestId, reservationId: approved.reservationId },
    reservation: { id: approved.reservationId, roomId: hallId, building: "Fictional campus" },
    actions: { canRequestHall: false, canWithdrawRequest: false, canCancelReservation: true },
  });
  await expect(requests.submit(advisor, input(event.id, "04"))).rejects.toMatchObject({
    status: 409,
  });
  expect(await RoomReservation.countDocuments({ status: "confirmed" })).toBe(1);
});

it("allows replacement after rejection, withdrawal and cancellation and retains history", async () => {
  const event = await create();
  const rejected = (await requests.submit(advisor, input(event.id))).request;
  await requests.decide(staff, rejected.id, {
    decision: "reject",
    revision: 1,
    reason: "Unavailable",
  });
  expect(await booking(event.id)).toMatchObject({
    status: "rejected",
    request: { id: rejected.id },
  });
  const withdrawn = (await requests.submit(advisor, input(event.id))).request;
  await requests.withdraw(advisor, withdrawn.id, { revision: 1 });
  expect(await booking(event.id)).toMatchObject({
    status: "withdrawn",
    request: { id: withdrawn.id },
  });
  const approved = await approve((await requests.submit(advisor, input(event.id))).request.id);
  await reservations.cancelOwn(advisor, approved.reservationId!);
  expect(await booking(event.id)).toMatchObject({
    status: "cancelled",
    reservation: { id: approved.reservationId, status: "cancelled" },
    actions: { canRequestHall: true },
  });
  const replacement = (await requests.submit(advisor, input(event.id))).request;
  expect(await booking(event.id)).toMatchObject({
    status: "pending",
    request: { id: replacement.id },
  });
  expect(await HallRequest.find({ eventId: event.id }).distinct("status")).toEqual(
    expect.arrayContaining(["approved", "pending", "rejected", "withdrawn"]),
  );
  expect(await HallRequest.countDocuments({ eventId: event.id })).toBe(4);
  expect(await RoomReservation.countDocuments({ status: "cancelled" })).toBe(1);
});

it("reflects cancellation through staff hall closures and allows a new slot", async () => {
  const event = await create();
  const { request } = await requests.submit(advisor, input(event.id));
  const approved = await approve(request.id);
  expect(await closeHall()).toMatchObject({ cancelledReservationCount: 1 });
  expect(await booking(event.id)).toMatchObject({
    status: "cancelled",
    reservation: { id: approved.reservationId, cancellationReason: "Fictional maintenance" },
  });
  expect((await requests.submit(advisor, input(event.id, "03"))).created).toBe(true);
});

it("treats expired and completed slots as inactive and derives actions as time passes", async () => {
  const event = await create();
  const first = (await requests.submit(advisor, input(event.id))).request;
  now = new Date(first.startsAt);
  expect(await booking(event.id)).toMatchObject({
    status: "expired",
    actions: { canRequestHall: true, canWithdrawRequest: false },
  });
  const second = (await requests.submit(advisor, input(event.id, "03"))).request;
  await approve(second.id);
  now = new Date(second.startsAt);
  expect(await booking(event.id)).toMatchObject({
    status: "confirmed",
    actions: { canRequestHall: false, canCancelReservation: false },
  });
  now = new Date(second.endsAt);
  expect(await booking(event.id)).toMatchObject({
    status: "completed",
    actions: { canRequestHall: true, canCancelReservation: false },
  });
  expect((await requests.submit(advisor, input(event.id, "04"))).created).toBe(true);
  expect(await HallRequest.countDocuments({ eventId: event.id })).toBe(3);
});

it("does not confirm an approved request with a missing reservation", async () => {
  const event = await create();
  const approved = await approve((await requests.submit(advisor, input(event.id))).request.id);
  await RoomReservation.deleteOne({ _id: approved.reservationId });
  expect(await booking(event.id)).toMatchObject({
    status: "cancelled",
    request: { reservationId: approved.reservationId },
    reservation: null,
  });
  expect((await requests.submit(advisor, input(event.id))).created).toBe(true);
});

it("prefers a current booking when a newer historical request exists", async () => {
  const event = await create();
  const { request } = await requests.submit(advisor, input(event.id, "03"));
  await HallRequest.create({
    ...input(event.id),
    organizerId: advisor.id,
    roomCode: "Fictional H1",
    requestHash: "historical-fixture",
    status: "withdrawn",
    createdAt: new Date("2100-01-01T00:00:00Z"),
  });
  expect(await booking(event.id)).toMatchObject({ status: "pending", request: { id: request.id } });
});

it.each(["reservation", "closure"])(
  "keeps the event pending after a competing %s blocks approval",
  async (conflict) => {
    const event = await create();
    const { request } = await requests.submit(advisor, input(event.id));
    if (conflict === "reservation") {
      const competing = await requests.submit(other, input());
      await approve(competing.request.id);
    } else {
      await closeHall();
    }
    await expect(approve(request.id)).rejects.toMatchObject({ status: 409 });
    expect(await booking(event.id)).toMatchObject({ status: "pending", reservation: null });
  },
);

it("replays legacy advisor requests and scopes club-head event requests to their own events", async () => {
  const payload = input();
  const { requestKey, ...legacyCanonical } = payload;
  const requestHash = createHash("sha256").update(JSON.stringify(legacyCanonical)).digest("hex");
  const legacy = await HallRequest.create({
    ...payload,
    organizerId: advisor.id,
    roomCode: "Fictional H1",
    requestHash,
  });
  expect(await requests.submit(advisor, { ...payload, requestKey })).toMatchObject({
    created: false,
    request: { id: legacy.id },
  });
  const head = await identity("normal-student");
  await StudentProfile.create({
    userId: head.id,
    studentId: "64-12345",
    faculty: "MET",
    currentSemester: 5,
    academicStanding: "good-academic-standing",
    enrollmentStatus: "active",
  });
  const club = await clubService.create({ name: "Fictional Robotics Club" });
  await clubService.assign(club.id, { studentId: "64-12345" });
  const event = await create();
  await expect(requests.submit(head, input(event.id))).rejects.toMatchObject({
    status: 404,
  });
  const own = await events.create(head, { title: "Robotics demo day" });
  const linked = await requests.submit(head, input(own.id, "05"));
  expect(linked.request.eventId).toBe(own.id);
  expect((await events.get(head, own.id)).booking.status).toBe("pending");
  const standalone = await requests.submit(head, input());
  expect(standalone.request).not.toHaveProperty("eventId");
  expect((await approve(standalone.request.id)).status).toBe("approved");
});

it("takes the hall request's time and re-requests the hall when the event moves", async () => {
  const event = await create();
  const { request } = await requests.submit(advisor, input(event.id));
  expect(await events.get(advisor, event.id)).toMatchObject({
    startsAt: "2030-01-02T08:00:00.000Z",
    endsAt: "2030-01-02T09:00:00.000Z",
  });
  const approved = await approve(request.id);
  const moved = await events.schedule(advisor, event.id, {
    startsAt: "2030-01-03T10:00:00.000Z",
    endsAt: "2030-01-03T11:00:00.000Z",
  });
  expect(moved).toMatchObject({
    startsAt: "2030-01-03T10:00:00.000Z",
    booking: {
      status: "pending",
      request: {
        startsAt: "2030-01-03T10:00:00.000Z",
        roomId: hallId,
        purpose: "Fictional event",
      },
    },
  });
  expect(await RoomReservation.findById(approved.reservationId).lean()).toMatchObject({
    status: "cancelled",
    cancellationReason: "Event moved to a new time.",
  });
  const released = await events.schedule(advisor, event.id, {
    startsAt: "2030-01-04T10:00:00.000Z",
    endsAt: "2030-01-04T11:00:00.000Z",
    hall: "release",
  });
  expect(released.booking.status).toBe("withdrawn");
  expect(released.booking.actions.canRequestHall).toBe(true);
  expect(await HallRequest.countDocuments({ eventId: event.id, status: "pending" })).toBe(0);
});

it("rolls the whole move back when the hall is unavailable at the new time", async () => {
  const event = await create();
  const approved = await approve((await requests.submit(advisor, input(event.id))).request.id);
  await roomStaff.createBlock(staff, {
    roomId: hallId,
    startsAt: "2030-01-03T08:00:00.000Z",
    endsAt: "2030-01-03T09:00:00.000Z",
    reason: "Fictional maintenance",
    requestKey: randomUUID(),
  });
  await expect(
    events.schedule(advisor, event.id, {
      startsAt: "2030-01-03T08:00:00.000Z",
      endsAt: "2030-01-03T09:00:00.000Z",
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await events.get(advisor, event.id)).toMatchObject({
    startsAt: "2030-01-02T08:00:00.000Z",
    booking: {
      status: "confirmed",
      reservation: { id: approved.reservationId },
    },
  });
  sessionUser = advisor;
  expect(
    (
      await send(`/${event.id}/schedule`, "PUT", {
        startsAt: null,
        endsAt: "2030-01-03T09:00:00.000Z",
      })
    ).status,
  ).toBe(400);
  const cleared = await send(`/${event.id}/schedule`, "PUT", {
    startsAt: null,
    endsAt: null,
  });
  expect(await cleared.json()).toMatchObject({
    startsAt: null,
    booking: { status: "cancelled" },
  });
});

it("imports, deduplicates, marks and removes attendees for the owner only", async () => {
  const event = await create();
  const first = await events.importAttendees(advisor, event.id, {
    attendees: [
      { name: "Fictional One", email: "One@Example.test", studentId: "1" },
      { name: "Fictional Two", email: "two@example.test", present: true },
      { name: "Duplicate One", email: "one@example.test" },
    ],
  });
  expect(first).toMatchObject({
    added: 2,
    skipped: 1,
    event: { attendeeCount: 2, presentCount: 1 },
  });
  expect(first.event.attendees[0]).toMatchObject({
    email: "one@example.test",
    present: false,
  });
  const again = await events.importAttendees(advisor, event.id, {
    attendees: [{ name: "Again", studentId: "1" }, { name: "Fictional Three" }],
  });
  expect(again).toMatchObject({
    added: 1,
    skipped: 1,
    event: { attendeeCount: 3 },
  });
  const [one, two] = again.event.attendees;
  const marked = await events.updateAttendee(
    advisor,
    { eventId: event.id, attendeeId: one!.id },
    { present: true },
  );
  expect(marked.presentCount).toBe(2);
  await expect(
    events.updateAttendee(
      advisor,
      { eventId: event.id, attendeeId: one!.id },
      { email: "two@example.test" },
    ),
  ).rejects.toMatchObject({ status: 409 });
  const removed = await events.removeAttendee(advisor, {
    eventId: event.id,
    attendeeId: two!.id,
  });
  expect(removed.attendees.map(({ name }) => name)).toEqual(["Fictional One", "Fictional Three"]);
  const replaced = await events.importAttendees(advisor, event.id, {
    mode: "replace",
    attendees: [{ name: "Fresh list" }],
  });
  expect(replaced.event.attendees.map(({ name }) => name)).toEqual(["Fresh list"]);
  await expect(
    events.importAttendees(other, event.id, {
      attendees: [{ name: "Intruder" }],
    }),
  ).rejects.toMatchObject({ status: 404 });
  sessionUser = advisor;
  expect(
    (
      await send(`/${event.id}/attendees`, "POST", {
        attendees: [{ name: "x", email: "bad" }],
      })
    ).status,
  ).toBe(400);
  expect((await (await send()).json()).items[0]).not.toHaveProperty("attendees");
});
