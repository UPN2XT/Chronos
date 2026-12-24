import { Types } from "mongoose";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import type { CurrentAccount } from "../accounts/service.js";
import { Course } from "../courses/model.js";
import { CourseOffering } from "../offerings/model.js";
import { ScheduleWorkflow, StandardScheduleTemplate, StudentSchedule } from "../schedules/model.js";
import { AcademicTerm } from "../terms/model.js";
import { Notification } from "../notifications/model.js";
import { SwapMarketplaceMatch, SwapMatchReservation } from "./match-model.js";
import { SwapRequest } from "./model.js";

/**
 * Test fixture only: builds isolated marketplace terms on a real MongoDB connection.
 * Seat counters always equal the schedules that reference each slot, so the term
 * lock's one-time seat reconciliation never rewrites them during a test.
 */

const MAJOR = "CS";
const SEMESTER = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

type Component = "lecture" | "tutorial" | "lab";
type CourseShape = { suffix: string; components: readonly Component[] };

const COURSE_SHAPES: readonly CourseShape[] = [
  { suffix: "A", components: ["lecture", "tutorial"] },
  { suffix: "B", components: ["lecture", "lab"] },
];
const MEETING_TIMES = [
  ["08:30", "10:00"],
  ["10:15", "11:45"],
  ["12:00", "13:30"],
  ["13:45", "15:15"],
] as const;

let termSequence = 0;
let studentSequence = 0;
let requestClock = Date.now() - 30 * DAY_MS;

export type MarketplaceStudentSpec = {
  key: string;
  group: string;
  /** Open swap preference; omit or null to create the student without a request. */
  desired?: readonly string[] | null;
};

export type MarketplaceFixtureOptions = {
  groups?: readonly string[];
  students: readonly MarketplaceStudentSpec[];
  /** maximumCapacity equals assignedStudentCount on every occupied slot. */
  fullCapacity?: boolean;
  spareCapacity?: number;
  swapDeadline?: Date;
};

export type Assignment = { courseCode: string; offeringRevision: number; slotIds: string[] };

export type MarketplaceFixtureStudent = {
  key: string;
  group: string;
  userId: string;
  profileId: Types.ObjectId;
  scheduleId: string;
  templateId: string;
  requestId: Types.ObjectId | null;
  account: CurrentAccount;
};

export type MarketplaceFixture = {
  termId: string;
  courseCodes: string[];
  groups: string[];
  templates: Map<string, { id: Types.ObjectId; assignments: Assignment[] }>;
  students: Map<string, MarketplaceFixtureStudent>;
  fullCapacity: boolean;
  student(key: string): MarketplaceFixtureStudent;
  keyForUser(userId: string): string;
};

export const fixtureCoordinator: CurrentAccount = {
  id: new Types.ObjectId().toString(),
  name: "Fictional Coordinator",
  email: "marketplace.coordinator@chronos.example",
  role: "coordinator",
};

function slotId(component: Component, group: string) {
  return `${component.slice(0, 3).toUpperCase()}${group}`;
}

function groupDay(groups: readonly string[], group: string) {
  return Math.max(0, groups.indexOf(group)) % 6;
}

function groupAssignments(courseCodes: readonly string[], group: string): Assignment[] {
  return COURSE_SHAPES.map((shape, index) => ({
    courseCode: courseCodes[index]!,
    offeringRevision: 1,
    slotIds: shape.components.map((component) => slotId(component, group)),
  }));
}

function sessionSnapshots(
  courseCodes: readonly string[],
  groups: readonly string[],
  group: string,
) {
  const day = groupDay(groups, group);
  let meeting = 0;
  return COURSE_SHAPES.flatMap((shape, index) =>
    shape.components.map((component) => {
      const [startTime, endTime] = MEETING_TIMES[meeting++]!;
      const courseCode = courseCodes[index]!;
      return {
        id: `${courseCode}:${slotId(component, group)}`,
        courseCode,
        courseName: `Fictional ${courseCode}`,
        component,
        groupNumber: group,
        sessionNumber: 1,
        day,
        startTime,
        endTime,
        room: `R-${group}-${meeting}`,
        instructor: "Dr. Fiction",
      };
    }),
  );
}

export async function createAcademicTerm(swapDeadline = new Date(Date.now() + 30 * DAY_MS)) {
  const index = ++termSequence;
  const now = Date.now();
  const term = await AcademicTerm.create({
    name: `Fictional marketplace term ${index}`,
    academicYear: `${4000 + index}-${4001 + index}`,
    season: "winter",
    startsAt: new Date(now - 10 * DAY_MS + index * 1000),
    endsAt: new Date(now + 120 * DAY_MS),
    teachingStartsAt: new Date(now - 5 * DAY_MS),
    teachingEndsAt: new Date(now + 100 * DAY_MS),
    advisingDeadline: new Date(now + 20 * DAY_MS),
    swapDeadline,
  });
  return { termId: term._id.toString(), index };
}

export async function createMarketplaceFixture(
  options: MarketplaceFixtureOptions,
): Promise<MarketplaceFixture> {
  const groups = [...(options.groups ?? ["1", "2", "3"])];
  const { termId, index } = await createAcademicTerm(options.swapDeadline);
  const courseCodes = COURSE_SHAPES.map((shape) => `MKT${index}${shape.suffix}`);
  const occupancy = new Map<string, number>();
  for (const spec of options.students) {
    occupancy.set(spec.group, (occupancy.get(spec.group) ?? 0) + 1);
  }
  const spare = options.spareCapacity ?? 5;
  const fullCapacity = options.fullCapacity === true;

  await Course.insertMany(
    COURSE_SHAPES.map((shape, courseIndex) => ({
      code: courseCodes[courseIndex]!,
      name: `Fictional ${courseCodes[courseIndex]!}`,
      creditHours: 3,
      courseType: "core",
      faculty: "MET",
      majors: [MAJOR],
      recommendedSemesters: [SEMESTER],
      offeringSeasons: ["winter"],
      prerequisites: [],
      requiredSessions: {
        lecture: shape.components.includes("lecture") ? 1 : 0,
        tutorial: shape.components.includes("tutorial") ? 1 : 0,
        lab: shape.components.includes("lab") ? 1 : 0,
      },
    })),
  );

  await CourseOffering.insertMany(
    COURSE_SHAPES.map((shape, courseIndex) => ({
      academicTermId: termId,
      courseCode: courseCodes[courseIndex]!,
      revision: 1,
      published: true,
      eligibleGroups: [{ major: MAJOR, semester: SEMESTER }],
      slots: groups.flatMap((group) => {
        const sessions = sessionSnapshots(courseCodes, groups, group).filter(
          (session) => session.courseCode === courseCodes[courseIndex],
        );
        const assigned = occupancy.get(group) ?? 0;
        return shape.components.map((component) => {
          const session = sessions.find((candidate) => candidate.component === component)!;
          return {
            id: slotId(component, group),
            component,
            groupNumber: group,
            sessionNumber: 1,
            day: session.day,
            startTime: session.startTime,
            endTime: session.endTime,
            room: session.room,
            instructor: session.instructor,
            maximumCapacity: fullCapacity ? Math.max(assigned, 1) : assigned + spare,
            assignedStudentCount: assigned,
          };
        });
      }),
    })),
  );

  const templates = new Map<string, { id: Types.ObjectId; assignments: Assignment[] }>();
  const templateDocs = groups.map((group) => {
    const id = new Types.ObjectId();
    const assignments = groupAssignments(courseCodes, group);
    templates.set(group, { id, assignments });
    return {
      _id: id,
      academicTermId: termId,
      major: MAJOR,
      semester: SEMESTER,
      groupNumber: group,
      published: true,
      assignments,
    };
  });
  await StandardScheduleTemplate.insertMany(templateDocs);

  const students = new Map<string, MarketplaceFixtureStudent>();
  const fixture: MarketplaceFixture = {
    termId,
    courseCodes,
    groups,
    templates,
    students,
    fullCapacity,
    student(key) {
      const found = students.get(key);
      if (!found) throw new Error(`Unknown fixture student ${key}`);
      return found;
    },
    keyForUser(userId) {
      for (const student of students.values()) if (student.userId === userId) return student.key;
      throw new Error(`Unknown fixture user ${userId}`);
    },
  };
  await insertStudents(fixture, options.students);
  return fixture;
}

async function insertStudents(
  fixture: MarketplaceFixture,
  specs: readonly MarketplaceStudentSpec[],
) {
  const identities: Record<string, unknown>[] = [];
  const profiles: Record<string, unknown>[] = [];
  const schedules: Record<string, unknown>[] = [];
  const workflows: Record<string, unknown>[] = [];
  const requests: Record<string, unknown>[] = [];
  const createdAt: { id: Types.ObjectId; at: Date }[] = [];
  const assignedAt = new Date(Date.now() - DAY_MS);

  for (const spec of specs) {
    const template = fixture.templates.get(spec.group);
    if (!template) throw new Error(`Fixture group ${spec.group} has no template`);
    const number = ++studentSequence;
    const userObjectId = new Types.ObjectId();
    const userId = userObjectId.toString();
    const profileId = new Types.ObjectId();
    const scheduleObjectId = new Types.ObjectId();
    const scheduleId = scheduleObjectId.toString();
    const email = `mkt-${number}-${spec.key}@student.chronos.example`;
    const name = `Fictional student ${spec.key.toUpperCase()} ${number}`;

    identities.push({ _id: userObjectId, name, email, role: "normal-student", active: true });
    profiles.push({
      _id: profileId,
      userId,
      studentId: `61-${String(10000 + number).padStart(5, "0")}`,
      faculty: "MET",
      major: MAJOR,
      currentSemester: SEMESTER,
      academicStanding: "good-academic-standing",
      studyGroup: spec.group,
      enrollmentStatus: "active",
      currentAcademicTermId: fixture.termId,
    });
    schedules.push({
      _id: scheduleObjectId,
      studentUserId: userId,
      academicTermId: fixture.termId,
      kind: "standard",
      revision: 1,
      standardTemplateId: template.id.toString(),
      groupNumber: spec.group,
      requiredCourseCodes: [...fixture.courseCodes],
      assignments: template.assignments,
      validation: {
        revision: 1,
        checkedAt: assignedAt,
        checkedBy: fixtureCoordinator.id,
        blockingIssues: [],
      },
    });
    workflows.push({
      studentUserId: userId,
      academicTermId: fixture.termId,
      actions: [
        {
          action: "schedule-assigned",
          occurredAt: assignedAt,
          actorUserId: fixtureCoordinator.id,
          actorRole: "coordinator",
          sourceId: scheduleId,
          revision: 1,
        },
      ],
    });

    let requestId: Types.ObjectId | null = null;
    if (spec.desired && spec.desired.length > 0) {
      requestId = new Types.ObjectId();
      requests.push(
        swapRequestDocument(fixture, {
          requestId,
          profileId,
          group: spec.group,
          scheduleId,
          desired: spec.desired,
        }),
      );
      requestClock += 1000;
      createdAt.push({ id: requestId, at: new Date(requestClock) });
    }

    fixture.students.set(spec.key, {
      key: spec.key,
      group: spec.group,
      userId,
      profileId,
      scheduleId,
      templateId: template.id.toString(),
      requestId,
      account: { id: userId, name, email, role: "normal-student" },
    });
  }

  await AccountIdentity.insertMany(identities);
  await StudentProfile.insertMany(profiles);
  await StudentSchedule.insertMany(schedules);
  await ScheduleWorkflow.insertMany(workflows);
  if (requests.length > 0) {
    await SwapRequest.insertMany(requests);
    // Deterministic FIFO order independent of insert batching.
    await SwapRequest.collection.bulkWrite(
      createdAt.map(({ id, at }) => ({
        updateOne: { filter: { _id: id }, update: { $set: { createdAt: at } } },
      })),
    );
  }
}

function swapRequestDocument(
  fixture: MarketplaceFixture,
  input: {
    requestId: Types.ObjectId;
    profileId: Types.ObjectId;
    group: string;
    scheduleId: string;
    desired: readonly string[];
  },
) {
  const sessions = sessionSnapshots(fixture.courseCodes, fixture.groups, input.group);
  const busy = new Set(sessions.map((session) => session.day));
  return {
    _id: input.requestId,
    requester: input.profileId,
    academicTermId: fixture.termId,
    currentGroup: input.group,
    currentGroupTemplateId: fixture.templates.get(input.group)!.id,
    currentSchedule: {
      scheduleId: input.scheduleId,
      revision: 1,
      sessions,
      daysOff: [0, 1, 2, 3, 4, 5, 6].filter((day) => !busy.has(day)),
    },
    desiredGroups: [...input.desired],
    desiredGroupTemplateIds: input.desired.flatMap((group) => {
      const template = fixture.templates.get(group);
      return template ? [template.id] : [];
    }),
    status: "Open",
  };
}

/** Add students later while keeping slot counters equal to schedule usage. */
export async function addMarketplaceStudents(
  fixture: MarketplaceFixture,
  specs: readonly MarketplaceStudentSpec[],
) {
  for (const spec of specs) {
    const assignments = fixture.templates.get(spec.group)!.assignments;
    for (const assignment of assignments) {
      const inc: Record<string, number> = {};
      for (const id of assignment.slotIds) {
        const key = `slots.$[s${id}]`;
        inc[`${key}.assignedStudentCount`] = 1;
        if (fixture.fullCapacity) inc[`${key}.maximumCapacity`] = 1;
      }
      await CourseOffering.updateOne(
        { academicTermId: fixture.termId, courseCode: assignment.courseCode },
        { $inc: inc },
        { arrayFilters: assignment.slotIds.map((id) => ({ [`s${id}.id`]: id })) },
      );
    }
  }
  await insertStudents(fixture, specs);
}

export function caller(fixture: MarketplaceFixture, key: string) {
  return fixture.student(key).account;
}

export async function slotCounts(termId: string) {
  const offerings = await CourseOffering.find({ academicTermId: termId })
    .sort({ courseCode: 1 })
    .lean();
  return offerings.flatMap((offering) =>
    offering.slots.map((slot) => ({
      key: `${offering.courseCode}|${slot.id}`,
      assignedStudentCount: slot.assignedStudentCount,
      maximumCapacity: slot.maximumCapacity,
    })),
  );
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Every record an exchange may write, normalized for before/after equality checks. */
export async function captureExchangeState(fixture: MarketplaceFixture, keys: readonly string[]) {
  const students = keys.map((key) => fixture.student(key));
  const userIds = students.map((student) => student.userId);
  const profileIds = students.map((student) => student.profileId);
  const requestIds = students.flatMap((student) => (student.requestId ? [student.requestId] : []));
  const [schedules, workflows, profiles, requests, reservations, slots, notifications] =
    await Promise.all([
      StudentSchedule.find({ studentUserId: { $in: userIds }, academicTermId: fixture.termId })
        .sort({ studentUserId: 1 })
        .lean(),
      ScheduleWorkflow.find({ studentUserId: { $in: userIds }, academicTermId: fixture.termId })
        .sort({ studentUserId: 1 })
        .lean(),
      StudentProfile.find({ _id: { $in: profileIds } })
        .sort({ userId: 1 })
        .lean(),
      SwapRequest.find({ requester: { $in: profileIds } })
        .sort({ _id: 1 })
        .lean(),
      SwapMatchReservation.find({ requestId: { $in: requestIds } })
        .sort({ requestId: 1 })
        .lean(),
      slotCounts(fixture.termId),
      Notification.find({ recipientUserId: { $in: userIds } })
        .sort({ eventId: 1 })
        .lean(),
    ]);
  return plain({
    schedules: schedules.map((schedule) => ({
      userId: schedule.studentUserId,
      revision: schedule.revision,
      groupNumber: schedule.groupNumber,
      standardTemplateId: schedule.standardTemplateId,
      assignments: schedule.assignments,
      validation: schedule.validation,
    })),
    workflows: workflows.map((workflow) => ({
      userId: workflow.studentUserId,
      actions: workflow.actions,
    })),
    profiles: profiles.map((profile) => ({
      userId: profile.userId,
      studyGroup: profile.studyGroup,
      enrollmentStatus: profile.enrollmentStatus,
    })),
    requests: requests.map((request) => ({
      id: request._id,
      status: request.status,
      completionSource: request.completionSource,
      marketplaceMatchId: request.marketplaceMatchId,
    })),
    reservations: reservations.map((reservation) => ({
      requestId: reservation.requestId,
      matchId: reservation.matchId,
    })),
    slots,
    notificationEventIds: notifications.map((notification) => notification.eventId),
  });
}

export async function activeMatchesForTerm(termId: string) {
  return SwapMarketplaceMatch.find({ academicTermId: termId, status: "AwaitingConfirmation" })
    .sort({ proposedAt: 1, _id: 1 })
    .lean();
}

export function participantKeys(
  fixture: MarketplaceFixture,
  match: { participants: readonly { studentUserId: string }[] },
) {
  return match.participants.map((participant) => fixture.keyForUser(participant.studentUserId));
}
