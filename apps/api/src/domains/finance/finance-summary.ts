import type { Types } from "mongoose";
import { AcademicTerm } from "../terms/model.js";
import { DeferredCharge, ExtraHoursRequest, UniversityInstallment } from "./model.js";
import { mapExtraHoursFinancialRecords, type SettledExtraHoursRequest } from "./service.js";
import type { ExtraHoursFinanceSummaryResponse } from "./contract.js";

type Season = "winter" | "spring" | "summer";
const seasonRank: Record<Season, number> = { winter: 0, spring: 1, summer: 2 };

type TermReference = { id: string; name: string; academicYear: string; season: Season };
type AgedCharge = { chargeId: string; studentKey: string; amount: number };
type AgingBucketId = "overdue" | "within-30-days" | "days-31-60" | "beyond-60-days";

const agingBucketOrder: AgingBucketId[] = [
  "overdue",
  "within-30-days",
  "days-31-60",
  "beyond-60-days",
];

/**
 * Whole Cairo calendar days since the epoch for one instant, so due-date aging compares
 * Africa/Cairo dates (not UTC) as AGENTS.md requires for university deadlines.
 */
const cairoDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function cairoCalendarDaysSinceEpoch(instant: Date): number {
  const parts: Record<string, string> = {};
  for (const part of cairoDayFormatter.formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return Math.floor(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86_400_000,
  );
}

function agingBucketFor(dueAt: Date | null, now: Date): AgingBucketId {
  // shortcut: a charge whose installment due date is missing ages as overdue (most
  // conservative for the receivable), until the data model can express "no due date".
  if (!dueAt) return "overdue";
  const daysUntilDue = cairoCalendarDaysSinceEpoch(dueAt) - cairoCalendarDaysSinceEpoch(now);
  if (daysUntilDue < 0) return "overdue";
  if (daysUntilDue <= 30) return "within-30-days";
  if (daysUntilDue <= 60) return "days-31-60";
  return "beyond-60-days";
}

/** Chronological order: academic year, then season within the year (winter → spring → summer). */
function chronologicalTerms(
  terms: Array<{
    _id: Types.ObjectId;
    name: string;
    academicYear: string;
    season: string;
    startsAt: Date;
    endsAt: Date;
  }>,
): TermReference[] {
  return [...terms]
    .sort((a, b) => {
      const byYear = a.academicYear.localeCompare(b.academicYear);
      if (byYear !== 0) return byYear;
      return (
        (seasonRank[a.season as Season] ?? Number.MAX_SAFE_INTEGER) -
        (seasonRank[b.season as Season] ?? Number.MAX_SAFE_INTEGER)
      );
    })
    .map((term) => ({
      id: term._id.toString(),
      name: term.name,
      academicYear: term.academicYear,
      season: term.season as Season,
    }));
}

/** Active term (its date range contains now), else the most recent one. Empty list → "". */
function selectTermId(
  terms: Array<{ _id: Types.ObjectId; startsAt: Date; endsAt: Date }>,
  requested?: string,
): string {
  if (requested) return requested;
  const now = Date.now();
  const active = terms.find(
    (term) => term.startsAt.getTime() <= now && now <= term.endsAt.getTime(),
  );
  if (active) return active._id.toString();
  const ordered = [...terms].sort(
    (a, b) =>
      b.startsAt.getTime() - a.startsAt.getTime() || String(a._id).localeCompare(String(b._id)),
  );
  return ordered[0]?._id.toString() ?? "";
}

/**
 * Aggregated extra-hours money movement for one academic term (Coordinator/Administrator).
 * Every figure is cohort-scoped to the term in which the charge was billed, so a past term's
 * page keeps reconciling after its deferrals settle later. `billedTotal` equals the disjoint
 * sum of collected/outstanding/refunded/charge-cancelled buckets by construction: records come
 * from the same mapper as the financial-record list the drill-downs open.
 */
export async function getExtraHoursFinanceSummary(
  requestedTermId?: string,
): Promise<ExtraHoursFinanceSummaryResponse> {
  const terms = await AcademicTerm.find().lean();
  const termReferences = chronologicalTerms(terms);
  const selectedTermId = selectTermId(
    terms as Array<{ _id: Types.ObjectId; startsAt: Date; endsAt: Date }>,
    requestedTermId,
  );

  if (selectedTermId === "") {
    return {
      terms: termReferences,
      selectedTermId: "",
      summary: emptySummary(""),
    };
  }

  const [settledRequests, termRequests] = await Promise.all([
    ExtraHoursRequest.find({
      academicTermId: selectedTermId,
      status: { $in: ["paid", "deferred", "cancelled"] },
    }).lean(),
    ExtraHoursRequest.find({ academicTermId: selectedTermId })
      .select("status totalCost gatewayPaymentHistory")
      .lean(),
  ]);

  const records = await mapExtraHoursFinancialRecords(
    settledRequests as unknown as SettledExtraHoursRequest[],
  );

  let billedTotal = 0;
  let collectedWallet = 0;
  let collectedGateway = 0;
  let collectedViaInstallment = 0;
  let refundedCount = 0;
  let refundedAmount = 0;
  let chargeCancelledCount = 0;
  let chargeCancelledAmount = 0;
  const outstandingByStudent = new Map<
    string,
    { fullName: string; studentId: string; charges: number; amount: number }
  >();

  const outstandingCharges: AgedCharge[] = [];
  for (const record of records) {
    billedTotal += record.amount;
    if (record.status === "paid") {
      if (record.paymentMethod === "gateway") collectedGateway += record.amount;
      else collectedWallet += record.amount;
    } else if (record.status === "deferred") {
      if (record.settlementStatus === "settled") {
        collectedViaInstallment += record.amount;
      } else if (record.settlementStatus === "outstanding" && record.deferredChargeReference) {
        if (!outstandingByStudent.has(record.student.id)) {
          outstandingByStudent.set(record.student.id, {
            fullName: record.student.fullName,
            studentId: record.student.studentId,
            charges: 0,
            amount: 0,
          });
        }
        const entry = outstandingByStudent.get(record.student.id)!;
        entry.charges += 1;
        entry.amount += record.amount;
        outstandingCharges.push({
          chargeId: record.deferredChargeReference,
          studentKey: record.student.id,
          amount: record.amount,
        });
      }
    } else if (record.status === "cancelled") {
      if (record.settlementOption === "pay-now") {
        refundedCount += 1;
        refundedAmount += record.amount;
      } else {
        chargeCancelledCount += 1;
        chargeCancelledAmount += record.amount;
      }
    }
  }

  // Aging: outstanding deferred charges age by their linked installment's due date.
  const aging = new Map<AgingBucketId, { students: Set<string>; amount: number }>(
    agingBucketOrder.map((bucket) => [bucket, { students: new Set<string>(), amount: 0 }]),
  );
  if (outstandingCharges.length > 0) {
    const chargeIds = [...new Set(outstandingCharges.map((charge) => charge.chargeId))];
    const charges = await DeferredCharge.find({ _id: { $in: chargeIds } })
      .select("installmentId")
      .lean();
    const installmentIds = [...new Set(charges.map((charge) => String(charge.installmentId)))];
    const installments =
      installmentIds.length > 0
        ? await UniversityInstallment.find({ _id: { $in: installmentIds } })
            .select("dueAt")
            .lean()
        : [];
    const dueByCharge = new Map<string, Date | null>(
      charges.map((charge) => [
        String(charge._id),
        installments.find((installment) => String(installment._id) === String(charge.installmentId))
          ?.dueAt ?? null,
      ]),
    );
    const now = new Date();
    for (const charge of outstandingCharges) {
      const bucket = aging.get(agingBucketFor(dueByCharge.get(charge.chargeId) ?? null, now))!;
      bucket.students.add(charge.studentKey);
      bucket.amount += charge.amount;
    }
  }

  let failedAttemptCount = 0;
  let failedAttemptAmount = 0;
  let awaitingSettlementRequests = 0;
  let awaitingSettlementAmount = 0;
  for (const request of termRequests) {
    const attempts = request.gatewayPaymentHistory ?? [];
    if (attempts.length > 0) {
      failedAttemptCount += attempts.length;
      // Each recorded attempt was a payment attempt for the request's full amount.
      failedAttemptAmount += attempts.length * request.totalCost;
    }
    if (request.status === "awaiting-payment-choice") {
      awaitingSettlementRequests += 1;
      awaitingSettlementAmount += request.totalCost;
    }
  }

  const repeatDeferrers = [...outstandingByStudent.values()]
    .filter((entry) => entry.charges >= 2)
    .map((entry) => ({
      studentId: entry.studentId,
      fullName: entry.fullName,
      outstandingCharges: entry.charges,
      outstandingAmount: entry.amount,
    }))
    .sort(
      (a, b) => b.outstandingAmount - a.outstandingAmount || a.fullName.localeCompare(b.fullName),
    );

  return {
    terms: termReferences,
    selectedTermId,
    summary: {
      termId: selectedTermId,
      billedTotal,
      collected: {
        wallet: collectedWallet,
        gateway: collectedGateway,
        viaInstallment: collectedViaInstallment,
      },
      outstandingDeferred: {
        students: outstandingByStudent.size,
        amount: [...outstandingByStudent.values()].reduce(
          (total, entry) => total + entry.amount,
          0,
        ),
      },
      refunded: { count: refundedCount, amount: refundedAmount },
      chargeCancelled: { count: chargeCancelledCount, amount: chargeCancelledAmount },
      failedGatewayAttempts: {
        count: failedAttemptCount,
        attemptedAmount: failedAttemptAmount,
      },
      awaitingSettlement: {
        requests: awaitingSettlementRequests,
        amount: awaitingSettlementAmount,
      },
      aging: agingBucketOrder.map((bucket) => ({
        bucket,
        students: aging.get(bucket)!.students.size,
        amount: aging.get(bucket)!.amount,
      })),
      repeatDeferrers,
    },
  };
}

function emptySummary(termId: string): ExtraHoursFinanceSummaryResponse["summary"] {
  return {
    termId,
    billedTotal: 0,
    collected: { wallet: 0, gateway: 0, viaInstallment: 0 },
    outstandingDeferred: { students: 0, amount: 0 },
    refunded: { count: 0, amount: 0 },
    chargeCancelled: { count: 0, amount: 0 },
    failedGatewayAttempts: { count: 0, attemptedAmount: 0 },
    awaitingSettlement: { requests: 0, amount: 0 },
    aging: agingBucketOrder.map((bucket) => ({ bucket, students: 0, amount: 0 })),
    repeatDeferrers: [],
  };
}
