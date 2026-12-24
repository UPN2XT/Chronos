import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import { RoomReservation } from "./occupancy-model.js";
import { createRoomReservationService } from "./reservation-service.js";
import { reservationQuerySchema } from "./reservation-contract.js";
import { cairoDay } from "../../infrastructure/cairo-time.js";

let mongo: MongoMemoryReplSet;
const service = createRoomReservationService({ now: () => new Date("2026-12-08T06:00:00Z") });
const actor = {
  id: "fictional-owner",
  role: "normal-student",
  active: true,
  email: "fictional@student.chronos.example",
};
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "chronos_personal_calendar_test" });
  await RoomReservation.init();
}, 60_000);
beforeEach(async () => {
  await RoomReservation.deleteMany({});
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
async function record(startsAt: Date, endsAt: Date, extra = {}) {
  return RoomReservation.create({
    roomId: "fictional-room",
    organizerId: actor.id,
    startsAt,
    endsAt,
    ...extra,
  });
}
it.each(["2026-04-24", "2026-10-29", "2026-12-09"])(
  "uses half-open Cairo day boundaries on %s",
  async (date) => {
    const { startsAt, endsAt } = cairoDay(date);
    const inside = await record(startsAt, new Date(startsAt.getTime() + 1800000));
    const overnight = await record(
      new Date(startsAt.getTime() - 1800000),
      new Date(startsAt.getTime() + 1),
    );
    await record(new Date(startsAt.getTime() - 1800000), startsAt);
    await record(endsAt, new Date(endsAt.getTime() + 1800000));
    await record(startsAt, endsAt, { organizerId: "someone-else" });
    const page = await service.listOwn(actor, {
      view: "all",
      dateFrom: date,
      dateTo: date,
      limit: 100,
      offset: 0,
    });
    expect(page.total).toBe(2);
    expect(page.items.map((item) => item.id).sort()).toEqual([inside.id, overnight.id].sort());
  },
);
it("keeps view, privacy and pagination scopes with month filters", async () => {
  await RoomReservation.insertMany(
    Array.from({ length: 12 }, (_, i) => ({
      roomId: "fictional-room",
      organizerId: actor.id,
      startsAt: new Date(`2026-12-${String(i + 9).padStart(2, "0")}T08:00:00Z`),
      endsAt: new Date(`2026-12-${String(i + 9).padStart(2, "0")}T09:00:00Z`),
    })),
  );
  await record(new Date("2026-12-09T08:00:00Z"), new Date("2026-12-09T09:00:00Z"), {
    status: "cancelled",
  });
  await record(new Date("2027-01-01T08:00:00Z"), new Date("2027-01-01T09:00:00Z"));
  const query = { dateFrom: "2026-12-01", dateTo: "2026-12-31", limit: 10, offset: 10 };
  expect(await service.listOwn(actor, { ...query, view: "upcoming" })).toMatchObject({
    total: 12,
    items: expect.any(Array),
  });
  expect((await service.listOwn(actor, { ...query, view: "upcoming" })).items).toHaveLength(2);
  expect((await service.listOwn(actor, { ...query, offset: 0, view: "history" })).total).toBe(1);
  expect((await service.listOwn({ ...actor, id: "other" }, { ...query, view: "all" })).total).toBe(
    0,
  );
  expect((await service.listOwn(actor, { view: "all", limit: 100, offset: 0 })).total).toBe(14);
});
it("rejects invalid, reversed and unsupported dates", () => {
  for (const dateFrom of ["2026-02-30", "1999-12-31", "2101-01-01", "no-date"])
    expect(reservationQuerySchema.safeParse({ dateFrom }).success).toBe(false);
  expect(
    reservationQuerySchema.safeParse({ dateFrom: "2027-01-01", dateTo: "2026-12-31" }).success,
  ).toBe(false);
});
