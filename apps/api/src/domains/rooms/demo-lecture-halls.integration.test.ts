import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CourseOffering } from "../offerings/model.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { Room } from "./model.js";
import { RoomBlock, RoomReservation } from "./occupancy-model.js";
import { provisionDemoLectureHalls, previewDemoLectureHalls } from "./demo-lecture-halls.js";
import { roomService } from "./service.js";
import { roomAvailabilityService } from "./availability-service.js";
import { createRoomReservationService } from "./reservation-service.js";
import { roomSchema } from "./contract.js";
let mongo: MongoMemoryReplSet;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), {
    dbName: "chronos_demo_halls_test",
    monitorCommands: true,
  });
  // Wait for Mongoose startup so its index creation is outside the read-only preview check.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}, 60_000);
beforeEach(async () => {
  await Promise.all([
    Room.deleteMany({}),
    CourseOffering.deleteMany({}),
    RoomBlock.deleteMany({}),
    RoomReservation.deleteMany({}),
  ]);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
async function teaching() {
  return CourseOffering.create({
    academicTermId: "fictional-term",
    courseCode: "DEMO 1",
    seedTag: demoSeedTag,
    published: true,
    revision: 1,
    instructors: [],
    eligibleGroups: [],
    slots: [
      {
        id: "lecture-1-1",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 3,
        startTime: "08:00",
        endTime: "09:00",
        room: "C1.101",
        maximumCapacity: 40,
        assignedStudentCount: 0,
      },
      {
        id: "lecture-2-1",
        component: "lecture",
        groupNumber: "2",
        sessionNumber: 1,
        day: 3,
        startTime: "08:00",
        endTime: "09:00",
        room: "C2.101",
        maximumCapacity: 60,
        assignedStudentCount: 0,
      },
      {
        id: "tutorial-1-1",
        component: "tutorial",
        groupNumber: "1",
        sessionNumber: 1,
        day: 3,
        startTime: "10:00",
        endTime: "11:00",
        room: "C1.101",
        maximumCapacity: 999,
        assignedStudentCount: 0,
      },
    ],
  });
}
it("previews without writes and inserts typed, closed halls without relocating lessons", async () => {
  await teaching();
  const before = await CourseOffering.find().lean();
  const commands: string[] = [],
    client = mongoose.connection.getClient();
  const listener = (event: { commandName: string }) => commands.push(event.commandName);
  client.on("commandStarted", listener);
  try {
    expect((await previewDemoLectureHalls()).newHalls.map((hall) => hall.capacity)).toEqual([
      40, 60,
    ]);
  } finally {
    client.off("commandStarted", listener);
  }
  expect(
    commands.some((command) => ["insert", "update", "create", "createIndexes"].includes(command)),
  ).toBe(false);
  const result = await provisionDemoLectureHalls();
  expect(result.created.map((hall) => hall.code)).toEqual(["H1", "H2"]);
  for (const hall of await Room.find().lean())
    expect(hall).toMatchObject({
      locationType: "lecture-hall",
      seedTag: demoSeedTag,
      bookable: false,
      reviewedAt: null,
      facilities: [],
      building: "Lecture Centre",
    });
  expect(await CourseOffering.find().lean()).toEqual(before);
  const view = roomSchema.parse(await roomService.getRoom(result.created[0]!.id));
  expect(view.locationType).toBe("lecture-hall");
});
it("is repeatable and preserves every existing hall field on re-provision", async () => {
  await teaching();
  await provisionDemoLectureHalls();
  const before = await Room.find().sort({ code: 1 }).lean();
  expect((await provisionDemoLectureHalls()).created).toEqual([]);
  expect(await Room.find().sort({ code: 1 }).lean()).toEqual(before);
});
it("preserves unrelated name/alias claims, archived halls and staff-edited metadata", async () => {
  await teaching();
  const foreign = await Room.create({
    code: "Foreign room",
    building: "Recorded building",
    capacity: 100,
    aliases: ["H1"],
    aliasKeys: ["h1"],
    active: true,
  });
  const archived = await Room.create({
    code: "H2",
    building: "Archived",
    capacity: 50,
    locationType: "lecture-hall",
    seedTag: demoSeedTag,
    aliases: ["H2"],
    aliasKeys: ["h2"],
    active: false,
  });
  const before = await Room.find().sort({ code: 1 }).lean();
  expect((await provisionDemoLectureHalls()).created.map((hall) => hall.code)).toEqual([
    "H3",
    "H4",
  ]);
  expect(
    await Room.find({ _id: { $in: [foreign.id, archived.id] } })
      .sort({ code: 1 })
      .lean(),
  ).toEqual(before);
});
it("serializes competing provisioners so they cannot duplicate the inventory", async () => {
  await teaching();
  const results = await Promise.all([provisionDemoLectureHalls(), provisionDemoLectureHalls()]);
  expect(results.flatMap((result) => result.created)).toHaveLength(2);
  expect(await Room.countDocuments()).toBe(2);
});
it("rolls back newly inserted halls when a later operation fails", async () => {
  await teaching();
  const original = Room.insertMany.bind(Room);
  vi.spyOn(Room, "insertMany").mockImplementationOnce(async (doc: unknown, options?: unknown) => {
    await original(doc as never, options as mongoose.InsertManyOptions);
    throw new Error("Fictional failure after insert");
  });
  await expect(provisionDemoLectureHalls()).rejects.toThrow("Fictional failure after insert");
  expect(await Room.countDocuments()).toBe(0);
});
it.each(["normal-student", "advising-student", "advisor"])(
  "keeps halls unavailable to %s even if old booking flags were set",
  async (role) => {
    await teaching();
    const result = await provisionDemoLectureHalls(),
      id = result.created[0]!.id;
    await expect(roomService.reviewRoom(id, 1, "fictional-staff")).rejects.toThrow(
      "Lecture halls cannot be enabled",
    );
    await Room.updateOne(
      { _id: id },
      {
        $set: {
          bookable: true,
          reviewedAt: new Date(),
          openingHours: [{ day: 3, startTime: "08:00", endTime: "18:00" }],
        },
      },
    );
    expect(
      (
        await roomAvailabilityService.findAvailability({
          date: "2030-01-02",
          durationMinutes: 30,
          attendance: 1,
          facilities: [],
          limit: 10,
          offset: 0,
        })
      ).total,
    ).toBe(0);
    const service = createRoomReservationService({ now: () => new Date("2030-01-01T06:00:00Z") });
    await expect(
      service.createReservation(
        {
          id: "fictional-owner",
          email: role === "advisor" ? "fiction@chronos.example" : "fiction@student.chronos.example",
          role,
          active: true,
        },
        {
          roomId: id,
          startsAt: "2030-01-02T08:00:00Z",
          endsAt: "2030-01-02T08:30:00Z",
          purpose: "Fictional booking",
          attendance: 1,
          requestKey: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({ status: 403 });
  },
);
it("leaves legacy ordinary-room records and their API compatibility intact", async () => {
  const id = new mongoose.Types.ObjectId();
  await Room.collection.insertOne({
    _id: id,
    code: "C1.101",
    building: "C",
    capacity: 40,
    aliases: ["C1.101"],
    aliasKeys: ["c1.101"],
    facilities: [],
    openingHours: [],
    active: true,
    bookable: false,
    revision: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  expect(roomSchema.parse(await roomService.getRoom(id.toString())).locationType).toBe("room");
  expect((await Room.collection.findOne({ _id: id }))?.locationType).toBeUndefined();
  expect((await provisionDemoLectureHalls()).created).toEqual([]);
});
