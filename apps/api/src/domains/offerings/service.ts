import { randomUUID } from "node:crypto";
import { CourseOffering } from "./model.js";
import { getCoursesByCodes } from "../courses/service.js";
import {
  findOfferingScheduleReferences,
  findStudentScheduleReferencesForOffering,
  type OfferingScheduleReference,
} from "../schedules/offering-references.js";
import {
  academicTermPrecedes,
  findAcademicTermByYearAndSeason,
  getAcademicTerm,
} from "../terms/service.js";
import { findReleasedScheduleStageForCourse } from "../schedules/service.js";
import { inspectAssignments, type CalendarOffering } from "../schedules/validation.js";
import type {
  CreateOfferingInput,
  CreateOfferingSlotInput,
  DuplicateOfferingsInput,
  DuplicateOfferingsResult,
  OfferingDetailView,
  OfferingListItemView,
  SlotComponent,
  UpdateOfferingInput,
} from "./contract.js";
import { updateOfferingSchema } from "./contract.js";
import mongoose, { Types, type ClientSession } from "mongoose";
import { withOfferingMutation } from "./mutation.js";
export { withOfferingMutation } from "./mutation.js";
export {
  assertMarketplaceOfferingSlots,
  assertZeroNetOccupancy,
  type MarketplaceSlotOccupancy,
} from "./marketplace-validation-service.js";

/** Optional runtime hooks for duplication; production uses CourseOffering.create. */
export type DuplicateOfferingsRuntime = {
  createOne?: (
    document: Record<string, unknown>,
    session: ClientSession,
  ) => Promise<{ _id: { toString(): string } }>;
};

export class OfferingReferenceError extends Error {}

export class DuplicateOfferingError extends Error {
  constructor() {
    super("This course already has an offering in the selected academic term.");
  }
}
export class InvalidOfferingError extends Error {}
export class OfferingChangedError extends Error {
  constructor() {
    super("This offering was changed by someone else. Reload it and try again.");
  }
}
export class OfferingScheduleConflictError extends Error {}
export class OfferingNotFoundError extends Error {
  constructor() {
    super("Course offering not found.");
  }
}
export class OfferingSlotNotFoundError extends Error {
  constructor() {
    super("Course offering slot not found.");
  }
}
export class OfferingHasAssignmentsError extends Error {}
export class OfferingPublicationBlockedError extends Error {}
export class OfferingScheduleCapacityError extends Error {}

export async function getTermOfferings(
  academicTermId: string,
  codes: readonly string[],
  session: ClientSession | null = null,
) {
  return CourseOffering.find({ academicTermId, courseCode: { $in: codes } })
    .session(session)
    .lean();
}

export function slotCapacity(slot: { maximumCapacity: number; assignedStudentCount: number }) {
  return {
    maximumCapacity: slot.maximumCapacity,
    assignedStudentCount: slot.assignedStudentCount,
    remainingCapacity: Math.max(0, slot.maximumCapacity - slot.assignedStudentCount),
  };
}

export async function getOfferingSlotCapacity(
  academicTermId: string,
  courseCode: string,
  calendarSlotId: string,
) {
  const offering = await CourseOffering.findOne({ academicTermId, courseCode })
    .select("slots")
    .lean();
  const prefix = `${courseCode}:`;
  const offeringSlotId = calendarSlotId.startsWith(prefix)
    ? calendarSlotId.slice(prefix.length)
    : calendarSlotId;
  const slot = offering?.slots.find((candidate) => candidate.id === offeringSlotId);
  if (!slot) return null;
  return slotCapacity(slot);
}

export async function getPublishedScheduleOfferings(
  academicTermId: string,
  major: string,
  semester: number,
): Promise<OfferingDetailView[]> {
  const offerings = await CourseOffering.find({
    academicTermId,
    published: true,
    eligibleGroups: { $elemMatch: { major, semester } },
  })
    .sort({ courseCode: 1 })
    .lean();
  const [courses, terms] = await Promise.all([courseMapFor(offerings), termMapFor(offerings)]);
  return offerings.map((offering) => detailView(offering, courses, terms));
}

export async function isCourseCodeOffered(
  courseCode: string,
  session: ClientSession | null = null,
): Promise<boolean> {
  const query = CourseOffering.exists({ courseCode });
  return (await (session ? query.session(session) : query)) !== null;
}

export type ScheduleSeatAssignment = {
  courseCode: string;
  slotIds: readonly string[];
};

/** Move one student's selected session seats inside the caller's transaction. */
export async function moveScheduleGroupSeats({
  academicTermId,
  from,
  to,
  session,
}: {
  academicTermId: string;
  from: readonly ScheduleSeatAssignment[];
  to: readonly ScheduleSeatAssignment[];
  session: ClientSession;
}): Promise<void> {
  const references = (assignments: readonly ScheduleSeatAssignment[]) => {
    const result = new Map<string, Set<string>>();
    for (const assignment of assignments) {
      const slots = result.get(assignment.courseCode) ?? new Set<string>();
      assignment.slotIds.forEach((slotId) => slots.add(slotId));
      result.set(assignment.courseCode, slots);
    }
    return result;
  };
  const oldSeats = references(from);
  const newSeats = references(to);
  const changes: { courseCode: string; slotId: string; direction: -1 | 1 }[] = [];
  for (const [courseCode, slotIds] of oldSeats)
    for (const slotId of slotIds)
      if (!newSeats.get(courseCode)?.has(slotId))
        changes.push({ courseCode, slotId, direction: -1 });
  for (const [courseCode, slotIds] of newSeats)
    for (const slotId of slotIds)
      if (!oldSeats.get(courseCode)?.has(slotId))
        changes.push({ courseCode, slotId, direction: 1 });

  for (const { courseCode, slotId, direction } of changes) {
    const query =
      direction < 0
        ? CourseOffering.updateOne(
            {
              academicTermId,
              courseCode,
              slots: { $elemMatch: { id: slotId, assignedStudentCount: { $gt: 0 } } },
            },
            { $inc: { "slots.$.assignedStudentCount": -1 } },
            { session },
          )
        : CourseOffering.updateOne(
            {
              academicTermId,
              courseCode,
              "slots.id": slotId,
              $expr: {
                $gt: [
                  {
                    $size: {
                      $filter: {
                        input: "$slots",
                        as: "slot",
                        cond: {
                          $and: [
                            { $eq: ["$$slot.id", slotId] },
                            { $lt: ["$$slot.assignedStudentCount", "$$slot.maximumCapacity"] },
                          ],
                        },
                      },
                    },
                  },
                  0,
                ],
              },
            },
            { $inc: { "slots.$.assignedStudentCount": 1 } },
            { session },
          );
    const result = await query;
    if (result.matchedCount !== 1)
      throw new OfferingScheduleCapacityError(
        direction > 0
          ? `No seat is available for ${courseCode} session ${slotId}.`
          : `The assigned seat for ${courseCode} session ${slotId} no longer exists.`,
      );
  }
}

type CourseRecord = Awaited<ReturnType<typeof getCoursesByCodes>>[number];
type OfferingRecord = Awaited<ReturnType<typeof getTermOfferings>>[number];
type SlotRecord = OfferingRecord["slots"][number];
type TermRecord = NonNullable<Awaited<ReturnType<typeof getAcademicTerm>>>;

function capacityFor(slots: readonly SlotRecord[]) {
  const maximumCapacity = slots.reduce((total, slot) => total + slot.maximumCapacity, 0);
  const assignedStudentCount = slots.reduce(
    (total, slot) => total + (slot.assignedStudentCount ?? 0),
    0,
  );
  return {
    maximumCapacity,
    assignedStudentCount,
    remainingCapacity: Math.max(0, maximumCapacity - assignedStudentCount),
  };
}

function courseFor(courseCode: string, courses: ReadonlyMap<string, CourseRecord>) {
  const course = courses.get(courseCode);
  return {
    code: courseCode,
    name: course?.name ?? courseCode,
    creditHours: course?.creditHours ?? null,
    courseType: course?.courseType ?? null,
    faculty: course?.faculty ?? null,
  };
}

function slotView(slot: SlotRecord) {
  const assignedStudentCount = slot.assignedStudentCount ?? 0;
  return {
    id: slot.id,
    component: slot.component as SlotComponent,
    groupNumber: slot.groupNumber,
    sessionNumber: slot.sessionNumber,
    day: slot.day,
    startTime: slot.startTime,
    endTime: slot.endTime,
    room: slot.room,
    instructor: slot.instructor ?? null,
    maximumCapacity: slot.maximumCapacity,
    assignedStudentCount,
    remainingCapacity: Math.max(0, slot.maximumCapacity - assignedStudentCount),
  };
}

function listItemView(
  offering: OfferingRecord,
  courses: ReadonlyMap<string, CourseRecord>,
  terms: ReadonlyMap<string, TermRecord>,
): OfferingListItemView {
  const term = terms.get(offering.academicTermId);
  return {
    id: offering._id.toString(),
    academicTermId: offering.academicTermId,
    academicTerm: term
      ? {
          id: term._id.toString(),
          name: term.name,
          academicYear: term.academicYear,
          season: term.season,
        }
      : null,
    course: courseFor(offering.courseCode, courses),
    revision: offering.revision,
    published: offering.published,
    slotCount: offering.slots.length,
    ...capacityFor(offering.slots),
  };
}

function detailView(
  offering: OfferingRecord,
  courses: ReadonlyMap<string, CourseRecord>,
  terms: ReadonlyMap<string, TermRecord>,
): OfferingDetailView {
  return {
    ...listItemView(offering, courses, terms),
    instructors: offering.instructors,
    eligibleGroups: offering.eligibleGroups.flatMap((group) =>
      group.major && group.semester ? [{ major: group.major, semester: group.semester }] : [],
    ),
    slots: offering.slots.map(slotView),
  };
}

async function courseMapFor(offerings: readonly OfferingRecord[]) {
  const courses = await getCoursesByCodes([
    ...new Set(offerings.map((offering) => offering.courseCode)),
  ]);
  return new Map(courses.map((course) => [course.code, course]));
}

async function termMapFor(offerings: readonly OfferingRecord[]) {
  const terms = await Promise.all(
    [...new Set(offerings.map((offering) => offering.academicTermId))].map((id) =>
      getAcademicTerm(id),
    ),
  );
  return new Map(terms.flatMap((term) => (term ? [[term._id.toString(), term] as const] : [])));
}

function toCalendarOffering(offering: OfferingRecord): CalendarOffering {
  return {
    academicTermId: offering.academicTermId,
    courseCode: offering.courseCode,
    published: offering.published,
    revision: offering.revision,
    slots: offering.slots.map((slot) => ({
      id: slot.id,
      component: slot.component,
      groupNumber: slot.groupNumber,
      sessionNumber: slot.sessionNumber,
      day: slot.day,
      startTime: slot.startTime,
      endTime: slot.endTime,
      room: slot.room,
      instructor: slot.instructor ?? null,
      maximumCapacity: slot.maximumCapacity,
      assignedStudentCount: slot.assignedStudentCount ?? 0,
    })),
  };
}

function mergeOffering(current: OfferingRecord, changes: UpdateOfferingInput): OfferingRecord {
  const assignedBySlot = new Map(
    current.slots.map((slot) => [slot.id, slot.assignedStudentCount ?? 0]),
  );
  return {
    ...current,
    published: changes.published ?? current.published,
    instructors: changes.instructors ? [...new Set(changes.instructors)] : current.instructors,
    eligibleGroups: changes.eligibleGroups
      ? uniqueEligibleGroups(changes.eligibleGroups)
      : current.eligibleGroups,
    slots:
      changes.slots?.map((slot) => ({
        ...slot,
        instructor: slot.instructor ?? null,
        assignedStudentCount: assignedBySlot.get(slot.id) ?? 0,
      })) ?? current.slots,
  } as OfferingRecord;
}

async function validateOfferingState(offering: OfferingRecord) {
  const parsed = updateOfferingSchema.safeParse({
    published: offering.published,
    instructors: offering.instructors,
    eligibleGroups: offering.eligibleGroups,
    slots: offering.slots,
  });
  if (!parsed.success)
    throw new InvalidOfferingError(
      parsed.error.issues[0]?.message ?? "Check the offering details.",
    );
  const sessions = new Set<string>();
  for (const slot of offering.slots) {
    const key = JSON.stringify([slot.component, slot.groupNumber, slot.sessionNumber]);
    if (sessions.has(key))
      throw new InvalidOfferingError(
        `${slot.component} group ${slot.groupNumber}: session ${slot.sessionNumber} is listed more than once.`,
      );
    sessions.add(key);
    if ((slot.assignedStudentCount ?? 0) > slot.maximumCapacity)
      throw new InvalidOfferingError(
        `${slot.component} group ${slot.groupNumber}, session ${slot.sessionNumber}: capacity must be at least ${slot.assignedStudentCount} because that many students are assigned.`,
      );
  }
  try {
    await new CourseOffering(offering).validate();
  } catch (error) {
    const issue = Object.values(
      (error as { errors?: Record<string, { message?: string }> }).errors ?? {},
    )[0];
    throw new InvalidOfferingError(issue?.message ?? "Invalid offering data.");
  }
}

function assertCompleteOffering(offering: OfferingRecord, course: CourseRecord | undefined) {
  const required = course?.requiredSessions;
  if (!required) {
    throw new InvalidOfferingError(
      "Configure the course's required lecture, tutorial and lab sessions before publishing an offering.",
    );
  }
  for (const component of ["lecture", "tutorial", "lab"] as const) {
    const expectedSessions = required[component];
    const groups = new Map<string, number[]>();
    for (const slot of offering.slots) {
      if (slot.component !== component) continue;
      const sessions = groups.get(slot.groupNumber) ?? [];
      sessions.push(slot.sessionNumber);
      groups.set(slot.groupNumber, sessions);
    }
    if (expectedSessions === 0) {
      if (groups.size > 0)
        throw new InvalidOfferingError(
          `This course does not require ${component} sessions, so remove its ${component} groups.`,
        );
      continue;
    }
    if (groups.size === 0)
      throw new InvalidOfferingError(
        `Add at least one ${component} group with ${expectedSessions} session${expectedSessions === 1 ? "" : "s"} before publishing.`,
      );
    for (const [groupNumber, sessions] of groups) {
      const ordered = [...sessions].sort((a, b) => a - b);
      if (
        ordered.length !== expectedSessions ||
        ordered.some((sessionNumber, index) => sessionNumber !== index + 1)
      ) {
        throw new InvalidOfferingError(
          `${component} group ${groupNumber} must contain exactly ${expectedSessions} numbered session${expectedSessions === 1 ? "" : "s"}.`,
        );
      }
    }
  }
}

function overlaps(
  a: { day: number; startTime: string; endTime: string },
  b: { day: number; startTime: string; endTime: string },
) {
  return a.day === b.day && a.startTime < b.endTime && b.startTime < a.endTime;
}

type ClashParticipant = {
  courseCode: string;
  instructors: readonly string[];
  slot: {
    id: string;
    component: string;
    groupNumber: string;
    day: number;
    startTime: string;
    endTime: string;
    room: string;
    instructor?: string | null;
  };
};

function resourceClash(left: ClashParticipant, right: ClashParticipant) {
  if (left.courseCode === right.courseCode && left.slot.id === right.slot.id) return null;
  if (!overlaps(left.slot, right.slot)) return null;
  const room = left.slot.room.trim().toLowerCase() === right.slot.room.trim().toLowerCase();
  const candidateInstructors = new Set(
    [...left.instructors, ...(left.slot.instructor ? [left.slot.instructor] : [])].map((name) =>
      name.trim().toLowerCase(),
    ),
  );
  const otherInstructors = [
    ...right.instructors,
    ...(right.slot.instructor ? [right.slot.instructor] : []),
  ].map((name) => name.trim().toLowerCase());
  const instructor = otherInstructors.find((name) => candidateInstructors.has(name));
  const group =
    right.courseCode === left.courseCode &&
    left.slot.component === right.slot.component &&
    left.slot.groupNumber === right.slot.groupNumber;
  if (!room && !instructor && !group) return null;
  return { room, instructor, group };
}

function clashMessage(
  left: ClashParticipant,
  right: ClashParticipant,
  clash: { room: boolean; instructor: string | undefined; group: boolean },
) {
  if (clash.room)
    return `${left.courseCode} ${left.slot.component} group ${left.slot.groupNumber}: room ${left.slot.room} is already scheduled at this time (${right.courseCode}, ${right.slot.startTime}-${right.slot.endTime}). Choose a different time or room.`;
  if (clash.instructor)
    return `${left.courseCode} has instructor ${clash.instructor} already scheduled at this time (${right.courseCode}, ${right.slot.startTime}-${right.slot.endTime}). Choose a different time.`;
  return `${left.courseCode} ${left.slot.component} group ${left.slot.groupNumber}: another session in this group is already scheduled at this time (${right.courseCode}, ${right.slot.startTime}-${right.slot.endTime}). Choose a different time.`;
}

function scheduleClashes(sessions: ReturnType<typeof inspectAssignments>["sessions"]) {
  return new Map(
    sessions.flatMap((a, index) =>
      sessions
        .slice(index + 1)
        .flatMap((b) =>
          overlaps(a, b)
            ? [
                [
                  JSON.stringify([a.id, b.id].sort()),
                  `${a.courseCode} ${a.component} group ${a.groupNumber} (${a.startTime}-${a.endTime}) overlaps ${b.courseCode} ${b.component} group ${b.groupNumber} (${b.startTime}-${b.endTime}). Choose a different day or time.`,
                ] as const,
              ]
            : [],
        ),
    ),
  );
}

async function assertNoResourceConflicts(
  current: Pick<OfferingRecord, "_id" | "courseCode" | "instructors"> & {
    slots: readonly SlotRecord[];
  },
  candidate: OfferingRecord,
  session: ClientSession,
) {
  const others = await CourseOffering.find({ academicTermId: candidate.academicTermId })
    .session(session)
    .lean();
  function conflicts(
    offering: Pick<OfferingRecord, "_id" | "courseCode" | "instructors"> & {
      slots: readonly SlotRecord[];
    },
  ) {
    const found = new Map<string, string>();
    const all = [
      offering,
      ...others.filter((other) => other._id.toString() !== offering._id.toString()),
    ];
    const slots: ClashParticipant[] = all.flatMap((item) =>
      item.slots.map((slot) => ({
        courseCode: item.courseCode,
        instructors: item.instructors,
        slot,
      })),
    );
    for (const slot of offering.slots) {
      const left = { courseCode: offering.courseCode, instructors: offering.instructors, slot };
      for (const right of slots) {
        const clash = resourceClash(left, right);
        if (!clash) continue;
        const key = JSON.stringify(
          [`${left.courseCode}:${left.slot.id}`, `${right.courseCode}:${right.slot.id}`].sort(),
        );
        found.set(key, clashMessage(left, right, clash));
      }
    }
    return found;
  }
  const baseline = conflicts(current);
  for (const [key, message] of conflicts(candidate))
    if (!baseline.has(key)) throw new OfferingScheduleConflictError(message);
}

async function assertNewOfferingHasNoResourceConflicts(
  candidate: OfferingRecord,
  session: ClientSession,
) {
  await assertNoResourceConflicts({ ...candidate, slots: [] }, candidate, session);
}

function isScheduleRelevant(record: OfferingScheduleReference, courseCode: string) {
  return record.assignments.some((assignment) => assignment.courseCode === courseCode);
}

function withOfferingReplacement(
  offerings: readonly OfferingRecord[],
  replacement: OfferingRecord,
): CalendarOffering[] {
  const calendarOfferings = offerings.map((offering) =>
    offering.courseCode === replacement.courseCode
      ? toCalendarOffering(replacement)
      : toCalendarOffering(offering),
  );
  if (!calendarOfferings.some((offering) => offering.courseCode === replacement.courseCode))
    calendarOfferings.push(toCalendarOffering(replacement));
  return calendarOfferings;
}

async function assertNoCurrentScheduleConflicts(
  current: OfferingRecord,
  candidate: OfferingRecord,
  session: ClientSession,
) {
  const { studentSchedules, standardTemplates } = await findOfferingScheduleReferences(
    candidate.academicTermId,
    candidate.courseCode,
    session,
  );
  const records: OfferingScheduleReference[] = [...studentSchedules, ...standardTemplates];
  if (!records.length) return;

  const allCodes = [
    ...new Set(records.flatMap((record) => record.assignments.map((a) => a.courseCode))),
  ];
  const courses = await getCoursesByCodes(allCodes);
  const storedOfferings = await getTermOfferings(candidate.academicTermId, allCodes, session);
  const currentOfferings = withOfferingReplacement(storedOfferings, current);
  const candidateOfferings = withOfferingReplacement(storedOfferings, candidate);

  for (const record of records) {
    if (!isScheduleRelevant(record, candidate.courseCode)) continue;
    const baseline = inspectAssignments(
      candidate.academicTermId,
      record.requiredCourseCodes ?? [],
      record.assignments,
      courses,
      currentOfferings,
    );
    const inspected = inspectAssignments(
      candidate.academicTermId,
      record.requiredCourseCodes ?? [],
      record.assignments,
      courses,
      candidateOfferings,
    );
    const baselineIssues = new Set(baseline.issues);
    const baselineClashes = scheduleClashes(baseline.sessions);
    for (const [key, message] of scheduleClashes(inspected.sessions))
      if (!baselineClashes.has(key)) throw new OfferingScheduleConflictError(message);
    // Templates have no assigned students; removals may make them stale, as DELETE does.
    if (!studentSchedules.includes(record as (typeof studentSchedules)[number])) continue;
    const introduced = inspected.issues.find(
      (issue) => !issue.endsWith("timetable clash.") && !baselineIssues.has(issue),
    );
    if (introduced)
      throw new OfferingScheduleConflictError(
        `This update would invalidate existing schedules: ${introduced}`,
      );
  }
}

async function getStudentScheduleRecords(
  offering: OfferingRecord,
  session: ClientSession | null = null,
) {
  return findStudentScheduleReferencesForOffering(
    offering.academicTermId,
    offering.courseCode,
    session,
  );
}

function scheduleReferencesSlot(
  record: OfferingScheduleReference,
  courseCode: string,
  slotId: string,
) {
  return record.assignments.some(
    (assignment) => assignment.courseCode === courseCode && assignment.slotIds.includes(slotId),
  );
}

async function assertOfferingCanBeDeleted(offering: OfferingRecord) {
  const assigned = offering.slots.reduce(
    (total, slot) => total + (slot.assignedStudentCount ?? 0),
    0,
  );
  if (assigned > 0)
    throw new OfferingHasAssignmentsError(
      "This offering has assigned students. Move or remove those assignments before deleting it.",
    );
  const records = await getStudentScheduleRecords(offering);
  if (records.some((record) => isScheduleRelevant(record, offering.courseCode)))
    throw new OfferingHasAssignmentsError(
      "This offering is used by student schedules. Move or remove those assignments before deleting it.",
    );
}

async function assertSlotCanBeDeleted(
  offering: OfferingRecord,
  slot: SlotRecord,
  session: ClientSession | null = null,
) {
  if ((slot.assignedStudentCount ?? 0) > 0)
    throw new OfferingHasAssignmentsError(
      "This slot has assigned students. Move or remove those assignments before deleting it.",
    );
  const records = await getStudentScheduleRecords(offering, session);
  if (records.some((record) => scheduleReferencesSlot(record, offering.courseCode, slot.id)))
    throw new OfferingHasAssignmentsError(
      "This slot is used by student schedules. Move or remove those assignments before deleting it.",
    );
}

export async function listOfferingsForTerm(
  academicTermId: string,
): Promise<OfferingListItemView[]> {
  const offerings = await CourseOffering.find({ academicTermId }).sort({ courseCode: 1 }).lean();
  const [courses, terms] = await Promise.all([courseMapFor(offerings), termMapFor(offerings)]);
  return offerings.map((offering) => listItemView(offering, courses, terms));
}

export async function getOfferingById(offeringId: string): Promise<OfferingDetailView | null> {
  if (!Types.ObjectId.isValid(offeringId)) return null;
  const offering = await CourseOffering.findById(offeringId).lean();
  if (!offering) return null;
  const [courses, terms] = await Promise.all([courseMapFor([offering]), termMapFor([offering])]);
  return detailView(offering, courses, terms);
}

/** Published offering details available to one student's major and semester. */
export async function getPublishedOfferingForStudent(
  academicTermId: string,
  courseCode: string,
  major: string,
  semester: number,
): Promise<OfferingDetailView | null> {
  const offering = await CourseOffering.findOne({
    academicTermId,
    courseCode,
    published: true,
    eligibleGroups: { $elemMatch: { major, semester } },
  }).lean();
  if (!offering) return null;
  const [courses, terms] = await Promise.all([courseMapFor([offering]), termMapFor([offering])]);
  return detailView(offering, courses, terms);
}

export async function updateOffering(
  offeringId: string,
  changes: UpdateOfferingInput,
): Promise<OfferingDetailView | null> {
  if (!Types.ObjectId.isValid(offeringId)) return null;
  const reference = await CourseOffering.findById(offeringId).lean();
  if (!reference) return null;
  return withOfferingMutation(reference.academicTermId, (session) =>
    updateOfferingInSession(offeringId, changes, session),
  );
}

async function updateOfferingInSession(
  offeringId: string,
  changes: UpdateOfferingInput,
  session: ClientSession,
): Promise<OfferingDetailView | null> {
  const current = await CourseOffering.findById(offeringId).session(session).lean();
  if (!current) return null;
  if (changes.expectedRevision !== undefined && changes.expectedRevision !== current.revision)
    throw new OfferingChangedError();
  const candidate = mergeOffering(current, changes);
  await validateOfferingState(candidate);
  const editableState = (offering: OfferingRecord) =>
    updateOfferingSchema.safeParse({
      published: offering.published,
      instructors: offering.instructors,
      eligibleGroups: offering.eligibleGroups,
      slots: offering.slots,
    });
  const previousState = editableState(current);
  const nextState = editableState(candidate);
  if (
    previousState.success &&
    nextState.success &&
    JSON.stringify(previousState.data) === JSON.stringify(nextState.data)
  ) {
    const [courses, terms] = await Promise.all([courseMapFor([current]), termMapFor([current])]);
    return detailView(current, courses, terms);
  }
  for (const slot of current.slots) {
    if (!candidate.slots.some((item) => item.id === slot.id))
      await assertSlotCanBeDeleted(current, slot, session);
  }
  if (candidate.published) {
    const [course] = await getCoursesByCodes([candidate.courseCode], session);
    assertCompleteOffering(candidate, course);
  }
  if (changes.slots || changes.instructors)
    await assertNoResourceConflicts(current, candidate, session);
  await assertNoCurrentScheduleConflicts(current, candidate, session);
  const updated = await CourseOffering.findOneAndUpdate(
    { _id: offeringId, revision: current.revision, slots: current.slots },
    {
      $set: {
        published: candidate.published,
        instructors: candidate.instructors,
        eligibleGroups: candidate.eligibleGroups,
        slots: candidate.slots,
      },
      $inc: { revision: 1 },
    },
    { returnDocument: "after", runValidators: true, session },
  ).lean();
  if (!updated) throw new OfferingChangedError();
  const [courses, terms] = await Promise.all([courseMapFor([updated]), termMapFor([updated])]);
  return detailView(updated, courses, terms);
}

export async function deleteOffering(offeringId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(offeringId)) return false;
  const offering = await CourseOffering.findById(offeringId).lean();
  if (!offering) return false;
  await assertOfferingCanBeDeleted(offering);
  const result = await CourseOffering.deleteOne({
    _id: offeringId,
    revision: offering.revision,
    slots: offering.slots,
  });
  if (result.deletedCount !== 1) throw new OfferingChangedError();
  return true;
}

export async function deleteOfferingSlot(
  offeringId: string,
  slotId: string,
): Promise<OfferingDetailView | null> {
  if (!Types.ObjectId.isValid(offeringId)) return null;
  const current = await CourseOffering.findById(offeringId).lean();
  if (!current) return null;
  const slot = current.slots.find((item) => item.id === slotId);
  if (!slot) throw new OfferingSlotNotFoundError();
  await assertSlotCanBeDeleted(current, slot);
  const candidate = {
    ...current,
    slots: current.slots.filter((item) => item.id !== slotId),
  } as OfferingRecord;
  await validateOfferingState(candidate);
  if (candidate.published) {
    const [course] = await getCoursesByCodes([candidate.courseCode]);
    assertCompleteOffering(candidate, course);
  }
  const updated = await CourseOffering.findOneAndUpdate(
    { _id: offeringId, revision: current.revision, slots: current.slots },
    { $set: { slots: candidate.slots }, $inc: { revision: 1 } },
    { returnDocument: "after", runValidators: true },
  ).lean();
  if (!updated) throw new OfferingChangedError();
  const [courses, terms] = await Promise.all([courseMapFor([updated]), termMapFor([updated])]);
  return detailView(updated, courses, terms);
}

export async function setOfferingPublication(
  offeringId: string,
  published: boolean,
): Promise<OfferingDetailView | null> {
  if (!Types.ObjectId.isValid(offeringId)) return null;
  const reference = await CourseOffering.findById(offeringId).lean();
  if (!reference) return null;
  return withOfferingMutation(reference.academicTermId, async (session) => {
    const current = await CourseOffering.findById(offeringId).session(session).lean();
    if (!current) return null;
    let result = current;
    if (current.published !== published) {
      if (!published) {
        const stage = await findReleasedScheduleStageForCourse(
          current.academicTermId,
          current.courseCode,
          session,
        );
        if (stage)
          throw new OfferingPublicationBlockedError(
            stage === "processed"
              ? "This offering cannot be unpublished because it is used by a processed schedule."
              : "This offering cannot be unpublished because it is used by an active schedule that is Ready for Student Review.",
          );
      }
      // Revision is left unchanged: schedules pin it, and publication does not alter slots.
      const updated = await CourseOffering.findOneAndUpdate(
        { _id: offeringId, revision: current.revision, published: current.published },
        { $set: { published } },
        { returnDocument: "after", session },
      ).lean();
      if (!updated) throw new OfferingChangedError();
      result = updated;
    }
    const [courses, terms] = await Promise.all([courseMapFor([result]), termMapFor([result])]);
    return detailView(result, courses, terms);
  });
}

export function buildOfferingSlots(slots: readonly CreateOfferingSlotInput[]) {
  const sessionCounts = new Map<string, number>();
  return slots.map((slot) => {
    const group = `${slot.component}-${slot.groupNumber}`;
    const sessionNumber = (sessionCounts.get(group) ?? 0) + 1;
    sessionCounts.set(group, sessionNumber);
    return {
      id: `${group}-${sessionNumber}`,
      component: slot.component,
      groupNumber: slot.groupNumber,
      sessionNumber,
      day: slot.day,
      startTime: slot.startTime,
      endTime: slot.endTime,
      room: slot.room,
      instructor: null,
      maximumCapacity: slot.maximumCapacity,
      assignedStudentCount: 0,
    };
  });
}

function uniqueEligibleGroups(groups: CreateOfferingInput["eligibleGroups"]) {
  const seen = new Set<string>();
  return groups.filter((group) => {
    const key = `${group.major}\u0000${group.semester}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isDuplicateKeyError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

export async function createOffering(input: CreateOfferingInput): Promise<OfferingDetailView> {
  try {
    return await withOfferingMutation(input.academicTermId, async (session) => {
      const term = session
        ? await getAcademicTerm(input.academicTermId, session)
        : await getAcademicTerm(input.academicTermId);
      if (!term) throw new OfferingReferenceError("The selected academic term does not exist.");
      const courses = session
        ? await getCoursesByCodes([input.courseCode], session)
        : await getCoursesByCodes([input.courseCode]);
      const [course] = courses;
      if (!course)
        throw new OfferingReferenceError(
          "The selected course does not exist in the course catalogue.",
        );
      const academicTermId = term._id.toString();
      const duplicateQuery = CourseOffering.exists({ academicTermId, courseCode: course.code });
      const duplicate = session ? await duplicateQuery.session(session) : await duplicateQuery;
      if (duplicate) throw new DuplicateOfferingError();
      const document = {
        academicTermId,
        courseCode: course.code,
        revision: 1,
        published: input.published,
        instructors: [...new Set(input.instructors)],
        eligibleGroups: uniqueEligibleGroups(input.eligibleGroups),
        slots: buildOfferingSlots(input.slots),
      };
      const candidate = new CourseOffering(document).toObject() as OfferingRecord;
      await validateOfferingState(candidate);
      if (candidate.published) assertCompleteOffering(candidate, course);
      await assertNewOfferingHasNoResourceConflicts(candidate, session as ClientSession);
      const created = session
        ? (await CourseOffering.create([document], { session }))[0]!
        : await CourseOffering.create(document);
      return detailView(
        created.toObject(),
        new Map([[course.code, course]]),
        new Map([[academicTermId, term]]),
      );
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new DuplicateOfferingError();
    throw error;
  }
}

function termSummary(term: TermRecord) {
  return {
    id: term._id.toString(),
    name: term.name,
    academicYear: term.academicYear,
    season: term.season,
  };
}

function buildDuplicatedOffering(source: OfferingRecord, academicTermId: string) {
  return {
    academicTermId,
    courseCode: source.courseCode,
    revision: 1,
    published: false,
    instructors: [...source.instructors],
    eligibleGroups: source.eligibleGroups.flatMap((group) =>
      group.major && group.semester ? [{ major: group.major, semester: group.semester }] : [],
    ),
    slots: source.slots.map((slot) => ({
      id: randomUUID(),
      component: slot.component,
      groupNumber: slot.groupNumber,
      sessionNumber: slot.sessionNumber,
      day: slot.day,
      startTime: slot.startTime,
      endTime: slot.endTime,
      room: slot.room,
      instructor: slot.instructor ?? null,
      maximumCapacity: slot.maximumCapacity,
      assignedStudentCount: 0,
    })),
  };
}

function listResourceConflicts(
  offering: OfferingRecord,
  termOfferings: readonly OfferingRecord[],
): DuplicateOfferingsResult["copied"][number]["conflicts"] {
  const found: DuplicateOfferingsResult["copied"][number]["conflicts"] = [];
  const seen = new Set<string>();
  const participants: ClashParticipant[] = termOfferings.flatMap((item) =>
    item.slots.map((slot) => ({
      courseCode: item.courseCode,
      instructors: item.instructors,
      slot,
    })),
  );
  for (const slot of offering.slots) {
    const left = { courseCode: offering.courseCode, instructors: offering.instructors, slot };
    for (const right of participants) {
      const clash = resourceClash(left, right);
      if (!clash) continue;
      const kinds = [
        clash.room ? ("room" as const) : null,
        clash.instructor ? ("instructor" as const) : null,
        clash.group ? ("group" as const) : null,
      ].filter((kind) => kind !== null);
      for (const kind of kinds) {
        const key = JSON.stringify([
          kind,
          [`${left.courseCode}:${left.slot.id}`, `${right.courseCode}:${right.slot.id}`].sort(),
        ]);
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({
          kind,
          message: clashMessage(left, right, {
            room: kind === "room",
            instructor: kind === "instructor" ? clash.instructor : undefined,
            group: kind === "group",
          }),
          courseCode: left.courseCode,
          slotId: left.slot.id,
          component: left.slot.component as SlotComponent,
          groupNumber: left.slot.groupNumber,
          conflictingCourseCode: right.courseCode,
          conflictingSlotId: right.slot.id,
          conflictingComponent: right.slot.component as SlotComponent,
          conflictingGroupNumber: right.slot.groupNumber,
        });
      }
    }
  }
  return found;
}

function duplicateKeyFrom(error: unknown): boolean {
  if (isDuplicateKeyError(error)) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    duplicateKeyFrom((error as { cause?: unknown }).cause)
  );
}

async function createDuplicatedOfferingDocument(
  document: Record<string, unknown>,
  session: ClientSession,
  runtime: DuplicateOfferingsRuntime,
) {
  if (runtime.createOne) return runtime.createOne(document, session);
  const [created] = await CourseOffering.create([document], { session });
  return created!;
}

/**
 * Duplicate prior-term offerings into a target term as unpublished drafts.
 * Inserts run in one Mongo transaction so an unexpected failure rolls back the batch.
 * Concurrent duplicate-key conflicts abort the attempt and retry; already-present
 * target courses are skipped without rewriting them. The offering-term mutation lock
 * is intentionally avoided so seat reconciliation cannot rewrite offerings that must
 * be skipped.
 */
export async function duplicateOfferings(
  input: DuplicateOfferingsInput,
  runtime: DuplicateOfferingsRuntime = {},
): Promise<DuplicateOfferingsResult> {
  const source = await findAcademicTermByYearAndSeason(
    input.sourceAcademicYear,
    input.sourceSeason,
  );
  if (!source) throw new OfferingReferenceError("The selected source term does not exist.");
  const target = await getAcademicTerm(input.targetAcademicTermId);
  if (!target) throw new OfferingReferenceError("The selected target term does not exist.");
  if (source._id.toString() === target._id.toString())
    throw new InvalidOfferingError(
      "Choose a different target term. Offerings cannot be duplicated into the same term.",
    );
  if (!academicTermPrecedes(source, target))
    throw new InvalidOfferingError(
      "Choose a previous term. The source term must start before the target term.",
    );

  const sourceTermId = source._id.toString();
  const targetTermId = target._id.toString();
  const sources = await CourseOffering.find({ academicTermId: sourceTermId })
    .sort({ courseCode: 1 })
    .lean();
  const copies = sources.map((sourceOffering) => ({
    courseCode: sourceOffering.courseCode,
    document: buildDuplicatedOffering(sourceOffering, targetTermId),
  }));
  for (const copy of copies) await validateOfferingState(copy.document as OfferingRecord);

  const maxAttempts = 8;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const { copied, skipped } = await mongoose.connection.transaction(async (session) => {
        const copiedBatch: { id: string; courseCode: string }[] = [];
        const skippedBatch: DuplicateOfferingsResult["skipped"] = [];
        for (const copy of copies) {
          const existing = await CourseOffering.exists({
            academicTermId: targetTermId,
            courseCode: copy.courseCode,
          }).session(session);
          if (existing) {
            skippedBatch.push({ courseCode: copy.courseCode, reason: "already-exists" });
            continue;
          }
          // Duplicate-key aborts the transaction; the outer loop retries after the race.
          const created = await createDuplicatedOfferingDocument(
            copy.document as Record<string, unknown>,
            session,
            runtime,
          );
          copiedBatch.push({ id: created._id.toString(), courseCode: copy.courseCode });
        }
        return { copied: copiedBatch, skipped: skippedBatch };
      });

      const targetOfferings = await CourseOffering.find({ academicTermId: targetTermId }).lean();
      return {
        sourceTerm: termSummary(source),
        targetTerm: termSummary(target),
        copied: copied.map((item) => {
          const offering = targetOfferings.find(
            (candidate) => candidate._id.toString() === item.id,
          );
          return {
            offeringId: item.id,
            courseCode: item.courseCode,
            conflicts: offering ? listResourceConflicts(offering, targetOfferings) : [],
          };
        }),
        skipped,
      };
    } catch (error) {
      lastError = error;
      if (duplicateKeyFrom(error) && attempt < maxAttempts) continue;
      throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not duplicate course offerings after concurrent retries.");
}

export function createOfferingService() {
  return {
    listOfferingsForTerm,
    getOfferingById,
    createOffering,
    updateOffering,
    deleteOffering,
    deleteOfferingSlot,
    setOfferingPublication,
    duplicateOfferings,
  };
}

export const offeringService = createOfferingService();

// Public offering lookup for advisory preferences. Full groups remain selectable:
// preferences do not reserve capacity or guarantee a scheduling assignment.
export async function getPublishedPreferenceGroups(
  academicTermId: string,
  major: string | null,
  semester: number | null,
) {
  if (!major || !semester) return [];
  const offerings = await CourseOffering.find({
    academicTermId,
    published: true,
    eligibleGroups: { $elemMatch: { major, semester } },
  })
    .sort({ courseCode: 1 })
    .lean();
  return offerings.flatMap((offering) => {
    const seen = new Set<string>();
    return offering.slots.flatMap((slot) => {
      const key = `${slot.component}:${slot.groupNumber}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [
        {
          offeringId: offering._id.toString(),
          courseCode: offering.courseCode,
          component: slot.component as SlotComponent,
          groupNumber: slot.groupNumber,
        },
      ];
    });
  });
}
