import mongoose from "mongoose";
import type { Auth } from "../src/infrastructure/auth.js";
import { cairoDay, cairoLocalParts, nextCalendarDate } from "../src/infrastructure/cairo-time.js";
import { StudentProfile } from "../src/domains/accounts/model.js";
import { Course } from "../src/domains/courses/model.js";
import { termService } from "../src/domains/terms/service.js";
import { createOffering } from "../src/domains/offerings/service.js";
import { roomService } from "../src/domains/rooms/service.js";
import { roomReservationService } from "../src/domains/rooms/reservation-service.js";
import { randomUUID } from "node:crypto";

export const roomDemoAccounts = [
  { role: "administrator", email: "rooms.admin@chronos.example", name: "Nadine Samir" },
  {
    role: "coordinator",
    email: "rooms.coordinator@chronos.example",
    name: "Omar Fathy",
  },
  {
    role: "normal-student",
    email: "rooms.normal@student.chronos.example",
    name: "Ahmed Hassan",
  },
  {
    role: "advising-student",
    email: "rooms.advising@student.chronos.example",
    name: "Hala Mahmoud",
  },
  { role: "advisor", email: "rooms.advisor@chronos.example", name: "Dr. Karim Nabil" },
] as const;

/** One fresh, isolated database per invocation. Never adopts existing identities or fixtures. */
export async function createRoomDemoData(auth: Auth, password: string, now = new Date()) {
  const db = mongoose.connection.db;
  if (
    process.env.NODE_ENV === "production" ||
    !db?.databaseName.startsWith("chronos_rooms_demo_") ||
    (
      await Promise.all(
        (await db.listCollections().toArray()).map(({ name }) =>
          db.collection(name).estimatedDocumentCount(),
        ),
      )
    ).some((count) => count > 0)
  )
    throw new Error(
      "Room demo requires an empty chronos_rooms_demo_* database outside production.",
    );
  if (password.length < 8 || password.length > 128)
    throw new Error("Use an 8–128 character demo password.");

  // Importing createApp registers production models; prepare indexes before transactional writes.
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
  const context = await auth.$context;
  const users = [];
  for (const account of roomDemoAccounts) {
    const user = await context.internalAdapter.createUser(
      {
        ...account,
        active: true,
        emailVerified: true,
        advisorMembershipActive: account.role === "advisor",
        seedTag: "isolated-room-demo",
      },
      { method: "admin" },
    );
    await context.internalAdapter.createAccount({
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: await context.password.hash(password),
    });
    users.push({ ...account, id: user.id, active: true });
  }
  const advisor = users.find((user) => user.role === "advisor")!;
  for (const [index, user] of users.filter((user) => user.role.endsWith("student")).entries()) {
    await StudentProfile.create({
      userId: user.id,
      studentId: `99-1000${index}`,
      faculty: "MET",
      major: "CS",
      currentSemester: 1,
      academicStanding: "good-academic-standing",
      enrollmentStatus: "active",
      assignedAdvisorId: user.role === "advising-student" ? advisor.id : null,
      seedTag: "isolated-room-demo",
    });
  }
  const date = nextCalendarDate(cairoLocalParts(now).date);
  const day = cairoDay(date);
  const year = Number(date.slice(0, 4));
  const term = await termService.createTerm({
    name: `Winter ${year}`,
    academicYear: `${year}/${year + 1}`,
    season: "winter",
    startsAt: new Date(now.getTime() - 86400000).toISOString(),
    endsAt: new Date(now.getTime() + 30 * 86400000).toISOString(),
    teachingStartsAt: day.startsAt.toISOString(),
    teachingEndsAt: new Date(now.getTime() + 28 * 86400000).toISOString(),
    advisingDeadline: new Date(now.getTime() + 20 * 86400000).toISOString(),
    swapDeadline: new Date(now.getTime() + 20 * 86400000).toISOString(),
  });
  for (const [code, name] of [
    ["MET 981", "Engineering Design"],
    ["MET 982", "Digital Media Systems"],
    ["MET 983", "Applied Computing"],
  ] as const)
    await Course.create({
      code,
      name,
      creditHours: 3,
      courseType: "core",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [1],
      offeringSeasons: ["winter"],
      prerequisites: [],
      requiredSessions: { lecture: 1, tutorial: 0, lab: 0 },
    });
  const offeringInput = {
    academicTermId: term.id,
    courseCode: "MET 981",
    instructors: ["Dr. Reem Amin"],
    eligibleGroups: [{ major: "CS", semester: 1 }],
    published: false,
    slots: [
      {
        component: "lecture" as const,
        groupNumber: "1",
        day: day.day,
        startTime: "10:00",
        endTime: "11:00",
        room: "LA-101",
        maximumCapacity: 8,
      },
    ],
  };
  const draft = await createOffering(offeringInput);
  await createOffering({
    ...offeringInput,
    courseCode: "MET 983",
    instructors: ["Dr. Ashraf Saleh"],
    slots: [{ ...offeringInput.slots[0]!, room: "LA-303" }],
  });
  await createOffering({
    ...offeringInput,
    courseCode: "MET 982",
    published: true,
    slots: [{ ...offeringInput.slots[0]!, startTime: "14:00", endTime: "15:00" }],
  });
  const roomInput = {
    building: "Learning Annex",
    capacity: 8,
    facilities: ["Whiteboard"],
    aliases: [],
    active: true,
    openingHours: Array.from({ length: 7 }, (_, day) => ({
      day,
      startTime: "08:00",
      endTime: "18:00",
    })),
  };
  const candidate = await roomService.createRoom({ ...roomInput, code: "LA-101" });
  const second = await roomService.createRoom({ ...roomInput, code: "LA-202" });
  const admin = users.find((user) => user.role === "administrator")!;
  const enabled = (await roomService.reviewRoom(second.id, second.revision, admin.id))!;
  const student = users.find((user) => user.role === "advising-student")!;
  const range = day.wallRanges("12:00", "13:00")[0]!;
  const booking = await roomReservationService.createReservation(student, {
    roomId: enabled.id,
    startsAt: range.startsAt.toISOString(),
    endsAt: range.endsAt.toISOString(),
    attendance: 3,
    purpose: "Project rehearsal",
    requestKey: randomUUID(),
  });
  return {
    date,
    users,
    term,
    candidate,
    enabled,
    draft,
    offeringInput,
    booking: booking.reservation,
  };
}
