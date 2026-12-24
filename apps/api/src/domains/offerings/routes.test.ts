import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type { CreateOfferingInput, OfferingDetailView, OfferingListItemView } from "./contract.js";
import {
  DuplicateOfferingError,
  OfferingReferenceError,
  OfferingHasAssignmentsError,
  InvalidOfferingError,
  OfferingChangedError,
  OfferingPublicationBlockedError,
  OfferingScheduleConflictError,
  OfferingSlotNotFoundError,
} from "./service.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

const termId = "c31000000000000000000001";
const offeringId = "c31000000000000000000023";

const listItem: OfferingListItemView = {
  id: offeringId,
  academicTermId: termId,
  academicTerm: {
    id: termId,
    name: "Winter 2026",
    academicYear: "2025/2026",
    season: "winter",
  },
  course: {
    code: "CSEN 501",
    name: "Computer Networks",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
  },
  revision: 2,
  published: true,
  slotCount: 2,
  maximumCapacity: 80,
  assignedStudentCount: 35,
  remainingCapacity: 45,
};

const detail: OfferingDetailView = {
  ...listItem,
  instructors: ["Dr. Networks"],
  eligibleGroups: [{ major: "CS", semester: 5 }],
  slots: [
    {
      id: "lecture-1-1",
      component: "lecture",
      groupNumber: "1",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1.101",
      instructor: "Dr. Networks",
      maximumCapacity: 40,
      assignedStudentCount: 15,
      remainingCapacity: 25,
    },
    {
      id: "tutorial-1-1",
      component: "tutorial",
      groupNumber: "1",
      sessionNumber: 1,
      day: 2,
      startTime: "10:45",
      endTime: "12:45",
      room: "C1.102",
      instructor: null,
      maximumCapacity: 40,
      assignedStudentCount: 20,
      remainingCapacity: 20,
    },
  ],
};

const user = (role: string, active = true) => ({
  id: "caller",
  name: "Caller",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});

async function start(sessionUser: unknown) {
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;
  const offerings = {
    listOfferingsForTerm: vi.fn(async () => [listItem]),
    getOfferingById: vi.fn(async (): Promise<OfferingDetailView | null> => detail),
    createOffering: vi.fn(
      async (_input: CreateOfferingInput): Promise<OfferingDetailView> => detail,
    ),
    updateOffering: vi.fn(async (): Promise<OfferingDetailView | null> => ({
      ...detail,
      revision: detail.revision + 1,
    })),
    deleteOffering: vi.fn(async () => true),
    deleteOfferingSlot: vi.fn(async (): Promise<OfferingDetailView | null> => ({
      ...detail,
      revision: detail.revision + 1,
      slots: detail.slots.slice(1),
    })),
    setOfferingPublication: vi.fn(
      async (_offeringId: string, published: boolean): Promise<OfferingDetailView | null> => ({
        ...detail,
        published,
      }),
    ),
    duplicateOfferings: vi.fn(async () => duplicationResult),
  };
  server = createApp(auth, { offerings }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    offerings,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/offerings`,
  };
}

describe("course offerings HTTP boundary", () => {
  it("lets administrators list offerings for a term with computed capacity", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await fetch(`${url}?academicTermId=${termId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([listItem]);
    expect(offerings.listOfferingsForTerm).toHaveBeenCalledWith(termId);
  });

  it("returns an empty list for a term with no offerings", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.listOfferingsForTerm.mockResolvedValueOnce([]);
    const response = await fetch(`${url}?academicTermId=${termId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it("lets administrators view one offering with all slot information", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await fetch(`${url}/${offeringId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(detail);
    expect(offerings.getOfferingById).toHaveBeenCalledWith(offeringId);
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive callers",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await fetch(`${url}?academicTermId=${termId}`)).status).toBe(401);
      expect((await fetch(`${url}/${offeringId}`)).status).toBe(401);
      expect(offerings.listOfferingsForTerm).not.toHaveBeenCalled();
      expect(offerings.getOfferingById).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from viewing offerings",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await fetch(`${url}?academicTermId=${termId}`)).status).toBe(403);
      expect((await fetch(`${url}/${offeringId}`)).status).toBe(403);
      expect(offerings.listOfferingsForTerm).not.toHaveBeenCalled();
      expect(offerings.getOfferingById).not.toHaveBeenCalled();
    },
  );

  it("validates offering query and path identifiers", async () => {
    const { offerings, url } = await start(user("administrator"));
    expect((await fetch(`${url}?academicTermId=invalid`)).status).toBe(400);
    expect((await fetch(url)).status).toBe(400);
    expect((await fetch(`${url}/invalid`)).status).toBe(400);
    expect(offerings.listOfferingsForTerm).not.toHaveBeenCalled();
    expect(offerings.getOfferingById).not.toHaveBeenCalled();
  });

  it("returns not found when an offering does not exist", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.getOfferingById.mockResolvedValueOnce(null);
    const response = await fetch(`${url}/${offeringId}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Course offering not found." });
  });
});

describe("course offering creation HTTP boundary", () => {
  const validBody = () => ({
    academicTermId: termId,
    courseCode: "CSEN 501",
    instructors: ["Dr. Networks"],
    eligibleGroups: [{ major: "CS", semester: 5 }],
    published: true,
    slots: [
      {
        component: "lecture",
        groupNumber: "1",
        day: 0,
        startTime: "08:30",
        endTime: "10:30",
        room: "C1.101",
        maximumCapacity: 40,
      },
      {
        component: "tutorial",
        groupNumber: "1",
        day: 2,
        startTime: "10:45",
        endTime: "12:45",
        room: "C1.102",
        maximumCapacity: 40,
      },
      {
        component: "lab",
        groupNumber: "1",
        day: 3,
        startTime: "13:00",
        endTime: "14:30",
        room: "C7.201",
        maximumCapacity: 20,
      },
    ],
  });

  const post = (url: string, body: unknown, origin: string | null = "http://localhost:5173") =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  it("lets administrators create an offering with lecture, tutorial and lab slots", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await post(url, validBody());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(detail);
    expect(offerings.createOffering).toHaveBeenCalledWith(validBody());
  });

  it("trims text fields before they reach the service", async () => {
    const { offerings, url } = await start(user("administrator"));
    const body = validBody();
    body.courseCode = "  CSEN 501  ";
    body.instructors = ["  Dr. Networks "];
    body.eligibleGroups = [{ major: " CS ", semester: 5 }];
    body.slots[0] = { ...body.slots[0]!, groupNumber: " 1 ", room: " C1.101 " };
    expect((await post(url, body)).status).toBe(201);
    expect(offerings.createOffering).toHaveBeenCalledWith(validBody());
  });

  it("ignores client-supplied system-owned capacity and slot identity fields", async () => {
    const { offerings, url } = await start(user("administrator"));
    const body = validBody();
    const tampered = {
      ...body,
      revision: 9,
      slots: body.slots.map((slot) => ({
        ...slot,
        id: "lecture-9-9",
        sessionNumber: 9,
        instructor: "Someone",
        assignedStudentCount: 35,
        remainingCapacity: 999,
      })),
    };
    expect((await post(url, tampered)).status).toBe(201);
    const received = offerings.createOffering.mock.calls[0]![0];
    expect(received).toEqual(validBody());
    for (const slot of received.slots) {
      expect(slot).not.toHaveProperty("assignedStudentCount");
      expect(slot).not.toHaveProperty("remainingCapacity");
      expect(slot).not.toHaveProperty("id");
      expect(slot).not.toHaveProperty("sessionNumber");
    }
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive creators",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await post(url, validBody())).status).toBe(401);
      expect(offerings.createOffering).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from creating offerings",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await post(url, validBody())).status).toBe(403);
      expect(offerings.createOffering).not.toHaveBeenCalled();
    },
  );

  it("rejects creation from untrusted origins", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await post(url, validBody(), "https://attacker.example");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Untrusted request origin." });
    expect(offerings.createOffering).not.toHaveBeenCalled();
  });

  type Body = ReturnType<typeof validBody>;
  const withSlot = (change: Record<string, unknown>) => (body: Body) => ({
    ...body,
    slots: [{ ...body.slots[0]!, ...change }],
  });
  const without = (key: keyof Body) => (body: Body) =>
    Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));

  it.each<[string, (body: Body) => unknown, string]>([
    ["a missing course", without("courseCode"), "expected string"],
    ["a blank course", (body) => ({ ...body, courseCode: "  " }), "Select a catalogue course."],
    ["a missing term", without("academicTermId"), "expected string"],
    [
      "a malformed term",
      (body) => ({ ...body, academicTermId: "term-1" }),
      "Invalid academic term identifier.",
    ],
    ["no instructors", (body) => ({ ...body, instructors: [] }), "Assign at least one instructor."],
    [
      "a blank instructor",
      (body) => ({ ...body, instructors: [" "] }),
      "Instructor name cannot be empty.",
    ],
    [
      "no eligible groups",
      (body) => ({ ...body, eligibleGroups: [] }),
      "Add at least one eligible major/semester group.",
    ],
    [
      "a blank eligible major",
      (body) => ({ ...body, eligibleGroups: [{ major: " ", semester: 5 }] }),
      "Eligible major is required.",
    ],
    [
      "an eligible semester below 1",
      (body) => ({ ...body, eligibleGroups: [{ major: "CS", semester: 0 }] }),
      "Eligible semester must be between 1 and 10.",
    ],
    [
      "an eligible semester above 10",
      (body) => ({ ...body, eligibleGroups: [{ major: "CS", semester: 11 }] }),
      "Eligible semester must be between 1 and 10.",
    ],
    [
      "a fractional eligible semester",
      (body) => ({ ...body, eligibleGroups: [{ major: "CS", semester: 2.5 }] }),
      "Eligible semester must be an integer.",
    ],
    ["a missing published status", without("published"), "expected boolean"],
    [
      "a non-boolean published status",
      (body) => ({ ...body, published: "yes" }),
      "expected boolean",
    ],
    [
      "no slots",
      (body) => ({ ...body, slots: [] }),
      "Add at least one lecture, tutorial or lab group.",
    ],
    ["an invalid slot type", withSlot({ component: "seminar" }), "lecture"],
    ["a blank group number", withSlot({ groupNumber: " " }), "Group number is required."],
    [
      "a day below Sunday",
      withSlot({ day: -1 }),
      "Day must be between Sunday (0) and Saturday (6).",
    ],
    [
      "a day above Saturday",
      withSlot({ day: 7 }),
      "Day must be between Sunday (0) and Saturday (6).",
    ],
    ["a fractional day", withSlot({ day: 1.5 }), "Day must be a whole number."],
    ["a malformed start time", withSlot({ startTime: "8:30" }), "Use a 24-hour HH:MM time."],
    ["a malformed end time", withSlot({ endTime: "25:00" }), "Use a 24-hour HH:MM time."],
    [
      "an end time before the start time",
      withSlot({ startTime: "10:30", endTime: "08:30" }),
      "A slot must start before it ends.",
    ],
    [
      "an end time equal to the start time",
      withSlot({ startTime: "10:30", endTime: "10:30" }),
      "A slot must start before it ends.",
    ],
    ["a blank room", withSlot({ room: "  " }), "Room is required."],
    ["a zero capacity", withSlot({ maximumCapacity: 0 }), "Maximum capacity must be at least 1."],
    [
      "a negative capacity",
      withSlot({ maximumCapacity: -5 }),
      "Maximum capacity must be at least 1.",
    ],
    [
      "a fractional capacity",
      withSlot({ maximumCapacity: 12.5 }),
      "Maximum capacity must be a whole number.",
    ],
  ])("rejects %s", async (_label, change, message) => {
    const { offerings, url } = await start(user("administrator"));
    const response = await post(url, change(validBody()));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { message: string }).message).toContain(message);
    expect(offerings.createOffering).not.toHaveBeenCalled();
  });

  it("returns bad request when the course or term does not exist", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.createOffering.mockRejectedValueOnce(
      new OfferingReferenceError("The selected course does not exist in the course catalogue."),
    );
    const response = await post(url, validBody());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "The selected course does not exist in the course catalogue.",
    });
  });

  it("returns conflict when the course already has an offering in the term", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.createOffering.mockRejectedValueOnce(new DuplicateOfferingError());
    const response = await post(url, validBody());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: "This course already has an offering in the selected academic term.",
    });
  });

  it("returns conflict when a new offering overlaps an assigned resource", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.createOffering.mockRejectedValueOnce(
      new OfferingScheduleConflictError("The selected room is already in use."),
    );
    const response = await post(url, validBody());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: "The selected room is already in use.",
    });
  });
});

describe("course offering update", () => {
  const changes = {
    published: true,
    instructors: ["Dr. Networks", "Dr. Routing"],
    eligibleGroups: [{ major: "CS", semester: 5 }],
    slots: [
      {
        id: "lecture-1-1",
        component: "lecture",
        groupNumber: "1",
        sessionNumber: 1,
        day: 1,
        startTime: "09:00",
        endTime: "11:00",
        room: "C1.201",
        instructor: "Dr. Routing",
        maximumCapacity: 45,
      },
    ],
  } as const;

  async function patch(
    url: string,
    body: unknown,
    origin: string | null = "http://localhost:5173",
    offering = offeringId,
  ) {
    return fetch(`${url}/${offering}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });
  }

  it("lets an administrator update an offering and returns the next revision", async () => {
    const { offerings, url } = await start(user("administrator"));
    const updated = { ...detail, revision: detail.revision + 1, published: true };
    offerings.updateOffering.mockResolvedValueOnce(updated);
    const response = await patch(url, changes);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(updated);
    expect(offerings.updateOffering).toHaveBeenCalledWith(offeringId, changes);
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive callers",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await patch(url, changes)).status).toBe(401);
      expect(offerings.updateOffering).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from updating offerings",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await patch(url, changes)).status).toBe(403);
      expect(offerings.updateOffering).not.toHaveBeenCalled();
    },
  );

  it("rejects writes from untrusted origins", async () => {
    const { offerings, url } = await start(user("administrator"));
    expect((await patch(url, changes, null)).status).toBe(403);
    expect((await patch(url, changes, "https://untrusted.example")).status).toBe(403);
    expect(offerings.updateOffering).not.toHaveBeenCalled();
  });

  it("validates path identifiers and update payloads", async () => {
    const { offerings, url } = await start(user("administrator"));
    expect((await patch(url, changes, undefined, "invalid")).status).toBe(400);
    expect((await patch(url, {})).status).toBe(400);
    expect((await patch(url, { slots: [{ ...changes.slots[0], endTime: "08:00" }] })).status).toBe(
      400,
    );
    expect((await patch(url, { slots: [changes.slots[0], { ...changes.slots[0] }] })).status).toBe(
      400,
    );
    expect(offerings.updateOffering).not.toHaveBeenCalled();
  });

  it("returns not found when the offering does not exist", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.updateOffering.mockResolvedValueOnce(null);
    const response = await patch(url, changes);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Course offering not found." });
  });

  it.each([
    [
      new InvalidOfferingError("lecture-1-1: maximum capacity cannot be below assigned students."),
      400,
    ],
    [new OfferingScheduleConflictError("This update would invalidate existing schedules."), 409],
    [new OfferingChangedError(), 409],
  ])("maps %s to HTTP %s", async (error, status) => {
    const { offerings, url } = await start(user("administrator"));
    offerings.updateOffering.mockRejectedValueOnce(error);
    const response = await patch(url, changes);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ message: error.message });
  });
});

describe("course offering deletion", () => {
  async function remove(
    url: string,
    origin: string | null = "http://localhost:5173",
    offering = offeringId,
  ) {
    return fetch(`${url}/${offering}`, {
      method: "DELETE",
      headers: origin ? { Origin: origin } : {},
    });
  }

  async function removeSlot(
    url: string,
    slot = "lecture-1-1",
    origin: string | null = "http://localhost:5173",
    offering = offeringId,
  ) {
    return fetch(`${url}/${offering}/slots/${slot}`, {
      method: "DELETE",
      headers: origin ? { Origin: origin } : {},
    });
  }

  it("lets an administrator delete an unassigned offering", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await remove(url);
    expect(response.status).toBe(204);
    expect(offerings.deleteOffering).toHaveBeenCalledWith(offeringId);
  });

  it("lets an administrator delete an unassigned slot and returns the revised offering", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await removeSlot(url);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revision: detail.revision + 1 });
    expect(offerings.deleteOfferingSlot).toHaveBeenCalledWith(offeringId, "lecture-1-1");
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive callers",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await remove(url)).status).toBe(401);
      expect((await removeSlot(url)).status).toBe(401);
      expect(offerings.deleteOffering).not.toHaveBeenCalled();
      expect(offerings.deleteOfferingSlot).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from deleting offerings or slots",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await remove(url)).status).toBe(403);
      expect((await removeSlot(url)).status).toBe(403);
      expect(offerings.deleteOffering).not.toHaveBeenCalled();
      expect(offerings.deleteOfferingSlot).not.toHaveBeenCalled();
    },
  );

  it("rejects deletes from untrusted origins", async () => {
    const { offerings, url } = await start(user("administrator"));
    expect((await remove(url, null)).status).toBe(403);
    expect((await removeSlot(url, "lecture-1-1", "https://untrusted.example")).status).toBe(403);
    expect(offerings.deleteOffering).not.toHaveBeenCalled();
    expect(offerings.deleteOfferingSlot).not.toHaveBeenCalled();
  });

  it("validates path identifiers before deleting", async () => {
    const { offerings, url } = await start(user("administrator"));
    expect((await remove(url, undefined, "invalid")).status).toBe(400);
    expect((await removeSlot(url, "x".repeat(81))).status).toBe(400);
    expect((await removeSlot(url, "lecture-1-1", undefined, "invalid")).status).toBe(400);
    expect(offerings.deleteOffering).not.toHaveBeenCalled();
    expect(offerings.deleteOfferingSlot).not.toHaveBeenCalled();
  });

  it("returns not found for missing offerings and slots", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.deleteOffering.mockResolvedValueOnce(false);
    expect((await remove(url)).status).toBe(404);
    offerings.deleteOfferingSlot.mockResolvedValueOnce(null);
    expect((await removeSlot(url)).status).toBe(404);
    offerings.deleteOfferingSlot.mockRejectedValueOnce(new OfferingSlotNotFoundError());
    const slotResponse = await removeSlot(url);
    expect(slotResponse.status).toBe(404);
    expect(await slotResponse.json()).toEqual({ message: "Course offering slot not found." });
  });

  it("blocks deleting offerings or slots while assignments still exist", async () => {
    const { offerings, url } = await start(user("administrator"));
    const error = new OfferingHasAssignmentsError(
      "This slot has assigned students. Move or remove those assignments before deleting it.",
    );
    offerings.deleteOffering.mockRejectedValueOnce(error);
    offerings.deleteOfferingSlot.mockRejectedValueOnce(error);
    expect((await remove(url)).status).toBe(409);
    const slotResponse = await removeSlot(url);
    expect(slotResponse.status).toBe(409);
    expect(await slotResponse.json()).toEqual({ message: error.message });
  });

  it("explains why a published offering's required slot cannot be deleted", async () => {
    const { offerings, url } = await start(user("administrator"));
    const error = new InvalidOfferingError(
      "Add at least one lecture group with 1 session before publishing.",
    );
    offerings.deleteOfferingSlot.mockRejectedValueOnce(error);

    const response = await removeSlot(url);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: error.message });
  });
});

describe("course offering publication HTTP boundary", () => {
  const publish = (
    url: string,
    body: unknown,
    id = offeringId,
    origin: string | null = "http://localhost:5173",
  ) =>
    fetch(`${url}/${id}/publication`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  it.each([true, false])("lets administrators set published to %s", async (published) => {
    const { offerings, url } = await start(user("administrator"));
    const response = await publish(url, { published });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...detail, published });
    expect(offerings.setOfferingPublication).toHaveBeenCalledWith(offeringId, published);
  });

  it("passes only the publication state to the service, ignoring other offering fields", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await publish(url, {
      published: true,
      _id: "c31000000000000000000099",
      academicTermId: "c31000000000000000000098",
      courseCode: "HACK 101",
      instructors: ["Someone else"],
      eligibleGroups: [{ major: "DMET", semester: 1 }],
      slots: [],
      revision: 99,
      seedTag: "tampered",
      createdAt: "2020-01-01T00:00:00.000Z",
      assignedStudentCount: 5,
      remainingCapacity: 999,
    });
    expect(response.status).toBe(200);
    expect(offerings.setOfferingPublication).toHaveBeenCalledTimes(1);
    expect(offerings.setOfferingPublication.mock.calls[0]).toEqual([offeringId, true]);
    expect(offerings.updateOffering).not.toHaveBeenCalled();
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive callers",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await publish(url, { published: true })).status).toBe(401);
      expect(offerings.setOfferingPublication).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from changing publication",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await publish(url, { published: false })).status).toBe(403);
      expect(offerings.setOfferingPublication).not.toHaveBeenCalled();
    },
  );

  it("rejects publication changes from untrusted origins", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await publish(url, { published: true }, offeringId, "https://evil.example");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Untrusted request origin." });
    expect(offerings.setOfferingPublication).not.toHaveBeenCalled();
  });

  it("rejects malformed offering identifiers", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await publish(url, { published: true }, "invalid");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Invalid offering identifier." });
    expect(offerings.setOfferingPublication).not.toHaveBeenCalled();
  });

  it.each([{}, { published: "true" }, { published: 1 }, { published: null }])(
    "rejects an invalid publication state %j",
    async (body) => {
      const { offerings, url } = await start(user("administrator"));
      const response = await publish(url, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        message: "Choose whether the offering is published.",
      });
      expect(offerings.setOfferingPublication).not.toHaveBeenCalled();
    },
  );

  it("returns not found for a missing offering", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.setOfferingPublication.mockResolvedValueOnce(null);
    const response = await publish(url, { published: true });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Course offering not found." });
  });

  it.each([
    new OfferingPublicationBlockedError(
      "This offering cannot be unpublished because it is used by a processed schedule.",
    ),
    new OfferingChangedError(),
  ])("maps a blocked or concurrent change to conflict: %s", async (error) => {
    const { offerings, url } = await start(user("administrator"));
    offerings.setOfferingPublication.mockRejectedValueOnce(error);
    const response = await publish(url, { published: false });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: error.message });
  });
});

const duplicationResult = {
  sourceTerm: {
    id: "c31000000000000000000011",
    name: "Winter 2025",
    academicYear: "2025/2026",
    season: "winter" as const,
  },
  targetTerm: {
    id: termId,
    name: "Spring 2026",
    academicYear: "2025/2026",
    season: "spring" as const,
  },
  copied: [
    {
      offeringId: offeringId,
      courseCode: "CSEN 501",
      conflicts: [
        {
          kind: "room" as const,
          message: "Room H1 overlaps CSEN 502.",
          courseCode: "CSEN 501",
          slotId: "lecture-1-1",
          component: "lecture" as const,
          groupNumber: "1",
          conflictingCourseCode: "CSEN 502",
          conflictingSlotId: "lecture-1-1",
          conflictingComponent: "lecture" as const,
          conflictingGroupNumber: "1",
        },
      ],
    },
  ],
  skipped: [{ courseCode: "MATH 501", reason: "already-exists" as const }],
};

describe("duplicate course offerings HTTP boundary", () => {
  const body = {
    sourceAcademicYear: "2025/2026",
    sourceSeason: "winter",
    targetAcademicTermId: termId,
  };
  const duplicate = (
    url: string,
    payload: unknown,
    origin: string | null = "http://localhost:5173",
  ) =>
    fetch(`${url}/duplications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(payload),
    });

  it("lets an administrator duplicate from a source year and season into a target term", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await duplicate(url, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(duplicationResult);
    expect(offerings.duplicateOfferings).toHaveBeenCalledWith(body);
  });

  it.each([null, user("administrator", false)])(
    "rejects unauthenticated or inactive duplication",
    async (sessionUser) => {
      const { offerings, url } = await start(sessionUser);
      expect((await duplicate(url, body)).status).toBe(401);
      expect(offerings.duplicateOfferings).not.toHaveBeenCalled();
    },
  );

  it.each(["normal-student", "advising-student", "advisor", "coordinator"])(
    "forbids %s from duplicating offerings",
    async (role) => {
      const { offerings, url } = await start(user(role));
      expect((await duplicate(url, body)).status).toBe(403);
      expect(offerings.duplicateOfferings).not.toHaveBeenCalled();
    },
  );

  it("rejects duplication from an untrusted origin", async () => {
    const { offerings, url } = await start(user("administrator"));
    const response = await duplicate(url, body, "https://attacker.example");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Untrusted request origin." });
    expect(offerings.duplicateOfferings).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...body, sourceAcademicYear: "2025-2026" }, "Academic year must look like 2026/2027."],
    [
      { ...body, sourceAcademicYear: "2025/2027" },
      "Academic year must span two consecutive years.",
    ],
    [{ ...body, sourceSeason: "autumn" }, undefined],
    [{ ...body, targetAcademicTermId: "not-an-id" }, "Invalid academic term identifier."],
    [{}, undefined],
  ])("rejects invalid duplication input %j", async (payload, message) => {
    const { offerings, url } = await start(user("administrator"));
    const response = await duplicate(url, payload);
    expect(response.status).toBe(400);
    if (message) expect(await response.json()).toEqual({ message });
    expect(offerings.duplicateOfferings).not.toHaveBeenCalled();
  });

  it("maps a missing or non-previous term to a validation error", async () => {
    const { offerings, url } = await start(user("administrator"));
    offerings.duplicateOfferings.mockRejectedValueOnce(
      new OfferingReferenceError("The selected source term does not exist."),
    );
    const missing = await duplicate(url, body);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({
      message: "The selected source term does not exist.",
    });

    offerings.duplicateOfferings.mockRejectedValueOnce(
      new InvalidOfferingError(
        "Choose a previous term. The source term must start before the target term.",
      ),
    );
    const future = await duplicate(url, body);
    expect(future.status).toBe(400);
    expect(await future.json()).toEqual({
      message: "Choose a previous term. The source term must start before the target term.",
    });
  });
});
