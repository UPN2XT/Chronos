import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { eligibilitySnapshotFromEvaluation } from "./extra-credit-hours.js";
import { ExtraHoursRequest } from "./model.js";

/** Known Chronos demo ExtraHoursRequest keys and their fixture requested hours. */
export const KNOWN_DEMO_ELIGIBILITY_HOURS: Readonly<Record<string, number>> = {
  "approved-deferred-choice": 10,
  "approved-stripe-retry": 6,
  "approved-installment-choice": 4,
  "history-paid": 5,
  "history-deferred": 6,
  "gateway-gateway-choice": 6,
  "coordinator-notice-pending-extra-hours": 3,
};

export function fixtureEligibilitySnapshot(requestedHours: number) {
  return eligibilitySnapshotFromEvaluation({
    academicStanding: "good-academic-standing",
    currentCreditHours: 20,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    maximumTotalHours: 33,
    requestedHours,
  });
}

export type MissingEligibilityReport = {
  id: string;
  seedTag: string | null;
  demoKey: string | null;
  studentUserId: string;
};

export async function findRequestsMissingEligibilitySnapshot(): Promise<
  MissingEligibilityReport[]
> {
  const missing = await ExtraHoursRequest.find({
    $or: [{ eligibilitySnapshot: null }, { eligibilitySnapshot: { $exists: false } }],
  })
    .select("_id seedTag demoKey studentUserId")
    .lean();
  return missing.map((request) => ({
    id: request._id.toString(),
    seedTag: request.seedTag ?? null,
    demoKey: request.demoKey ?? null,
    studentUserId: request.studentUserId,
  }));
}

/**
 * Safe, non-destructive local/demo eligibility audit + known-fixture backfill.
 *
 * - Backfills only known tagged Chronos demo fixtures that still lack a snapshot
 * - Never overwrites an existing eligibilitySnapshot
 * - Never deletes requests
 * - Never fabricates eligibility from mutable current student state
 * - Reports unresolved historical/unknown records for honest Coordinator display
 */
export async function migrateLocalDemoExtraHoursEligibility(): Promise<{
  backfilled: string[];
  remainingMissing: MissingEligibilityReport[];
}> {
  const backfilled: string[] = [];
  for (const [demoKey, requestedHours] of Object.entries(KNOWN_DEMO_ELIGIBILITY_HOURS)) {
    const candidates = await ExtraHoursRequest.find({
      seedTag: demoSeedTag,
      demoKey,
      $or: [{ eligibilitySnapshot: null }, { eligibilitySnapshot: { $exists: false } }],
    })
      .select("_id")
      .lean();
    if (candidates.length === 0) continue;

    const result = await ExtraHoursRequest.updateMany(
      {
        seedTag: demoSeedTag,
        demoKey,
        $or: [{ eligibilitySnapshot: null }, { eligibilitySnapshot: { $exists: false } }],
      },
      {
        $set: {
          requestedHours,
          eligibilitySnapshot: fixtureEligibilitySnapshot(requestedHours),
        },
      },
      { overwriteImmutable: true, runValidators: true },
    );
    if (result.modifiedCount > 0) {
      backfilled.push(...candidates.map((doc) => doc._id.toString()));
    }
  }

  const remainingMissing = await findRequestsMissingEligibilitySnapshot();
  return { backfilled, remainingMissing };
}
