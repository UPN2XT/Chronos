import { Types, type ClientSession } from "mongoose";
import {
  assertMarketplaceStudentEligibility,
  filterMarketplaceEligibleProfiles,
  getStudentProfile,
  syncStudentStudyGroup,
  type CurrentAccount,
  type MarketplaceStudentEligibility,
} from "../accounts/service.js";
import { acquireOfferingTermMutation, prepareOfferingTermMutation } from "../offerings/mutation.js";
import { assertMarketplaceOfferingSlots, assertZeroNetOccupancy } from "../offerings/service.js";
import { ScheduleWorkflow, StudentSchedule } from "../schedules/model.js";
import {
  assertMarketplaceScheduleReady,
  buildMarketplaceDestinationTimetable,
  type MarketplaceScheduleSnapshot,
} from "../schedules/service.js";
import { getAcademicTerm, isBeforeTermDeadline } from "../terms/service.js";
import {
  findMarketplaceCycles,
  type MatchAlgorithmCycle,
  type MatchAlgorithmNode,
} from "./match-algorithm.js";
import {
  SwapMarketplaceMatch,
  SwapMatchReservation,
  SwapMatchSuppression,
  type MarketplaceMatchStatus,
} from "./match-model.js";
import {
  marketplaceMatchDeclinedNotifications,
  marketplaceMatchExecutedNotifications,
  marketplaceMatchExpiredNotifications,
  marketplaceMatchInvalidatedNotifications,
  marketplaceMatchProposedNotifications,
  publishMarketplaceNotifications,
} from "./match-notifications.js";
import { bindMarketplaceRematchScanner, enqueueMarketplaceRematch } from "./match-rematch.js";
import {
  cleanupExpiredMarketplaceScanThrottles,
  consumeStudentMarketplaceScanSlot,
} from "./match-throttle.js";
import {
  ACTIVE_MATCH_STATUS,
  ANONYMOUS_LABELS,
  SUPPRESSION_TTL_MS,
  computeExpiresAt,
  isDuplicateKey,
  isTransientTransactionError,
  preferenceFingerprintFor,
  type CoordinatorMarketplaceFilters,
  type CoordinatorMarketplaceMatchView,
  type CoordinatorMarketplacePage,
  type EligibleOpenRequest,
  type LeanMatch,
  type MarketplaceDestinationTimetable,
  type MarketplaceMatchView,
} from "./match-types.js";
import { SwapRequest } from "./model.js";

export type {
  CoordinatorMarketplaceFilters,
  CoordinatorMarketplaceMatchView,
  CoordinatorMarketplacePage,
  MarketplaceDestinationTimetable,
  MarketplaceMatchParticipantView,
  MarketplaceMatchView,
} from "./match-types.js";
export { startMarketplaceRematchWorker } from "./match-rematch.js";

/** Workflow actor recorded for marketplace exchanges so peers are not shown as editors. */
export const MARKETPLACE_SYSTEM_ACTOR = "system:marketplace";

const DEFAULT_COORDINATOR_PAGE_SIZE = 50;
const MAX_COORDINATOR_PAGE_SIZE = 100;
const CANDIDATE_VALIDATION_CONCURRENCY = 20;
const RECOVERY_BATCH_SIZE = 50;
const SUPPRESSION_CLEANUP_BATCH_SIZE = 1_000;
const FULLY_CONFIRMED_FILTER = {
  "participants.confirmationStatus": { $nin: ["Pending", "Declined"] },
} as const;
const NOT_FULLY_CONFIRMED_FILTER = {
  "participants.confirmationStatus": { $in: ["Pending", "Declined"] },
} as const;

type TerminalMatchStatus = Exclude<MarketplaceMatchStatus, "AwaitingConfirmation" | "Executed">;

export class MarketplaceMatchError extends Error {
  /** The match must be terminated after the failed transaction rolls back. */
  public readonly terminalStatus: "Invalidated" | "Expired" | undefined;
  public readonly retryAfterSeconds: number | undefined;

  constructor(
    public readonly status: 400 | 403 | 404 | 409 | 429,
    message: string,
    options: { terminalStatus?: "Invalidated" | "Expired"; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.terminalStatus = options.terminalStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

type MatchParticipant = LeanMatch["participants"][number];

type CycleParticipantInput = Pick<
  MatchParticipant,
  | "requestId"
  | "studentProfileId"
  | "studentUserId"
  | "currentGroup"
  | "destinationGroup"
  | "currentTemplateId"
  | "destinationTemplateId"
  | "scheduleId"
  | "scheduleRevision"
>;

type ValidatedRequest = {
  _id: Types.ObjectId;
  requester: Types.ObjectId;
  currentGroup: string;
  desiredGroups: string[];
  desiredGroupTemplateIds: Types.ObjectId[];
};

type ValidatedParticipant = {
  request: ValidatedRequest;
  eligibility: MarketplaceStudentEligibility;
  schedule: MarketplaceScheduleSnapshot;
};

type LiveParticipant = ValidatedParticipant & { input: CycleParticipantInput };

type CandidateContext = {
  nodes: MatchAlgorithmNode[];
  entries: Map<string, ValidatedParticipant>;
};

type ProposedMatch = { id: string; participantUserIds: string[] };

type TermSummary = {
  id: string;
  name: string;
  academicYear: string;
  season: string;
  startsAt: Date | null;
};

type Validation<T> = { ok: true; value: T } | { ok: false; reason: string };

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function nextInCycle<T>(items: readonly T[], index: number): T {
  return items[(index + 1) % items.length]!;
}

function isMatchObjectId(value: string) {
  return Types.ObjectId.isValid(value) && /^[a-f\d]{24}$/i.test(value);
}

/**
 * Compatibility of a whole directed exchange cycle: one cohort and course set,
 * distinct groups, every participant wants the next participant's group, and the
 * permutation leaves every slot's occupancy unchanged.
 */
function cycleProblem(entries: readonly ValidatedParticipant[]): string | null {
  const first = entries[0];
  if (!first || entries.length < 2 || entries.length > 3) {
    return "The exchange cycle is no longer consistent.";
  }
  const courseKey = first.schedule.requiredCourseCodes.join(",");
  const groups = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    const donor = nextInCycle(entries, index);
    if (
      entry.eligibility.major !== first.eligibility.major ||
      entry.eligibility.currentSemester !== first.eligibility.currentSemester
    ) {
      return "Participants no longer share compatible schedule groups.";
    }
    if (entry.schedule.requiredCourseCodes.join(",") !== courseKey) {
      return "Participants must still share the same registered course set.";
    }
    if (groups.has(entry.schedule.groupNumber)) {
      return "The exchange cycle is no longer consistent.";
    }
    groups.add(entry.schedule.groupNumber);
    if (!entry.request.desiredGroups.includes(donor.schedule.groupNumber)) {
      return "A participant preference no longer matches this exchange.";
    }
    if (
      entry.request.desiredGroupTemplateIds.length > 0 &&
      !entry.request.desiredGroupTemplateIds.some(
        (templateId) => templateId.toString() === donor.schedule.standardTemplateId,
      )
    ) {
      return "A destination template is no longer valid.";
    }
  }

  const occupancy = assertZeroNetOccupancy(
    entries.map((entry, index) => ({
      from: entry.schedule.assignments,
      to: nextInCycle(entries, index).schedule.assignments,
    })),
  );
  return occupancy.ok ? null : occupancy.reason;
}

function confirmedCount(match: LeanMatch) {
  return match.participants.filter((participant) => participant.confirmationStatus === "Confirmed")
    .length;
}

function isFullyConfirmed(match: Pick<LeanMatch, "participants">) {
  return match.participants.every((participant) => participant.confirmationStatus === "Confirmed");
}

function participantUserIds(match: Pick<LeanMatch, "participants">) {
  return match.participants.map((participant) => participant.studentUserId);
}

function workflowReason(
  match: Pick<LeanMatch, "_id" | "matchType">,
  previousGroup: string,
  newGroup: string,
) {
  return `Marketplace ${match.matchType} exchange ${match._id.toString()}: group ${previousGroup} → ${newGroup}`;
}

type MarketplaceMatchDependencies = {
  now: () => Date;
  startSession: () => Promise<ClientSession>;
  prepareOfferingMutation: (academicTermId: string) => Promise<void>;
  acquireOfferingMutation: (academicTermId: string, session: ClientSession) => Promise<void>;
  getTerm: typeof getAcademicTerm;
  getStudentProfile: typeof getStudentProfile;
  enqueueRematch: (academicTermId: string) => Promise<void>;
  consumeScanSlot: typeof consumeStudentMarketplaceScanSlot;
  /** Test hook invoked before each execution write stage; throwing aborts the transaction. */
  executionWriteHook?: ((stage: string) => Promise<void>) | undefined;
};

const defaultDependencies: MarketplaceMatchDependencies = {
  now: () => new Date(),
  startSession: () => SwapMarketplaceMatch.db.startSession(),
  prepareOfferingMutation: prepareOfferingTermMutation,
  acquireOfferingMutation: acquireOfferingTermMutation,
  getTerm: getAcademicTerm,
  getStudentProfile,
  enqueueRematch: (academicTermId) => enqueueMarketplaceRematch(academicTermId),
  consumeScanSlot: consumeStudentMarketplaceScanSlot,
};

export function createMarketplaceMatchService(
  overrides: Partial<MarketplaceMatchDependencies> = {},
) {
  const deps: MarketplaceMatchDependencies = { ...defaultDependencies, ...overrides };

  async function withTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await deps.startSession();
    try {
      session.startTransaction();
      const result = await work(session);
      await session.commitTransaction();
      return result;
    } catch (error) {
      if (session.inTransaction()) {
        try {
          await session.abortTransaction();
        } catch {
          // Preserve the original failure.
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async function writeStage(stage: string) {
    if (deps.executionWriteHook) await deps.executionWriteHook(stage);
  }

  /** Rematch only after the lifecycle transaction committed; failures are retried by the job row. */
  async function enqueueRematchSafely(academicTermIds: Iterable<string>) {
    for (const academicTermId of new Set(academicTermIds)) {
      if (!academicTermId) continue;
      try {
        await deps.enqueueRematch(academicTermId);
      } catch (error) {
        console.error("Unable to enqueue marketplace rematch", academicTermId, error);
      }
    }
  }

  async function releaseReservations(matchId: Types.ObjectId, session: ClientSession) {
    await SwapMatchReservation.deleteMany({ matchId }, { session });
  }

  async function suppressCandidate(
    match: Pick<LeanMatch, "candidateKey" | "preferenceFingerprint" | "academicTermId">,
    reason: "declined" | "expired",
    now: Date,
    session: ClientSession,
  ) {
    await SwapMatchSuppression.findOneAndUpdate(
      {
        candidateKey: match.candidateKey,
        preferenceFingerprint: match.preferenceFingerprint,
        academicTermId: match.academicTermId,
      },
      {
        $set: { suppressedUntil: new Date(now.getTime() + SUPPRESSION_TTL_MS), reason },
        $setOnInsert: {
          candidateKey: match.candidateKey,
          preferenceFingerprint: match.preferenceFingerprint,
          academicTermId: match.academicTermId,
        },
      },
      { upsert: true, session },
    );
  }

  /** Idempotent: only an AwaitingConfirmation match transitions, and only once. */
  async function markTerminal(
    matchId: Types.ObjectId,
    status: TerminalMatchStatus,
    reason: string,
    now: Date,
    session: ClientSession,
  ) {
    const updated = (await SwapMarketplaceMatch.findOneAndUpdate(
      { _id: matchId, status: ACTIVE_MATCH_STATUS },
      { $set: { status, terminalReason: reason, terminalAt: now } },
      { returnDocument: "after", session, runValidators: true },
    ).lean()) as LeanMatch | null;
    if (updated) await releaseReservations(matchId, session);
    return updated;
  }

  async function notifyTerminated(
    match: LeanMatch,
    status: "Invalidated" | "Expired",
    reason: string,
    now: Date,
    session: ClientSession,
  ) {
    await publishMarketplaceNotifications(
      status === "Expired"
        ? marketplaceMatchExpiredNotifications({
            matchId: match._id.toString(),
            participantUserIds: participantUserIds(match),
            occurredAt: now,
          })
        : marketplaceMatchInvalidatedNotifications({
            matchId: match._id.toString(),
            participantUserIds: participantUserIds(match),
            reason,
            occurredAt: now,
          }),
      session,
    );
  }

  /** Terminate one match in its own transaction. Callers enqueue a rematch afterwards. */
  async function terminateMatch(
    matchId: Types.ObjectId,
    status: "Invalidated" | "Expired",
    reason: string,
  ) {
    const now = deps.now();
    return withTransaction(async (session) => {
      const terminated = await markTerminal(matchId, status, reason, now, session);
      if (!terminated) return null;
      if (status === "Expired") await suppressCandidate(terminated, "expired", now, session);
      await notifyTerminated(terminated, status, reason, now, session);
      return terminated;
    });
  }

  async function invalidateMatching(
    filter: Record<string, unknown>,
    reason: string,
    session: ClientSession,
    options: { notify?: boolean },
  ) {
    const now = deps.now();
    const matches = (await SwapMarketplaceMatch.find({ ...filter, status: ACTIVE_MATCH_STATUS })
      .session(session)
      .lean()) as unknown as LeanMatch[];
    const academicTermIds = new Set<string>();
    const matchIds: string[] = [];
    for (const match of matches) {
      const terminated = await markTerminal(match._id, "Invalidated", reason, now, session);
      if (!terminated) continue;
      academicTermIds.add(terminated.academicTermId);
      matchIds.push(terminated._id.toString());
      if (options.notify !== false) {
        await notifyTerminated(terminated, "Invalidated", reason, now, session);
      }
    }
    return { academicTermIds: [...academicTermIds], matchIds };
  }

  /**
   * Invalidate active matches that include any of the given request IDs inside the
   * caller's transaction. The caller enqueues a rematch for the returned terms after commit.
   */
  async function invalidateMatchesForRequestIds(
    requestIds: readonly Types.ObjectId[],
    reason: string,
    session: ClientSession,
    options: { notify?: boolean } = {},
  ) {
    if (requestIds.length === 0) return { academicTermIds: [], matchIds: [] };
    return invalidateMatching(
      { "participants.requestId": { $in: [...requestIds] } },
      reason,
      session,
      options,
    );
  }

  async function invalidateMatchesForStudentUserIds(
    userIds: readonly string[],
    reason: string,
    session: ClientSession,
    options: { notify?: boolean } = {},
  ) {
    if (userIds.length === 0) return { academicTermIds: [], matchIds: [] };
    return invalidateMatching(
      { "participants.studentUserId": { $in: [...userIds] } },
      reason,
      session,
      options,
    );
  }

  /**
   * Reload and validate every participant of a cycle through the accounts, schedules
   * and offerings services. Used for proposal, confirmation, execution and reconciliation.
   */
  async function loadLiveCycle(
    academicTermId: string,
    inputs: readonly CycleParticipantInput[],
    session: ClientSession | null,
  ): Promise<Validation<LiveParticipant[]>> {
    const live: LiveParticipant[] = [];
    for (const input of inputs) {
      const request = await SwapRequest.findById(input.requestId)
        .select(
          "requester academicTermId status currentGroup desiredGroups desiredGroupTemplateIds",
        )
        .session(session)
        .lean();
      if (!request || request.status !== "Open" || request.academicTermId !== academicTermId) {
        return fail("A participant swap preference is no longer open.");
      }
      if (request.requester.toString() !== input.studentProfileId.toString()) {
        return fail("A participant swap preference ownership changed.");
      }
      if (
        request.currentGroup !== input.currentGroup ||
        !request.desiredGroups.includes(input.destinationGroup)
      ) {
        return fail("A participant preference no longer matches this exchange.");
      }

      const eligibility = await assertMarketplaceStudentEligibility(
        {
          userId: input.studentUserId,
          profileId: input.studentProfileId,
          expectedAcademicTermId: academicTermId,
        },
        session,
      );
      if (!eligibility.ok) {
        return fail("A participant is no longer eligible for the marketplace.");
      }

      const schedule = await assertMarketplaceScheduleReady(
        {
          studentUserId: input.studentUserId,
          academicTermId,
          expectedScheduleId: input.scheduleId,
          expectedRevision: input.scheduleRevision,
          expectedGroupNumber: input.currentGroup,
          expectedTemplateId: input.currentTemplateId.toString(),
          major: eligibility.value.major,
          semester: eligibility.value.currentSemester,
        },
        session,
      );
      if (!schedule.ok) {
        return fail("A participant schedule changed. This marketplace match is no longer valid.");
      }

      live.push({
        input,
        request: {
          _id: request._id,
          requester: request.requester,
          currentGroup: request.currentGroup,
          desiredGroups: [...request.desiredGroups],
          desiredGroupTemplateIds: [...(request.desiredGroupTemplateIds ?? [])],
        },
        eligibility: eligibility.value,
        schedule: schedule.value,
      });
    }

    for (let index = 0; index < live.length; index++) {
      const entry = live[index]!;
      const donor = nextInCycle(live, index);
      if (
        entry.input.destinationGroup !== donor.schedule.groupNumber ||
        entry.input.destinationTemplateId.toString() !== donor.schedule.standardTemplateId
      ) {
        return fail("The exchange cycle is no longer consistent.");
      }
    }

    const problem = cycleProblem(live);
    if (problem) return fail(problem);

    for (const entry of live) {
      const slots = await assertMarketplaceOfferingSlots(
        { academicTermId, assignments: entry.schedule.assignments },
        session,
      );
      if (!slots.ok) {
        return fail("The published group schedules have changed. Refresh and try again.");
      }
    }

    return { ok: true, value: live };
  }

  /** Every eligible, unreserved Open preference in the term, oldest first (no truncation). */
  async function loadCandidateContext(academicTermId: string): Promise<CandidateContext> {
    const openRequests = (await SwapRequest.find({ status: "Open", academicTermId })
      .select(
        "requester academicTermId currentGroup currentGroupTemplateId desiredGroups desiredGroupTemplateIds currentSchedule.scheduleId currentSchedule.revision createdAt status",
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean()) as unknown as EligibleOpenRequest[];
    if (openRequests.length < 2) return { nodes: [], entries: new Map() };

    const reserved = await SwapMatchReservation.find({
      requestId: { $in: openRequests.map((request) => request._id) },
    })
      .select("requestId")
      .lean();
    const reservedIds = new Set(reserved.map((row) => row.requestId.toString()));
    const candidates = openRequests.filter(
      (request) => !reservedIds.has(request._id.toString()) && request.currentGroupTemplateId,
    );

    const { eligibleByProfileId } = await filterMarketplaceEligibleProfiles(
      candidates.map((request) => request.requester),
      academicTermId,
    );

    const nodes: MatchAlgorithmNode[] = [];
    const entries = new Map<string, ValidatedParticipant>();
    for (let start = 0; start < candidates.length; start += CANDIDATE_VALIDATION_CONCURRENCY) {
      const chunk = candidates.slice(start, start + CANDIDATE_VALIDATION_CONCURRENCY);
      const validated = await Promise.all(
        chunk.map(async (request) => {
          const eligibility = eligibleByProfileId.get(request.requester.toString());
          if (!eligibility || !request.currentGroupTemplateId) return null;
          const schedule = await assertMarketplaceScheduleReady({
            studentUserId: eligibility.userId,
            academicTermId,
            expectedScheduleId: request.currentSchedule.scheduleId,
            expectedRevision: request.currentSchedule.revision,
            expectedGroupNumber: request.currentGroup,
            expectedTemplateId: request.currentGroupTemplateId.toString(),
            major: eligibility.major,
            semester: eligibility.currentSemester,
          });
          if (!schedule.ok || !Types.ObjectId.isValid(schedule.value.standardTemplateId)) {
            return null;
          }
          return {
            request: {
              _id: request._id,
              requester: request.requester,
              currentGroup: request.currentGroup,
              desiredGroups: [...request.desiredGroups],
              desiredGroupTemplateIds: [...(request.desiredGroupTemplateIds ?? [])],
            },
            eligibility,
            schedule: schedule.value,
            createdAt: request.createdAt,
          };
        }),
      );
      for (const entry of validated) {
        if (!entry) continue;
        const requestId = entry.request._id.toString();
        entries.set(requestId, entry);
        nodes.push({
          requestId,
          createdAt: entry.createdAt,
          currentGroup: entry.schedule.groupNumber,
          desiredGroups: entry.request.desiredGroups,
          partitionKey: [
            academicTermId,
            entry.eligibility.major,
            entry.eligibility.currentSemester,
            entry.schedule.requiredCourseCodes.join(","),
          ].join("|"),
        });
      }
    }
    return { nodes, entries };
  }

  /**
   * Reserve and create one proposed match. Returns null when the candidate is
   * suppressed, stale or lost a reservation race so the caller can try the next one.
   */
  async function proposeCycle(
    academicTermId: string,
    cycle: MatchAlgorithmCycle,
    context: CandidateContext,
    swapDeadline: Date,
  ): Promise<ProposedMatch | null> {
    const now = deps.now();
    const expiresAt = computeExpiresAt(now, swapDeadline);
    if (expiresAt.getTime() <= now.getTime()) return null;

    const entries: ValidatedParticipant[] = [];
    for (const requestId of cycle.participantRequestIds) {
      const entry = context.entries.get(requestId);
      if (!entry) return null;
      entries.push(entry);
    }
    if (cycleProblem(entries)) return null;

    const inputs: CycleParticipantInput[] = entries.map((entry, index) => {
      const donor = nextInCycle(entries, index);
      return {
        requestId: entry.request._id,
        studentProfileId: entry.eligibility.profileId,
        studentUserId: entry.eligibility.userId,
        currentGroup: entry.schedule.groupNumber,
        destinationGroup: donor.schedule.groupNumber,
        currentTemplateId: new Types.ObjectId(entry.schedule.standardTemplateId),
        destinationTemplateId: new Types.ObjectId(donor.schedule.standardTemplateId),
        scheduleId: entry.schedule.scheduleId,
        scheduleRevision: entry.schedule.revision,
      };
    });
    if (inputs.some((input, index) => input.destinationGroup !== cycle.destinationGroups[index])) {
      return null;
    }

    const fingerprint = preferenceFingerprintFor(
      entries.map((entry) => ({
        requestId: entry.request._id.toString(),
        currentGroup: entry.request.currentGroup,
        desiredGroups: entry.request.desiredGroups,
      })),
    );
    const suppressed = await SwapMatchSuppression.exists({
      candidateKey: cycle.candidateKey,
      preferenceFingerprint: fingerprint,
      academicTermId,
      suppressedUntil: { $gt: now },
    });
    if (suppressed) return null;

    try {
      return await withTransaction(async (session) => {
        const live = await loadLiveCycle(academicTermId, inputs, session);
        if (!live.ok) return null;

        const matchId = new Types.ObjectId();
        await SwapMatchReservation.insertMany(
          inputs.map((input) => ({
            requestId: input.requestId,
            matchId,
            studentUserId: input.studentUserId,
          })),
          { session, ordered: true },
        );
        await SwapMarketplaceMatch.create(
          [
            {
              _id: matchId,
              academicTermId,
              matchType: cycle.matchType,
              status: ACTIVE_MATCH_STATUS,
              candidateKey: cycle.candidateKey,
              preferenceFingerprint: fingerprint,
              participants: inputs.map((input, index) => ({
                ...input,
                anonymousLabel: ANONYMOUS_LABELS[index] ?? `Participant ${index + 1}`,
                confirmationStatus: "Pending",
                confirmedAt: null,
                declinedAt: null,
              })),
              proposedAt: now,
              expiresAt,
            },
          ],
          { session },
        );
        const userIds = inputs.map((input) => input.studentUserId);
        await publishMarketplaceNotifications(
          marketplaceMatchProposedNotifications({
            matchId: matchId.toString(),
            matchType: cycle.matchType,
            participantUserIds: userIds,
            expiresAt,
            occurredAt: now,
          }),
          session,
        );
        return { id: matchId.toString(), participantUserIds: userIds };
      });
    } catch (error) {
      if (isDuplicateKey(error) || isTransientTransactionError(error)) return null;
      throw error;
    }
  }

  /** Invalidate active matches in a term whose participants are no longer eligible. */
  async function reconcileStaleMatches(academicTermId: string) {
    const active = (await SwapMarketplaceMatch.find({
      academicTermId,
      status: ACTIVE_MATCH_STATUS,
    })
      .sort({ proposedAt: 1, _id: 1 })
      .lean()) as unknown as LeanMatch[];
    for (const match of active) {
      try {
        const live = await loadLiveCycle(academicTermId, match.participants, null);
        if (!live.ok) await terminateMatch(match._id, "Invalidated", live.reason);
      } catch (error) {
        console.error("Unable to reconcile marketplace match", match._id.toString(), error);
      }
    }
  }

  /**
   * Scan one term. Proposals created here never enqueue rematches; only lifecycle
   * terminations do, which prevents scan recursion.
   */
  async function scanTerm(academicTermId: string) {
    const created: ProposedMatch[] = [];
    const failures: unknown[] = [];
    const term = await deps.getTerm(academicTermId);
    if (!term || !isBeforeTermDeadline(term, "normal-student-schedule-swap", deps.now())) {
      return { created, failures };
    }

    await reconcileStaleMatches(academicTermId);
    const context = await loadCandidateContext(academicTermId);
    const cycles = findMarketplaceCycles(context.nodes);
    const used = new Set<string>();
    for (const cycle of cycles) {
      if (cycle.participantRequestIds.some((requestId) => used.has(requestId))) continue;
      try {
        const proposed = await proposeCycle(academicTermId, cycle, context, term.swapDeadline);
        if (!proposed) continue;
        for (const requestId of cycle.participantRequestIds) used.add(requestId);
        created.push(proposed);
      } catch (error) {
        failures.push(error);
        console.error("Unable to propose marketplace match", cycle.candidateKey, error);
      }
    }
    return { created, failures };
  }

  /**
   * Execute a fully confirmed match inside the caller's transaction. The caller must
   * already hold the term offering mutation lock. Every write stage commits or rolls
   * back together with the final confirmation.
   */
  async function executeInTransaction(match: LeanMatch, session: ClientSession, now: Date) {
    const term = await deps.getTerm(match.academicTermId, session);
    if (!term) {
      throw new MarketplaceMatchError(404, "Academic term not found.", {
        terminalStatus: "Invalidated",
      });
    }
    if (!isBeforeTermDeadline(term, "normal-student-schedule-swap", now)) {
      throw new MarketplaceMatchError(
        403,
        "The whole-schedule swap deadline for this term has passed.",
        { terminalStatus: "Invalidated" },
      );
    }

    const loaded = await loadLiveCycle(match.academicTermId, match.participants, session);
    if (!loaded.ok) {
      throw new MarketplaceMatchError(409, loaded.reason, { terminalStatus: "Invalidated" });
    }
    const live = loaded.value;

    /*
     * Capacity integrity: a closed permutation of complete group templates moves
     * each student onto a schedule another participant vacates. assertZeroNetOccupancy
     * (inside loadLiveCycle) proves the net seat delta is zero for every slot, so
     * assignedStudentCount is intentionally not incremented or decremented.
     */
    await writeStage("match-status");
    const claimed = (await SwapMarketplaceMatch.findOneAndUpdate(
      { _id: match._id, status: ACTIVE_MATCH_STATUS, ...FULLY_CONFIRMED_FILTER },
      {
        $set: {
          status: "Executed",
          executedAt: now,
          terminalAt: now,
          terminalReason: "All participants confirmed; schedules exchanged.",
        },
      },
      { returnDocument: "after", session, runValidators: true },
    ).lean()) as LeanMatch | null;
    if (!claimed) {
      throw new MarketplaceMatchError(
        409,
        "This marketplace match was executed or changed concurrently.",
      );
    }

    const moves = live.map((entry, index) => ({
      entry,
      donor: nextInCycle(live, index),
      nextRevision: entry.schedule.revision + 1,
    }));

    for (const [index, { entry, donor, nextRevision }] of moves.entries()) {
      await writeStage(`schedule-update-${index}`);
      const scheduleUpdate = await StudentSchedule.updateOne(
        {
          _id: new Types.ObjectId(entry.schedule.scheduleId),
          studentUserId: entry.input.studentUserId,
          academicTermId: match.academicTermId,
          revision: entry.schedule.revision,
          standardTemplateId: entry.schedule.standardTemplateId,
          groupNumber: entry.schedule.groupNumber,
        },
        {
          $set: {
            revision: nextRevision,
            standardTemplateId: donor.schedule.standardTemplateId,
            groupNumber: donor.schedule.groupNumber,
            assignments: donor.schedule.assignments,
            validation: {
              revision: nextRevision,
              checkedAt: now,
              checkedBy: MARKETPLACE_SYSTEM_ACTOR,
              blockingIssues: [],
            },
          },
        },
        { runValidators: true, session },
      );
      if (scheduleUpdate.matchedCount !== 1) {
        throw new MarketplaceMatchError(
          409,
          "A student schedule changed while executing this marketplace match.",
        );
      }
      await syncStudentStudyGroup(entry.eligibility.profileId, donor.schedule.groupNumber, session);
    }

    await writeStage("workflow-update");
    for (const { entry, donor, nextRevision } of moves) {
      const workflowUpdate = await ScheduleWorkflow.updateOne(
        { studentUserId: entry.input.studentUserId, academicTermId: match.academicTermId },
        {
          $push: {
            actions: {
              action: "swap-completed",
              occurredAt: now,
              actorUserId: MARKETPLACE_SYSTEM_ACTOR,
              // scheduleStage keys "processed" on the schedule id; the match id is in the reason.
              sourceId: entry.schedule.scheduleId,
              revision: nextRevision,
              reason: workflowReason(match, entry.schedule.groupNumber, donor.schedule.groupNumber),
            },
          },
        },
        { runValidators: true, session },
      );
      if (workflowUpdate.matchedCount !== 1) {
        throw new MarketplaceMatchError(
          409,
          "A student schedule workflow changed while executing this marketplace match.",
        );
      }
    }

    await writeStage("request-complete");
    for (const { entry } of moves) {
      const requestUpdate = await SwapRequest.findOneAndUpdate(
        { _id: entry.request._id, status: "Open", requester: entry.eligibility.profileId },
        {
          $set: {
            status: "Completed",
            completionSource: "marketplace",
            marketplaceMatchId: match._id,
          },
        },
        { session, runValidators: true },
      ).lean();
      if (!requestUpdate) {
        throw new MarketplaceMatchError(
          409,
          "A swap preference changed while executing this marketplace match.",
        );
      }
    }
    // Close any leftover Open preferences silently, matching manual swap completion.
    await SwapRequest.updateMany(
      { requester: { $in: live.map((entry) => entry.eligibility.profileId) }, status: "Open" },
      { $set: { status: "Withdrawn" } },
      { runValidators: true, session },
    );

    await writeStage("reservation-release");
    await releaseReservations(match._id, session);

    await writeStage("notification");
    await publishMarketplaceNotifications(
      marketplaceMatchExecutedNotifications({
        matchId: match._id.toString(),
        matchType: match.matchType,
        occurredAt: now,
        participants: moves.map(({ entry, donor }) => ({
          userId: entry.input.studentUserId,
          previousGroup: entry.schedule.groupNumber,
          newGroup: donor.schedule.groupNumber,
        })),
      }),
      session,
    );

    return claimed;
  }

  /** Map an aborted confirmation/execution failure and terminate the match when required. */
  async function handleExecutionFailure(
    matchId: Types.ObjectId,
    academicTermId: string,
    error: unknown,
  ): Promise<unknown> {
    if (error instanceof MarketplaceMatchError) {
      const terminalStatus = error.terminalStatus;
      if (terminalStatus) {
        try {
          const terminated = await terminateMatch(
            matchId,
            terminalStatus,
            terminalStatus === "Expired" ? "Confirmation window elapsed." : error.message,
          );
          if (terminated) await enqueueRematchSafely([academicTermId]);
        } catch (cleanupError) {
          console.error(
            "Unable to terminate marketplace match after failed execution",
            matchId.toString(),
            cleanupError,
          );
        }
      }
      return error;
    }
    if (isTransientTransactionError(error)) {
      return new MarketplaceMatchError(
        409,
        "This marketplace match changed concurrently. Refresh and try again.",
      );
    }
    return error;
  }

  async function termSummaries(academicTermIds: Iterable<string>) {
    const unique = [...new Set(academicTermIds)];
    const summaries = new Map<string, TermSummary>();
    await Promise.all(
      unique.map(async (id) => {
        try {
          const term = await deps.getTerm(id);
          if (!term) return;
          summaries.set(id, {
            id,
            name: term.name,
            academicYear: term.academicYear,
            season: term.season,
            startsAt: term.startsAt ?? null,
          });
        } catch (error) {
          console.error("Unable to load academic term for marketplace view", id, error);
        }
      }),
    );
    return summaries;
  }

  async function toStudentViews(
    matches: readonly LeanMatch[],
    viewerUserId: string,
  ): Promise<MarketplaceMatchView[]> {
    if (matches.length === 0) return [];
    const now = deps.now();
    const terms = await termSummaries(matches.map((match) => match.academicTermId));
    let cohort: { major: string; semester: number } | null = null;
    try {
      const profile = await deps.getStudentProfile(viewerUserId);
      if (profile?.major) cohort = { major: profile.major, semester: profile.currentSemester };
    } catch (error) {
      console.error("Unable to load student cohort for marketplace timetables", error);
    }

    const timetables = new Map<string, Promise<MarketplaceDestinationTimetable | null>>();
    const destinationTimetable = (academicTermId: string, templateId: string) => {
      if (!cohort) return Promise.resolve(null);
      const key = `${academicTermId}|${templateId}`;
      let pending = timetables.get(key);
      if (!pending) {
        pending = buildMarketplaceDestinationTimetable({
          academicTermId,
          templateId,
          major: cohort.major,
          semester: cohort.semester,
        })
          .then((result) => (result.ok ? result.value : null))
          .catch((error: unknown) => {
            console.error("Unable to build marketplace destination timetable", key, error);
            return null;
          });
        timetables.set(key, pending);
      }
      return pending;
    };

    return Promise.all(
      matches.map(async (match) => {
        const viewer = match.participants.find(
          (participant) => participant.studentUserId === viewerUserId,
        );
        const awaiting = match.status === ACTIVE_MATCH_STATUS && match.expiresAt > now;
        const term = terms.get(match.academicTermId);
        const participants = await Promise.all(
          match.participants.map(async (participant) => ({
            anonymousLabel: participant.anonymousLabel,
            currentGroup: participant.currentGroup,
            destinationGroup: participant.destinationGroup,
            confirmationStatus: participant.confirmationStatus,
            confirmedAt: participant.confirmedAt?.toISOString() ?? null,
            isViewer: participant.studentUserId === viewerUserId,
            destinationTemplateId: participant.destinationTemplateId.toString(),
            scheduleRevision: participant.scheduleRevision,
            destinationTimetable: await destinationTimetable(
              match.academicTermId,
              participant.destinationTemplateId.toString(),
            ),
          })),
        );
        return {
          id: match._id.toString(),
          academicTermId: match.academicTermId,
          academicTermName: term?.name ?? null,
          academicYear: term?.academicYear ?? null,
          season: term?.season ?? null,
          matchType: match.matchType,
          status: match.status,
          proposedAt: match.proposedAt.toISOString(),
          expiresAt: match.expiresAt.toISOString(),
          executedAt: match.executedAt?.toISOString() ?? null,
          terminalReason: match.terminalReason,
          confirmedCount: confirmedCount(match),
          participantCount: match.participants.length,
          viewerConfirmationStatus: viewer?.confirmationStatus ?? null,
          participants,
          canConfirm: Boolean(awaiting && viewer?.confirmationStatus === "Pending"),
          canDecline: Boolean(awaiting && viewer && viewer.confirmationStatus !== "Declined"),
        };
      }),
    );
  }

  function toCoordinatorView(
    match: LeanMatch,
    terms: Map<string, TermSummary>,
  ): CoordinatorMarketplaceMatchView {
    const term = terms.get(match.academicTermId);
    return {
      id: match._id.toString(),
      academicTermId: match.academicTermId,
      academicTermName: term?.name ?? null,
      academicYear: term?.academicYear ?? null,
      season: term?.season ?? null,
      matchType: match.matchType,
      status: match.status,
      proposedAt: match.proposedAt.toISOString(),
      expiresAt: match.expiresAt.toISOString(),
      executedAt: match.executedAt?.toISOString() ?? null,
      terminalReason: match.terminalReason,
      confirmedCount: confirmedCount(match),
      participantCount: match.participants.length,
      participants: match.participants.map((participant) => ({
        anonymousLabel: participant.anonymousLabel,
        currentGroup: participant.currentGroup,
        destinationGroup: participant.destinationGroup,
        confirmationStatus: participant.confirmationStatus,
        scheduleId: participant.scheduleId,
        scheduleRevision: participant.scheduleRevision,
      })),
    };
  }

  async function expireDue(filter: Record<string, unknown>) {
    const now = deps.now();
    // Fully confirmed matches are left to recoverFullyConfirmedMatches.
    const due = (await SwapMarketplaceMatch.find({
      ...filter,
      ...NOT_FULLY_CONFIRMED_FILTER,
      status: ACTIVE_MATCH_STATUS,
      expiresAt: { $lte: now },
    })
      .select("_id academicTermId")
      .sort({ expiresAt: 1, _id: 1 })
      .lean()) as { _id: Types.ObjectId; academicTermId: string }[];

    const expiredMatchIds: string[] = [];
    const academicTermIds: string[] = [];
    for (const row of due) {
      try {
        const expired = await terminateMatch(row._id, "Expired", "Confirmation window elapsed.");
        if (!expired) continue;
        expiredMatchIds.push(expired._id.toString());
        academicTermIds.push(expired.academicTermId);
      } catch (error) {
        console.error("Unable to expire marketplace match", row._id.toString(), error);
      }
    }
    await enqueueRematchSafely(academicTermIds);
    return { expiredMatchIds };
  }

  async function expireDueMatches(matchId?: string) {
    if (matchId !== undefined) {
      if (!isMatchObjectId(matchId)) return { expiredMatchIds: [] };
      return expireDue({ _id: new Types.ObjectId(matchId) });
    }
    return expireDue({});
  }

  async function scanAndProposeMatches(academicTermId?: string) {
    const termIds = academicTermId
      ? [academicTermId]
      : ((await SwapRequest.distinct("academicTermId", { status: "Open" })) as string[])
          .map(String)
          .sort();
    const createdMatchIds: string[] = [];
    const failures: unknown[] = [];
    for (const termId of termIds) {
      try {
        const result = await scanTerm(termId);
        createdMatchIds.push(...result.created.map((match) => match.id));
        failures.push(...result.failures);
      } catch (error) {
        failures.push(error);
        console.error("Unable to scan marketplace term", termId, error);
      }
    }
    // Surface failures so the rematch job retries; created proposals are already committed.
    if (failures.length > 0) throw failures[0];
    return { createdMatchIds };
  }

  async function scanForStudent(caller: CurrentAccount) {
    if (caller.role !== "normal-student") {
      throw new MarketplaceMatchError(
        403,
        "Only normal students may refresh marketplace matching.",
      );
    }
    const slot = await deps.consumeScanSlot(caller.id, deps.now().getTime());
    if (!slot.ok) {
      throw new MarketplaceMatchError(
        429,
        "You are checking for matches too often. Try again in a few seconds.",
        { retryAfterSeconds: Math.max(1, Math.ceil(slot.retryAfterMs / 1000)) },
      );
    }
    const profile = await deps.getStudentProfile(caller.id);
    const academicTermId = profile?.currentAcademicTermId;
    if (!academicTermId) return { createdMatchIds: [] };

    const { created, failures } = await scanTerm(academicTermId);
    if (failures.length > 0) await enqueueRematchSafely([academicTermId]);
    // Only disclose proposals that include the caller.
    return {
      createdMatchIds: created
        .filter((match) => match.participantUserIds.includes(caller.id))
        .map((match) => match.id),
    };
  }

  async function getMyMatches(caller: CurrentAccount): Promise<MarketplaceMatchView[]> {
    if (caller.role !== "normal-student") {
      throw new MarketplaceMatchError(403, "Only normal students may view marketplace matches.");
    }
    await expireDue({ "participants.studentUserId": caller.id });
    const matches = (await SwapMarketplaceMatch.find({ "participants.studentUserId": caller.id })
      .sort({ proposedAt: -1, _id: -1 })
      .lean()) as unknown as LeanMatch[];
    return toStudentViews(matches, caller.id);
  }

  async function getMatch(caller: CurrentAccount, matchId: string): Promise<MarketplaceMatchView> {
    if (!isMatchObjectId(matchId)) {
      throw new MarketplaceMatchError(400, "Invalid marketplace match identifier.");
    }
    if (caller.role === "coordinator" || caller.role === "administrator") {
      // Coordinators use the oversight endpoint; keep this student-shaped view private.
      throw new MarketplaceMatchError(
        403,
        "Use the coordinator marketplace overview for staff access.",
      );
    }
    if (caller.role !== "normal-student") {
      throw new MarketplaceMatchError(403, "Only participating students may view this match.");
    }
    await expireDueMatches(matchId);
    const match = (await SwapMarketplaceMatch.findById(matchId).lean()) as LeanMatch | null;
    // Do not disclose whether the match exists to non-participants.
    if (
      !match ||
      !match.participants.some((participant) => participant.studentUserId === caller.id)
    ) {
      throw new MarketplaceMatchError(404, "Marketplace match not found.");
    }
    const [view] = await toStudentViews([match], caller.id);
    return view!;
  }

  async function confirmMatch(
    caller: CurrentAccount,
    matchId: string,
  ): Promise<MarketplaceMatchView> {
    if (caller.role !== "normal-student") {
      throw new MarketplaceMatchError(403, "Only normal students may confirm marketplace matches.");
    }
    if (!isMatchObjectId(matchId)) {
      throw new MarketplaceMatchError(400, "Invalid marketplace match identifier.");
    }
    await expireDueMatches(matchId);

    const objectId = new Types.ObjectId(matchId);
    const reference = (await SwapMarketplaceMatch.findById(objectId)
      .select("academicTermId participants.studentUserId participants.confirmationStatus")
      .lean()) as Pick<LeanMatch, "academicTermId" | "participants"> | null;
    if (!reference?.participants.some((participant) => participant.studentUserId === caller.id)) {
      throw new MarketplaceMatchError(404, "Marketplace match not found.");
    }
    const academicTermId = reference.academicTermId;
    // Prepare the term lock outside the transaction when this confirmation is likely final.
    const likelyFinal = reference.participants.every(
      (participant) =>
        participant.studentUserId === caller.id || participant.confirmationStatus === "Confirmed",
    );
    if (likelyFinal) await deps.prepareOfferingMutation(academicTermId);

    let outcome: { match: LeanMatch; executed: boolean };
    try {
      outcome = await withTransaction(async (session) => {
        let lockHeld = false;
        const holdLock = async () => {
          if (lockHeld) return;
          if (!likelyFinal) await deps.prepareOfferingMutation(academicTermId);
          await deps.acquireOfferingMutation(academicTermId, session);
          lockHeld = true;
        };
        if (likelyFinal) await holdLock();

        const now = deps.now();
        const match = (await SwapMarketplaceMatch.findById(objectId)
          .session(session)
          .lean()) as LeanMatch | null;
        const viewer = match?.participants.find(
          (participant) => participant.studentUserId === caller.id,
        );
        if (!match || !viewer) throw new MarketplaceMatchError(404, "Marketplace match not found.");
        if (match.academicTermId !== academicTermId) {
          throw new MarketplaceMatchError(
            409,
            "This marketplace match changed. Refresh and try again.",
          );
        }
        if (match.status !== ACTIVE_MATCH_STATUS) {
          throw new MarketplaceMatchError(
            409,
            "This marketplace match can no longer be confirmed.",
          );
        }
        if (viewer.confirmationStatus === "Declined") {
          throw new MarketplaceMatchError(409, "You already declined this marketplace match.");
        }
        if (viewer.confirmationStatus === "Confirmed" && !isFullyConfirmed(match)) {
          return { match, executed: false };
        }
        if (match.expiresAt.getTime() <= now.getTime()) {
          throw new MarketplaceMatchError(409, "This marketplace match has expired.", {
            terminalStatus: "Expired",
          });
        }

        let current = match;
        if (viewer.confirmationStatus === "Pending") {
          const eligibility = await assertMarketplaceStudentEligibility(
            {
              userId: caller.id,
              profileId: viewer.studentProfileId,
              expectedAcademicTermId: academicTermId,
            },
            session,
          );
          if (!eligibility.ok) {
            throw new MarketplaceMatchError(
              409,
              "A participant is no longer eligible for the marketplace.",
              { terminalStatus: "Invalidated" },
            );
          }
          const updated = (await SwapMarketplaceMatch.findOneAndUpdate(
            {
              _id: objectId,
              status: ACTIVE_MATCH_STATUS,
              participants: {
                $elemMatch: { studentUserId: caller.id, confirmationStatus: "Pending" },
              },
            },
            {
              $set: {
                "participants.$.confirmationStatus": "Confirmed",
                "participants.$.confirmedAt": now,
              },
            },
            { returnDocument: "after", session, runValidators: true },
          ).lean()) as LeanMatch | null;
          if (!updated) {
            throw new MarketplaceMatchError(
              409,
              "This marketplace match changed concurrently. Refresh and try again.",
            );
          }
          current = updated;
        }

        if (!isFullyConfirmed(current)) return { match: current, executed: false };
        // Final confirmation and the schedule permutation commit in this one transaction.
        await holdLock();
        return { match: await executeInTransaction(current, session, now), executed: true };
      });
    } catch (error) {
      throw await handleExecutionFailure(objectId, academicTermId, error);
    }

    if (outcome.executed) await enqueueRematchSafely([academicTermId]);
    const [view] = await toStudentViews([outcome.match], caller.id);
    return view!;
  }

  async function declineMatch(
    caller: CurrentAccount,
    matchId: string,
  ): Promise<MarketplaceMatchView> {
    if (caller.role !== "normal-student") {
      throw new MarketplaceMatchError(403, "Only normal students may decline marketplace matches.");
    }
    if (!isMatchObjectId(matchId)) {
      throw new MarketplaceMatchError(400, "Invalid marketplace match identifier.");
    }
    await expireDueMatches(matchId);

    const objectId = new Types.ObjectId(matchId);
    let declined: LeanMatch;
    try {
      declined = await withTransaction(async (session) => {
        const now = deps.now();
        const match = (await SwapMarketplaceMatch.findById(objectId)
          .session(session)
          .lean()) as LeanMatch | null;
        if (!match?.participants.some((participant) => participant.studentUserId === caller.id)) {
          throw new MarketplaceMatchError(404, "Marketplace match not found.");
        }
        if (match.status !== ACTIVE_MATCH_STATUS) {
          throw new MarketplaceMatchError(409, "This marketplace match can no longer be declined.");
        }

        const updated = (await SwapMarketplaceMatch.findOneAndUpdate(
          { _id: objectId, status: ACTIVE_MATCH_STATUS, "participants.studentUserId": caller.id },
          {
            $set: {
              status: "Declined",
              terminalReason: "A participant declined the exchange.",
              terminalAt: now,
              "participants.$[viewer].confirmationStatus": "Declined",
              "participants.$[viewer].declinedAt": now,
            },
          },
          {
            arrayFilters: [{ "viewer.studentUserId": caller.id }],
            returnDocument: "after",
            session,
            runValidators: true,
          },
        ).lean()) as LeanMatch | null;
        if (!updated) {
          throw new MarketplaceMatchError(
            409,
            "This marketplace match changed concurrently. Refresh and try again.",
          );
        }

        await releaseReservations(objectId, session);
        await suppressCandidate(updated, "declined", now, session);
        await publishMarketplaceNotifications(
          marketplaceMatchDeclinedNotifications({
            matchId: objectId.toString(),
            participantUserIds: participantUserIds(updated),
            declinedByUserId: caller.id,
            occurredAt: now,
          }),
          session,
        );
        return updated;
      });
    } catch (error) {
      if (isTransientTransactionError(error)) {
        throw new MarketplaceMatchError(
          409,
          "This marketplace match changed concurrently. Refresh and try again.",
        );
      }
      throw error;
    }

    await enqueueRematchSafely([declined.academicTermId]);
    const [view] = await toStudentViews([declined], caller.id);
    return view!;
  }

  async function getCoordinatorMatches(
    caller: CurrentAccount,
    filters: CoordinatorMarketplaceFilters = {},
  ): Promise<CoordinatorMarketplacePage> {
    if (caller.role !== "coordinator") {
      throw new MarketplaceMatchError(
        403,
        "Only Coordinators may oversee the schedule swap marketplace.",
      );
    }
    await expireDue({});

    const query: Record<string, unknown> = {};
    if (filters.status) query.status = filters.status;
    if (filters.matchType) query.matchType = filters.matchType;
    if (filters.academicTermId) query.academicTermId = filters.academicTermId;
    if (filters.proposedFrom || filters.proposedTo) {
      query.proposedAt = {
        ...(filters.proposedFrom ? { $gte: new Date(filters.proposedFrom) } : {}),
        ...(filters.proposedTo ? { $lte: new Date(filters.proposedTo) } : {}),
      };
    }

    const page = Math.max(1, Math.floor(filters.page ?? 1));
    const pageSize = Math.min(
      MAX_COORDINATOR_PAGE_SIZE,
      Math.max(1, Math.floor(filters.pageSize ?? DEFAULT_COORDINATOR_PAGE_SIZE)),
    );
    const [totalItems, matches, matchTermIds] = await Promise.all([
      SwapMarketplaceMatch.countDocuments(query),
      SwapMarketplaceMatch.find(query)
        .sort({ proposedAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean() as unknown as Promise<LeanMatch[]>,
      SwapMarketplaceMatch.distinct("academicTermId") as unknown as Promise<string[]>,
    ]);

    // Term choices come from every match, independent of the current filter.
    const availableTermIds = matchTermIds.map(String);
    const terms = await termSummaries([
      ...availableTermIds,
      ...matches.map((match) => match.academicTermId),
    ]);
    const availableTerms = availableTermIds
      .flatMap((id) => {
        const term = terms.get(id);
        return term ? [term] : [];
      })
      .sort(
        (left, right) =>
          (right.startsAt?.getTime() ?? 0) - (left.startsAt?.getTime() ?? 0) ||
          left.id.localeCompare(right.id),
      )
      .map(({ id, name, academicYear, season }) => ({ id, name, academicYear, season }));

    return {
      items: matches.map((match) => toCoordinatorView(match, terms)),
      page,
      pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
      availableTerms,
    };
  }

  /** Retry execution for matches every participant confirmed but that never executed. */
  async function recoverFullyConfirmedMatches() {
    const rows = (await SwapMarketplaceMatch.find({
      status: ACTIVE_MATCH_STATUS,
      ...FULLY_CONFIRMED_FILTER,
    })
      .select("_id academicTermId")
      .sort({ proposedAt: 1, _id: 1 })
      .limit(RECOVERY_BATCH_SIZE)
      .lean()) as { _id: Types.ObjectId; academicTermId: string }[];

    const executedMatchIds: string[] = [];
    for (const row of rows) {
      try {
        await deps.prepareOfferingMutation(row.academicTermId);
        const executed = await withTransaction(async (session) => {
          await deps.acquireOfferingMutation(row.academicTermId, session);
          const match = (await SwapMarketplaceMatch.findById(row._id)
            .session(session)
            .lean()) as LeanMatch | null;
          if (!match || match.status !== ACTIVE_MATCH_STATUS || !isFullyConfirmed(match)) {
            return null;
          }
          return executeInTransaction(match, session, deps.now());
        });
        if (executed) {
          executedMatchIds.push(executed._id.toString());
          await enqueueRematchSafely([row.academicTermId]);
        }
      } catch (error) {
        const mapped = await handleExecutionFailure(row._id, row.academicTermId, error);
        console.error("Unable to recover confirmed marketplace match", row._id.toString(), mapped);
        // Permanent failures must not leave an all-confirmed match stuck forever
        // after a process restart (e.g. missing term/schedules without terminalStatus).
        if (!isTransientTransactionError(error)) {
          const stillOpen = await SwapMarketplaceMatch.findOne({
            _id: row._id,
            status: ACTIVE_MATCH_STATUS,
          })
            .select("_id")
            .lean();
          if (stillOpen) {
            try {
              const reason =
                mapped instanceof Error ? mapped.message : "Marketplace execution recovery failed.";
              const terminated = await terminateMatch(row._id, "Invalidated", reason);
              if (terminated) await enqueueRematchSafely([row.academicTermId]);
            } catch (cleanupError) {
              console.error(
                "Unable to invalidate stuck confirmed marketplace match",
                row._id.toString(),
                cleanupError,
              );
            }
          }
        }
      }
    }
    return { executedMatchIds };
  }

  /** Delete suppression rows whose suppression window has elapsed. */
  async function cleanupExpiredSuppressions() {
    const now = deps.now();
    let deletedCount = 0;
    for (;;) {
      const batch = await SwapMatchSuppression.find({ suppressedUntil: { $lt: now } })
        .select("_id")
        .limit(SUPPRESSION_CLEANUP_BATCH_SIZE)
        .lean();
      if (batch.length === 0) break;
      const result = await SwapMatchSuppression.deleteMany({
        _id: { $in: batch.map((row) => row._id) },
        suppressedUntil: { $lt: now },
      });
      deletedCount += result.deletedCount ?? 0;
      if (batch.length < SUPPRESSION_CLEANUP_BATCH_SIZE) break;
    }
    return { deletedCount };
  }

  return {
    invalidateMatchesForRequestIds,
    invalidateMatchesForStudentUserIds,
    scanAndProposeMatches,
    scanForStudent,
    getMyMatches,
    getMatch,
    confirmMatch,
    declineMatch,
    getCoordinatorMatches,
    expireDueMatches,
    recoverFullyConfirmedMatches,
    cleanupExpiredSuppressions,
  };
}

export const marketplaceMatchService = createMarketplaceMatchService();
bindMarketplaceRematchScanner((academicTermId) =>
  marketplaceMatchService.scanAndProposeMatches(academicTermId),
);

const SUPPRESSION_CLEANUP_EVERY_TICKS = 10;

export function startMarketplaceMatchExpiryWorker(
  service: Pick<
    ReturnType<typeof createMarketplaceMatchService>,
    "recoverFullyConfirmedMatches" | "expireDueMatches" | "cleanupExpiredSuppressions"
  > = marketplaceMatchService,
) {
  let tick = 0;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      for (const [label, task] of [
        ["recover confirmed marketplace matches", () => service.recoverFullyConfirmedMatches()],
        ["process marketplace match expiry", () => service.expireDueMatches()],
      ] as const) {
        try {
          await task();
        } catch (error) {
          console.error(`Unable to ${label}`, error);
        }
      }
      if (tick % SUPPRESSION_CLEANUP_EVERY_TICKS === 0) {
        try {
          await service.cleanupExpiredSuppressions();
        } catch (error) {
          console.error("Unable to clean up marketplace suppressions", error);
        }
        try {
          await cleanupExpiredMarketplaceScanThrottles();
        } catch (error) {
          console.error("Unable to clean up marketplace scan throttles", error);
        }
      }
      tick += 1;
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), 60_000);
  timer.unref();
  return timer;
}
