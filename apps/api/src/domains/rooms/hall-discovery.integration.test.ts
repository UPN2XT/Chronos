import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import express from "express";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, afterAll, expect, it } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { AccountIdentity } from "../accounts/model.js";
import { Notification } from "../notifications/model.js";
import { Room } from "./model.js";
import { RoomReservation } from "./occupancy-model.js";
import { HallRequest } from "./hall-request-model.js";
import { hallRequestsRouter } from "./hall-request-routes.js";
import { roomAvailabilityService } from "./availability-service.js";
import { createHallRequestService } from "./hall-request-service.js";
import { hallRequestQuerySchema } from "./hall-request-contract.js";
let mongo: MongoMemoryReplSet;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([
    Room.init(),
    HallRequest.init(),
    RoomReservation.init(),
    Notification.init(),
    AccountIdentity.init(),
  ]);
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
it("discovers permitted halls without exposing halls through ordinary-room search; pending requests remain nonblocking", async () => {
  const fields = {
    building: "Fictional campus",
    capacity: 20,
    active: true,
    bookable: true,
    reviewedAt: new Date(),
    reservationMode: "all-free" as const,
    facilities: ["Projector"],
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  };
  const hall = await Room.create({
    ...fields,
    code: "Fictional H1",
    locationType: "lecture-hall",
    aliases: ["H1"],
    aliasKeys: ["h1"],
  });
  await Room.create({ ...fields, code: "Fictional C1", aliases: ["C1"], aliasKeys: ["c1"] });
  const advisor = await AccountIdentity.create({
    name: "Fictional Advisor",
    email: "fictional@chronos.example",
    role: "advisor",
    active: true,
  });
  const actor = { id: advisor.id, email: advisor.email!, role: "advisor", active: true };
  const staff = await AccountIdentity.create({
    name: "Fictional Coordinator",
    email: "staff@chronos.example",
    role: "coordinator",
    active: true,
  });
  const service = createHallRequestService({ now: () => new Date("2030-01-01T06:00:00Z") });
  const submitted = await service.submit(actor, {
    roomId: hall.id,
    startsAt: "2030-01-02T08:00:00Z",
    endsAt: "2030-01-02T09:00:00Z",
    attendance: 5,
    purpose: "Fictional workshop",
    requestKey: randomUUID(),
  });
  const query = {
    date: "2030-01-02",
    durationMinutes: 30,
    attendance: 5,
    facilities: ["Projector"],
    limit: 10,
    offset: 0,
  };
  expect(
    (await roomAvailabilityService.findAvailability(query, "lecture-hall")).items.map(
      (room) => room.code,
    ),
  ).toEqual(["Fictional H1"]);
  expect(
    (await roomAvailabilityService.findAvailability(query)).items.map((room) => room.code),
  ).toEqual(["Fictional C1"]);
  const target = hallRequestQuerySchema.parse({ requestId: submitted.request.id });
  expect(
    (await service.list({ ...actor, id: new mongoose.Types.ObjectId().toString() }, target)).total,
  ).toBe(0);
  await HallRequest.updateOne(
    { _id: submitted.request.id },
    { $set: { organizerName: null, organizerEmail: null } },
  );
  const own = await service.list(actor, target);
  expect(own.items[0]).toMatchObject({
    organizerName: "Fictional Advisor",
    organizerEmail: "fictional@chronos.example",
  });
  expect((await Notification.findOne({ recipientUserId: staff.id }).lean())!.actionUrl).toBe(
    `/room-management/hall-requests?request=${submitted.request.id}`,
  );
  await Room.updateOne({ _id: hall.id }, { $set: { reservationMode: "closed" } });
  expect((await roomAvailabilityService.findAvailability(query, "lecture-hall")).total).toBe(0);
});
it("protects hall discovery by role at the HTTP boundary", async () => {
  let role = "normal-student";
  const auth = {
    api: {
      getSession: async () => ({
        user: {
          id: "fictional",
          role,
          active: true,
          email: role.endsWith("student")
            ? "fictional@student.chronos.example"
            : "fictional@chronos.example",
        },
      }),
    },
  } as unknown as Auth;
  const app = express();
  app.use("/api", hallRequestsRouter(auth));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/hall-requests/availability?date=2030-01-02`;
    for (role of ["normal-student", "advising-student", "coordinator"])
      expect((await fetch(url)).status).toBe(403);
    role = "advisor";
    expect((await fetch(url)).status).toBe(200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
