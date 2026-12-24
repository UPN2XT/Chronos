import { ExtraHoursNavigation } from "./ExtraHoursNavigation";
import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import { useExtraHoursFinanceSummary } from "../../shared/api/finance";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  detailLabel,
  emptyIcon,
  fieldInput,
  glassButton,
  glassPanel,
  pageIntro,
  pageTitle,
  skeleton,
  softIcon,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
  textLink,
} from "../../shared/ui/styles";

const money = new Intl.NumberFormat("en-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0,
});
const formatMoney = (amount: number) => money.format(amount).replace(/\u00a0/g, " ");

/** Drill-down filters; the records page auto-submits them when `submitted` is provided. */
type SummaryRecordFilters = {
  settlementOption?: "pay-now" | "next-installment";
  status?: "outstanding" | "settled" | "cancelled";
  paymentMethod?: "wallet" | "gateway";
};

function recordsLinkState(filters: SummaryRecordFilters) {
  return {
    submitted: { filters },
    settlementOption: filters.settlementOption ?? "",
    status: filters.status ?? "",
    paymentMethod: filters.paymentMethod ?? "",
    awaitingReversal: "",
  };
}

const agingBucketLabels: Record<string, string> = {
  overdue: "Overdue",
  "within-30-days": "Due within 30 days",
  "days-31-60": "Due in 31–60 days",
  "beyond-60-days": "Due after 60 days",
};

function MoneyRow({
  label,
  sublabel,
  amount,
  emphasized = false,
  filters,
}: {
  label: string;
  sublabel?: string;
  amount: number;
  emphasized?: boolean;
  filters?: SummaryRecordFilters;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
      <div className="min-w-0">
        <p
          className={emphasized ? "text-sm font-semibold text-ink" : "text-sm font-medium text-ink"}
        >
          {label}
        </p>
        {sublabel ? <p className="mt-0.5 text-xs text-muted">{sublabel}</p> : null}
      </div>
      <div className="flex flex-col items-end gap-1">
        <p
          className={
            emphasized
              ? "text-base font-bold tabular-nums text-ink"
              : "font-semibold tabular-nums text-ink"
          }
        >
          {formatMoney(amount)}
        </p>
        {filters ? (
          <Link
            className={textLink}
            to="/extra-hours/financial-records"
            state={recordsLinkState(filters)}
          >
            View records
            <Icon name="arrow" />
          </Link>
        ) : null}
      </div>
    </li>
  );
}

function InfoRow({ label, sublabel, value }: { label: string; sublabel?: string; value: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-muted">{label}</p>
        {sublabel ? <p className="mt-0.5 text-xs text-muted/80">{sublabel}</p> : null}
      </div>
      <p className="text-sm tabular-nums text-muted">{value}</p>
    </li>
  );
}

export function ExtraHoursFinanceSummaryPage() {
  const account = useAccount();
  const [termId, setTermId] = useState<string | null>(null);
  const summaryQuery = useExtraHoursFinanceSummary(termId);

  if (
    account.data &&
    account.data.role !== "coordinator" &&
    account.data.role !== "administrator"
  ) {
    return <Navigate to="/" replace />;
  }

  const data = summaryQuery.data;
  const hasTerms = Boolean(data && data.terms.length > 0);

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <h1 className={pageTitle}>Extra-hours finance summary</h1>
        {hasTerms ? (
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="finance-summary-term">
              Academic term
            </label>
            <select
              id="finance-summary-term"
              className={`${fieldInput} w-full max-w-[18rem] sm:w-auto`}
              value={termId ?? data!.selectedTermId}
              onChange={(event) => setTermId(event.target.value)}
            >
              {data!.terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      <ExtraHoursNavigation />

      {summaryQuery.isPending && (
        <div className={`${glassPanel} p-4`}>
          <p className="sr-only" role="status">
            Loading the extra-hours finance summary…
          </p>
          <div className="space-y-4">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="flex items-center justify-between gap-6">
                <div className={`${skeleton} h-4 ${row === 0 ? "w-40" : "w-56 max-w-[60%]"}`} />
                <div className={`${skeleton} h-4 w-24`} />
              </div>
            ))}
          </div>
        </div>
      )}

      {summaryQuery.isError && (
        <div className={`${glassPanel} p-4`} role="alert">
          <p className="text-sm text-red-800">
            {summaryQuery.error instanceof Error
              ? summaryQuery.error.message
              : "Could not load the extra-hours finance summary."}
          </p>
          <button
            className={`${glassButton} mt-3`}
            type="button"
            onClick={() => void summaryQuery.refetch()}
          >
            Try again
          </button>
        </div>
      )}

      {hasTerms && !summaryQuery.isPending && !summaryQuery.isError && (
        <>
          <section className={glassPanel}>
            <ul className="divide-y divide-line/70" aria-label="Term money movement">
              <MoneyRow
                label="Total billed"
                sublabel="Settled extra-hours charges billed in this term"
                amount={data!.summary.billedTotal}
                emphasized
              />
              <MoneyRow
                label="Collected · Wallet"
                amount={data!.summary.collected.wallet}
                filters={{ paymentMethod: "wallet", status: "settled" }}
              />
              <MoneyRow
                label="Collected · Gateway"
                amount={data!.summary.collected.gateway}
                filters={{ paymentMethod: "gateway", status: "settled" }}
              />
              <MoneyRow
                label="Collected · Via installments"
                sublabel="Deferred charges settled from university installments"
                amount={data!.summary.collected.viaInstallment}
                filters={{ settlementOption: "next-installment", status: "settled" }}
              />
              <MoneyRow
                label="Outstanding deferred"
                sublabel={`${data!.summary.outstandingDeferred.students} student${
                  data!.summary.outstandingDeferred.students === 1 ? "" : "s"
                } still owe this to the university`}
                amount={data!.summary.outstandingDeferred.amount}
                emphasized
                filters={{ settlementOption: "next-installment", status: "outstanding" }}
              />
              <MoneyRow
                label="Refunded"
                {...(data!.summary.refunded.count > 0
                  ? {
                      sublabel: `${data!.summary.refunded.count} paid charge${
                        data!.summary.refunded.count === 1 ? "" : "s"
                      } reversed`,
                    }
                  : {})}
                amount={data!.summary.refunded.amount}
                filters={{ settlementOption: "pay-now", status: "cancelled" }}
              />
              <MoneyRow
                label="Cancelled deferred charges"
                {...(data!.summary.chargeCancelled.count > 0
                  ? {
                      sublabel: `${data!.summary.chargeCancelled.count} charge${
                        data!.summary.chargeCancelled.count === 1 ? "" : "s"
                      } removed from installments`,
                    }
                  : {})}
                amount={data!.summary.chargeCancelled.amount}
                filters={{ settlementOption: "next-installment", status: "cancelled" }}
              />
            </ul>
            {(data!.summary.failedGatewayAttempts.count > 0 ||
              data!.summary.awaitingSettlement.requests > 0) && (
              <ul className="divide-y divide-line/70 border-t border-line/70">
                {data!.summary.failedGatewayAttempts.count > 0 ? (
                  <InfoRow
                    label="Failed or cancelled gateway attempts"
                    value={`${data!.summary.failedGatewayAttempts.count} attempt${
                      data!.summary.failedGatewayAttempts.count === 1 ? "" : "s"
                    } · ${formatMoney(data!.summary.failedGatewayAttempts.attemptedAmount)} attempted`}
                  />
                ) : null}
                {data!.summary.awaitingSettlement.requests > 0 ? (
                  <InfoRow
                    label="Awaiting payment choice"
                    sublabel="Approved but not billed yet; excluded from the totals above"
                    value={`${data!.summary.awaitingSettlement.requests} request${
                      data!.summary.awaitingSettlement.requests === 1 ? "" : "s"
                    } · ${formatMoney(data!.summary.awaitingSettlement.amount)}`}
                  />
                ) : null}
              </ul>
            )}
          </section>

          {data!.summary.outstandingDeferred.amount > 0 && (
            <section className="mt-6" aria-labelledby="deferred-aging-heading">
              <div className={glassPanel}>
                <div className="border-b border-line px-4 py-3">
                  <h2 id="deferred-aging-heading" className="text-base font-semibold text-ink">
                    Deferred-charge aging
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    {data!.summary.outstandingDeferred.students} student
                    {data!.summary.outstandingDeferred.students === 1 ? "" : "s"} owe a combined{" "}
                    <span className="font-semibold text-ink">
                      {formatMoney(data!.summary.outstandingDeferred.amount)}
                    </span>{" "}
                    from{" "}
                    {data!.terms.find((term) => term.id === data!.selectedTermId)?.name ??
                      "this term"}{" "}
                    deferrals, aged by their installment due date.
                  </p>
                </div>
                <div className={tableWrap}>
                  <table className={table}>
                    <thead className={tableHead}>
                      <tr>
                        <th scope="col">Due window</th>
                        <th scope="col" className="text-right">
                          Students
                        </th>
                        <th scope="col" className="text-right">
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody className={tableBody}>
                      {data!.summary.aging.map((bucket) => (
                        <tr
                          key={bucket.bucket}
                          className={tableRow}
                          aria-label={agingBucketLabels[bucket.bucket] ?? bucket.bucket}
                        >
                          <td className={`${tableCell} font-medium text-ink`}>
                            {agingBucketLabels[bucket.bucket] ?? bucket.bucket}
                          </td>
                          <td className={`${tableCell} ${tableNumeric}`}>{bucket.students}</td>
                          <td className={`${tableCell} ${tableNumeric}`}>
                            {formatMoney(bucket.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {data!.summary.repeatDeferrers.length > 0 && (
            <section className="mt-6" aria-labelledby="repeat-deferrers-heading">
              <div className={glassPanel}>
                <div className="border-b border-line px-4 py-3">
                  <h2 id="repeat-deferrers-heading" className="text-base font-semibold text-ink">
                    Repeated deferrers
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    Students who still owe two or more deferred charges from this term.
                  </p>
                </div>
                <ul className="divide-y divide-line/70">
                  {data!.summary.repeatDeferrers.map((student) => (
                    <li
                      key={student.studentId}
                      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink">{student.fullName}</p>
                        <p className="mt-0.5 text-xs text-muted">{student.studentId}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className={badge.warning}>{student.outstandingCharges} charges</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {formatMoney(student.outstandingAmount)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </>
      )}

      {!summaryQuery.isPending && !summaryQuery.isError && data && data.terms.length === 0 && (
        <div className={glassPanel}>
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-8 text-center">
            <span className={`${softIcon} ${emptyIcon}`} aria-hidden="true">
              <Icon name="calendar" />
            </span>
            <p className="text-base font-semibold text-ink">No academic terms yet.</p>
            <p className="text-sm leading-relaxed text-muted">
              Per-term summaries appear once academic terms exist in the system.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
