import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { getCurrentTermCreditLoad } from "../schedules/service.js";
import {
  eligibilitySnapshotFromEvaluation,
  extraCreditHoursService,
  type ExtraHoursEligibilitySnapshot,
} from "./extra-credit-hours.js";
import { ExtraHoursRequest } from "./model.js";

// Demo record: one pending extra-hours request awaiting the Coordinator.
// The course quote comes from the real context, so the request satisfies
// the same eligibility and pricing rules a Coordinator approval re-checks.
const demoKey = "coordinator-notice-pending-extra-hours";
const exampleRequestedAt = new Date("2026-11-12T09:00:00.000Z");

function hasEligibilitySnapshot(value: unknown): value is ExtraHoursEligibilitySnapshot {
  return Boolean(value && typeof value === "object");
}

/** Fixture snapshot for the known tagged demo request. */
function demoCoordinatorNoticeEligibilitySnapshot(requestedHours: number) {
  return eligibilitySnapshotFromEvaluation({
    academicStanding: "good-academic-standing",
    currentCreditHours: 20,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    maximumTotalHours: 33,
    requestedHours,
  });
}

export async function provisionCoordinatorNoticeDemoExtraHoursRequest(student: {
  userId: string;
  advisorUserId: string;
}) {
  const existing = await ExtraHoursRequest.findOne({ seedTag: demoSeedTag, demoKey }).lean();
  if (existing && hasEligibilitySnapshot(existing.eligibilitySnapshot)) return existing;

  if (existing) {
    const requestedHours =
      existing.requestedHours ??
      existing.courses.reduce((total, course) => total + course.creditHours, 0);
    if (!Number.isInteger(requestedHours) || requestedHours < 1) return existing;
    // Known tagged Chronos demo fixture only — fill the missing snapshot from
    // fixture-defined values; do not invent eligibility for untagged legacy rows.
    await ExtraHoursRequest.updateOne(
      { _id: existing._id, seedTag: demoSeedTag, demoKey },
      {
        $set: {
          requestedHours,
          eligibilitySnapshot: demoCoordinatorNoticeEligibilitySnapshot(requestedHours),
        },
      },
      { overwriteImmutable: true, runValidators: true },
    );
    return ExtraHoursRequest.findOne({ seedTag: demoSeedTag, demoKey }).lean();
  }

  const advisor = { role: "advisor", id: student.advisorUserId };
  const [context, load] = await Promise.all([
    extraCreditHoursService.getContext(advisor, student.userId),
    getCurrentTermCreditLoad(student.userId),
  ]);
  if (context.blockedReason || context.maximumTotalHours == null || !load.academicTermId) {
    console.log("Skipped demo extra-hours request: the student is not eligible.");
    return null;
  }
  const room = context.maximumTotalHours - context.currentCreditHours;
  const course = context.courses.find((option) => option.creditHours <= room);
  if (!course) return null;
  const eligibilitySnapshot = eligibilitySnapshotFromEvaluation({
    academicStanding: context.academicStanding,
    currentCreditHours: context.currentCreditHours,
    standardAllowance: context.standardAllowance,
    graduatingWithinOneYear: context.graduatingWithinOneYear,
    maximumTotalHours: context.maximumTotalHours,
    requestedHours: course.creditHours,
  });
  await ExtraHoursRequest.updateOne(
    { seedTag: demoSeedTag, demoKey },
    {
      $setOnInsert: {
        studentUserId: student.userId,
        advisorUserId: student.advisorUserId,
        academicTermId: load.academicTermId,
        status: "pending",
        courses: [course],
        requestedHours: course.creditHours,
        totalCost: course.subtotal,
        eligibilitySnapshot,
        seedTag: demoSeedTag,
        demoKey,
        createdAt: exampleRequestedAt,
        updatedAt: exampleRequestedAt,
      },
    },
    { upsert: true, runValidators: true, timestamps: false },
  );
  return ExtraHoursRequest.findOne({ seedTag: demoSeedTag, demoKey }).lean();
}

export async function deleteCoordinatorNoticeDemoExtraHoursRequest() {
  await ExtraHoursRequest.deleteMany({ seedTag: demoSeedTag, demoKey });
}
