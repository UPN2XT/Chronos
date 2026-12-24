import { AcademicTerm } from "./model.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";

export const demoTermId = "c31000000000000000000001";
export async function provisionDemoTerm(
  mode: "create" | "delete",
  protectedTermIds: readonly string[] = [],
) {
  if (mode === "delete") {
    if (!protectedTermIds.includes(demoTermId))
      await AcademicTerm.deleteOne({ seedTag: demoSeedTag, _id: demoTermId });
    return null;
  }
  await AcademicTerm.init();
  const term = await AcademicTerm.findOneAndUpdate(
    { academicYear: "2026/2027", season: "winter" },
    {
      $setOnInsert: {
        _id: demoTermId,
        name: "Winter 2026",
        academicYear: "2026/2027",
        season: "winter",
        timezone: "Africa/Cairo",
        startsAt: new Date("2026-09-19T00:00:00+03:00"),
        endsAt: new Date("2027-02-01T00:00:00+02:00"),
        teachingStartsAt: new Date("2026-09-26T00:00:00+03:00"),
        teachingEndsAt: new Date("2027-01-15T00:00:00+02:00"),
        advisingDeadline: new Date("2027-01-31T23:59:59+02:00"),
        swapDeadline: new Date("2027-01-31T23:59:59+02:00"),
        seedTag: demoSeedTag,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true },
  ).lean();
  if (term?.seedTag !== demoSeedTag) return null;
  return AcademicTerm.findOneAndUpdate(
    { _id: demoTermId, seedTag: demoSeedTag },
    {
      $set: {
        advisingDeadline: new Date("2027-01-31T23:59:59+02:00"),
        swapDeadline: new Date("2027-01-31T23:59:59+02:00"),
      },
    },
    { returnDocument: "after", runValidators: true },
  ).lean();
}

export const demoReminderTermId = "c31000000000000000000002";
// The reminder window is the 24 hours before the advising deadline, so the demo
// deadline is set to this offset after the seeding time (UTC instant).
export const demoReminderDeadlineHours = 12;

/**
 * A separate fictional term for the advising deadline reminder demo. The main demo
 * term keeps its fixed 2027 deadlines for the rest of the demo. Only this term's advising and
 * swap deadlines are recomputed on each seed run, so the reminder window is open when the demo
 * is seeded. Its other dates are fixed fictional values.
 */
export async function provisionDemoReminderTerm(
  mode: "create" | "delete",
  protectedTermIds: readonly string[] = [],
) {
  if (mode === "delete") {
    if (!protectedTermIds.includes(demoReminderTermId))
      await AcademicTerm.deleteOne({ seedTag: demoSeedTag, _id: demoReminderTermId });
    return null;
  }
  await AcademicTerm.init();
  const term = await AcademicTerm.findOneAndUpdate(
    { academicYear: "2026/2027", season: "summer" },
    {
      $setOnInsert: {
        _id: demoReminderTermId,
        name: "Summer 2027",
        academicYear: "2026/2027",
        season: "summer",
        timezone: "Africa/Cairo",
        startsAt: new Date("2027-06-06T00:00:00+03:00"),
        endsAt: new Date("2027-08-31T23:59:59+03:00"),
        teachingStartsAt: new Date("2027-06-13T00:00:00+03:00"),
        teachingEndsAt: new Date("2027-08-20T23:59:59+03:00"),
        seedTag: demoSeedTag,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true },
  ).lean();
  if (term?.seedTag !== demoSeedTag) return null;
  const deadline = new Date(Date.now() + demoReminderDeadlineHours * 60 * 60 * 1000);
  return AcademicTerm.findOneAndUpdate(
    { _id: demoReminderTermId, seedTag: demoSeedTag },
    { $set: { name: "Summer 2027", advisingDeadline: deadline, swapDeadline: deadline } },
    { returnDocument: "after", runValidators: true },
  ).lean();
}
