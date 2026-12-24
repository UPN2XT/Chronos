import { useState } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { useAccount } from "../accounts/session";
import {
  useExtraHoursFinancialRecordSearch,
  type ExtraHoursFinancialRecordFilters,
  type ExtraHoursFinancialRecordSearch,
  type ExtraHoursFinancialRecordSearchCriterion,
} from "../../shared/api/finance";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import { ExtraHoursNavigation } from "./ExtraHoursNavigation";
import { formatInstant, humanize } from "../../shared/ui/labels";
import {
  badge,
  cellSecondary,
  detailLabel,
  fieldInput,
  emptyIcon,
  glassButton,
  glassPanel,
  iconLean,
  iconLift,
  inputIcon,
  interactivePanel,
  pageIntro,
  pageSubtitle,
  pageTitle,
  primaryButton,
  skeleton,
  softIcon,
  spinner,
} from "../../shared/ui/styles";
import { downloadFinancialRecordsCsv } from "./extraHoursFinancialRecordsExport";

type FinancialRecordsLocationState = {
  submitted?: ExtraHoursFinancialRecordSearch | null;
  criterion?: ExtraHoursFinancialRecordSearchCriterion;
  value?: string;
  dateFrom?: string;
  dateTo?: string;
  settlementOption?: "" | NonNullable<ExtraHoursFinancialRecordFilters["settlementOption"]>;
  status?: "" | NonNullable<ExtraHoursFinancialRecordFilters["status"]>;
  paymentMethod?: "" | "wallet" | "gateway";
  awaitingReversal?: "" | NonNullable<ExtraHoursFinancialRecordFilters["awaitingReversal"]>;
};

const money = new Intl.NumberFormat("en-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0,
});

const studentIdPattern = /^\d{2}-\d{4,5}$/;
const objectIdPattern = /^[a-f\d]{24}$/i;
const gatewayReferencePattern = /^(?:sandbox_[a-f\d]{24}|pi_[a-z\d]+|cs_test_[a-z\d]+)$/i;
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

const criterionOptions: Array<{
  value: ExtraHoursFinancialRecordSearchCriterion;
  label: string;
  help: string;
}> = [
  { value: "studentId", label: "Student ID", help: "Student ID in XX-XXXX format." },
  { value: "requestId", label: "Request ID", help: "Extra-hours request identifier." },
  {
    value: "transactionReference",
    label: "Transaction reference",
    help: "Wallet transaction ID or Stripe PaymentIntent reference for a paid request.",
  },
  {
    value: "deferredChargeReference",
    label: "Deferred-charge reference",
    help: "Deferred-charge identifier for a next-installment request.",
  },
];

function compactFilters(filters: {
  dateFrom: string;
  dateTo: string;
  settlementOption: "" | NonNullable<ExtraHoursFinancialRecordFilters["settlementOption"]>;
  status: "" | NonNullable<ExtraHoursFinancialRecordFilters["status"]>;
  paymentMethod: "" | "wallet" | "gateway";
  awaitingReversal: "" | NonNullable<ExtraHoursFinancialRecordFilters["awaitingReversal"]>;
}): ExtraHoursFinancialRecordFilters {
  return {
    ...(filters.dateFrom ? { dateFrom: filters.dateFrom } : {}),
    ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
    ...(filters.settlementOption ? { settlementOption: filters.settlementOption } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod } : {}),
    ...(filters.awaitingReversal ? { awaitingReversal: filters.awaitingReversal } : {}),
  };
}

const settlementOptionLabels: Record<
  NonNullable<ExtraHoursFinancialRecordFilters["settlementOption"]>,
  string
> = {
  "pay-now": "Pay now",
  "next-installment": "Next installment",
};

const paymentMethodLabels: Record<
  NonNullable<ExtraHoursFinancialRecordFilters["paymentMethod"]>,
  string
> = {
  wallet: "Wallet payment",
  gateway: "Gateway payment",
};

const settlementStatusBadge = {
  outstanding: badge.warning,
  settled: badge.success,
  cancelled: badge.danger,
} as const;

/** Plain-language summary of the submitted search, so the result count has context. */
function describeSearch(search: ExtraHoursFinancialRecordSearch) {
  const parts: string[] = [];
  if (search.criterion && search.value) {
    const label = criterionOptions.find((option) => option.value === search.criterion)?.label;
    parts.push(`${label ?? "Reference"} ${search.value}`);
  }
  const filters = search.filters ?? {};
  if (filters.dateFrom && filters.dateTo) parts.push(`${filters.dateFrom} to ${filters.dateTo}`);
  else if (filters.dateFrom) parts.push(`from ${filters.dateFrom}`);
  else if (filters.dateTo) parts.push(`until ${filters.dateTo}`);
  if (filters.settlementOption) parts.push(settlementOptionLabels[filters.settlementOption]);
  if (filters.paymentMethod) parts.push(paymentMethodLabels[filters.paymentMethod]);
  if (filters.status) parts.push(humanize(filters.status));
  if (filters.awaitingReversal) parts.push("Awaiting reversal");
  return parts;
}

function validateValue(criterion: ExtraHoursFinancialRecordSearchCriterion, value: string) {
  if (!value) return null;
  if (criterion === "studentId" && !studentIdPattern.test(value)) {
    return "Enter a student ID in the XX-XXXX format.";
  }
  if (
    criterion !== "studentId" &&
    !objectIdPattern.test(value) &&
    !(criterion === "transactionReference" && gatewayReferencePattern.test(value))
  ) {
    return "Enter a valid reference identifier.";
  }
  return null;
}

function validateDates(dateFrom: string, dateTo: string) {
  if (dateFrom && !isoDatePattern.test(dateFrom)) return "Enter the from date as YYYY-MM-DD.";
  if (dateTo && !isoDatePattern.test(dateTo)) return "Enter the to date as YYYY-MM-DD.";
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return "The from date must be on or before the to date.";
  }
  return null;
}

export function ExtraHoursFinancialRecordsPage() {
  const account = useAccount();
  const location = useLocation();
  const restored = (location.state ?? null) as FinancialRecordsLocationState | null;
  const [criterion, setCriterion] = useState<ExtraHoursFinancialRecordSearchCriterion>(
    restored?.criterion ?? "studentId",
  );
  const [value, setValue] = useState(restored?.value ?? "");
  const [dateFrom, setDateFrom] = useState(restored?.dateFrom ?? "");
  const [dateTo, setDateTo] = useState(restored?.dateTo ?? "");
  const [settlementOption, setSettlementOption] = useState<
    "" | NonNullable<ExtraHoursFinancialRecordFilters["settlementOption"]>
  >(restored?.settlementOption ?? "");
  const [status, setStatus] = useState<
    "" | NonNullable<ExtraHoursFinancialRecordFilters["status"]>
  >(restored?.status ?? "");
  const [paymentMethod, setPaymentMethod] = useState<"" | "wallet" | "gateway">(
    restored?.paymentMethod ?? "",
  );
  const [awaitingReversal, setAwaitingReversal] = useState<
    "" | NonNullable<ExtraHoursFinancialRecordFilters["awaitingReversal"]>
  >(restored?.awaitingReversal ?? "");
  const [submitted, setSubmitted] = useState<ExtraHoursFinancialRecordSearch | null>(
    restored?.submitted ?? {},
  );
  const [inputError, setInputError] = useState<string | null>(null);
  const search = useExtraHoursFinancialRecordSearch(submitted);
  const criterionMeta = criterionOptions.find((option) => option.value === criterion)!;
  const searchSummary = submitted ? describeSearch(submitted) : [];
  const canExport = Boolean(
    submitted && search.isSuccess && search.data && search.data.length > 0 && !search.isFetching,
  );

  const { page, pagination } = usePagedList(search.data ?? [], 25, JSON.stringify(submitted));

  function detailLinkState(): FinancialRecordsLocationState {
    return {
      submitted,
      criterion,
      value,
      dateFrom,
      dateTo,
      settlementOption,
      status,
      paymentMethod,
      awaitingReversal,
    };
  }

  function clearSubmitted() {
    setSubmitted(null);
  }

  function exportSubmittedRecords() {
    if (!canExport || !search.data) return;
    downloadFinancialRecordsCsv(search.data);
  }

  if (
    account.data &&
    account.data.role !== "coordinator" &&
    account.data.role !== "administrator"
  ) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Extra-hours financial records</h1>
          <p className={pageSubtitle}>
            Every payment and deferred charge for approved extra hours. Open one to refund or cancel
            it.
          </p>
        </div>
      </div>
      <ExtraHoursNavigation />

      <form
        className={`${glassPanel} grid gap-4 p-4`}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = value.trim();
          const filters = compactFilters({
            dateFrom,
            dateTo,
            settlementOption,
            status,
            paymentMethod,
            awaitingReversal,
          });
          const hasFilters = Object.keys(filters).length > 0;
          const valueError = validateValue(criterion, trimmed);
          const dateError = validateDates(dateFrom, dateTo);
          if (valueError || dateError) {
            setInputError(valueError ?? dateError);
            setSubmitted(null);
            return;
          }
          setInputError(null);
          setSubmitted({
            ...(trimmed ? { criterion, value: trimmed } : {}),
            ...(hasFilters ? { filters } : {}),
          });
        }}
      >
        <FilterBar
          embedded
          label="Filter extra-hours financial records"
          search={
            <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto_auto] sm:items-start">
              <div className="min-w-0">
                <label className="sr-only" htmlFor="financial-record-criterion">
                  Search by
                </label>
                <select
                  id="financial-record-criterion"
                  className={fieldInput}
                  value={criterion}
                  onChange={(event) => {
                    setCriterion(event.target.value as ExtraHoursFinancialRecordSearchCriterion);
                    setInputError(null);
                    clearSubmitted();
                  }}
                >
                  {criterionOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="sr-only" htmlFor="financial-record-value">
                  {criterionMeta.label}
                </label>
                <div className="group relative flex items-center">
                  <Icon name="search" className={`${inputIcon} size-4`} />
                  <input
                    id="financial-record-value"
                    className={`${fieldInput} pl-9`}
                    value={value}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={inputError ? true : undefined}
                    aria-describedby={
                      inputError ? "financial-record-value-error" : "financial-record-value-help"
                    }
                    onChange={(event) => {
                      setValue(event.target.value);
                      clearSubmitted();
                    }}
                  />
                </div>
                <p id="financial-record-value-help" className="mt-1.5 text-xs text-muted">
                  {criterionMeta.help} Optional when filters are set.
                </p>
              </div>
              <button className={primaryButton} type="submit" disabled={search.isFetching}>
                {search.isFetching ? <span aria-hidden="true" className={spinner} /> : null}
                Search
              </button>
              <button
                className={glassButton}
                type="button"
                onClick={() => {
                  setValue("");
                  setDateFrom("");
                  setDateTo("");
                  setSettlementOption("");
                  setStatus("");
                  setPaymentMethod("");
                  setAwaitingReversal("");
                  setSubmitted({});
                  setInputError(null);
                  setCriterion("studentId");
                }}
              >
                Clear
              </button>
            </div>
          }
          activeCount={
            [dateFrom, dateTo, settlementOption, status, paymentMethod, awaitingReversal].filter(
              Boolean,
            ).length
          }
          onClear={() => {
            setDateFrom("");
            setDateTo("");
            setSettlementOption("");
            setStatus("");
            setPaymentMethod("");
            setAwaitingReversal("");
            clearSubmitted();
          }}
          hint="Dates use the record's Africa/Cairo calendar day. Select Search to apply."
        >
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-date-from">
              From date
            </label>
            <input
              id="financial-record-date-from"
              type="date"
              className={fieldInput}
              value={dateFrom}
              onChange={(event) => {
                setDateFrom(event.target.value);
                clearSubmitted();
              }}
            />
          </div>
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-date-to">
              To date
            </label>
            <input
              id="financial-record-date-to"
              type="date"
              className={fieldInput}
              value={dateTo}
              onChange={(event) => {
                setDateTo(event.target.value);
                clearSubmitted();
              }}
            />
          </div>
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-settlement-option">
              Settlement option
            </label>
            <select
              id="financial-record-settlement-option"
              className={fieldInput}
              value={settlementOption}
              onChange={(event) => {
                setSettlementOption(
                  event.target.value as
                    | ""
                    | NonNullable<ExtraHoursFinancialRecordFilters["settlementOption"]>,
                );
                clearSubmitted();
              }}
            >
              <option value="">All settlement options</option>
              <option value="pay-now">Pay now with wallet</option>
              <option value="next-installment">Add to next installment</option>
            </select>
          </div>
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-status">
              Status
            </label>
            <select
              id="financial-record-status"
              className={fieldInput}
              value={status}
              onChange={(event) => {
                setStatus(
                  event.target.value as
                    | ""
                    | NonNullable<ExtraHoursFinancialRecordFilters["status"]>,
                );
                clearSubmitted();
              }}
            >
              <option value="">All statuses</option>
              <option value="outstanding">Outstanding</option>
              <option value="settled">Settled</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-payment-method">
              Payment method
            </label>
            <select
              id="financial-record-payment-method"
              className={fieldInput}
              value={paymentMethod}
              onChange={(event) => {
                setPaymentMethod(event.target.value as "" | "wallet" | "gateway");
                clearSubmitted();
              }}
            >
              <option value="">All payment methods</option>
              <option value="wallet">Wallet</option>
              <option value="gateway">Gateway</option>
            </select>
          </div>
          <div className="min-w-0">
            <label className={detailLabel} htmlFor="financial-record-awaiting-reversal">
              Cancellation requests
            </label>
            <select
              id="financial-record-awaiting-reversal"
              className={fieldInput}
              value={awaitingReversal}
              onChange={(event) => {
                setAwaitingReversal(event.target.value as "" | "true");
                clearSubmitted();
              }}
            >
              <option value="">All records</option>
              <option value="true">Awaiting reversal</option>
            </select>
          </div>
        </FilterBar>

        {inputError && (
          <p
            id="financial-record-value-error"
            className="text-sm text-red-800 motion-safe:animate-rise"
            role="alert"
          >
            {inputError}
          </p>
        )}
      </form>

      <section className="mt-6" aria-labelledby="financial-record-results">
        <h2 id="financial-record-results" className="sr-only">
          Financial records
        </h2>
        {!submitted && (
          <div className="flex items-start gap-3 rounded-xl border border-dashed border-line p-4 motion-safe:animate-rise">
            <Icon name="search" className="mt-0.5 size-4 shrink-0 text-muted" />
            <p className="text-sm text-muted">
              Results are cleared. Select Search to view records matching your current criteria, or
              select Clear to restore the full list.
            </p>
          </div>
        )}
        {submitted && search.isPending && (
          <div className="space-y-3">
            <p className="text-sm text-muted" role="status">
              Searching extra-hours financial records…
            </p>
            <div className="space-y-3" aria-hidden="true">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="grid gap-3 rounded-xl border border-line bg-white p-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_8rem] lg:items-center"
                >
                  <div className="space-y-2">
                    <div className={`${skeleton} h-4 w-40 max-w-full`} />
                    <div className={`${skeleton} h-3 w-52 max-w-full`} />
                  </div>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div className={`${skeleton} h-8`} />
                    <div className={`${skeleton} h-8`} />
                    <div className={`${skeleton} h-8`} />
                    <div className={`${skeleton} h-8`} />
                  </div>
                  <div className={`${skeleton} h-11 w-full`} />
                </div>
              ))}
            </div>
          </div>
        )}
        {submitted && search.isError && (
          <div className={`${glassPanel} p-4`} role="alert">
            <p className="text-sm text-red-800">
              {search.error instanceof Error
                ? search.error.message
                : "Could not search extra-hours financial records."}
            </p>
            <button
              className={`${glassButton} mt-3`}
              type="button"
              onClick={() => void search.refetch()}
            >
              Try again
            </button>
          </div>
        )}
        {submitted && search.isSuccess && search.data.length === 0 && (
          <div className={`${glassPanel} px-4 py-8`}>
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 text-center">
              <span className={`${softIcon} ${emptyIcon}`} aria-hidden="true">
                <Icon name="wallet" />
              </span>
              <p className="text-base font-semibold text-ink">
                No extra-hours financial records found.
              </p>
              <p className="text-sm leading-relaxed text-muted">
                {searchSummary.length > 0
                  ? "No payment or deferred charge matches this search. Change the criteria, or select Clear to show every record."
                  : "A record is created when a student pays an approved extra-hours request or adds it to the next installment."}
              </p>
            </div>
          </div>
        )}
        {submitted && search.isSuccess && search.data.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 text-sm text-muted" aria-live="polite">
                <span className="font-semibold text-ink tabular-nums">
                  {search.data.length} record{search.data.length === 1 ? "" : "s"}
                </span>
                {searchSummary.length > 0
                  ? ` matching ${searchSummary.join(" · ")}`
                  : ", newest first"}
              </p>
              <button
                className={glassButton}
                type="button"
                disabled={!canExport}
                onClick={exportSubmittedRecords}
              >
                <Icon name="download" className={iconLift} />
                Export records
              </button>
            </div>
            <ul className="space-y-3" aria-label="Extra-hours financial records">
              {page.map((record) => (
                <li
                  key={record.requestId}
                  className={`${interactivePanel} grid gap-x-6 gap-y-4 p-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] lg:items-center`}
                >
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold text-ink">
                      <Link
                        className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        to={`/extra-hours/financial-records/${record.requestId}`}
                        state={detailLinkState()}
                        aria-label={`${record.student.fullName}, request ${record.requestId}`}
                      >
                        {record.student.fullName} · {record.student.studentId}
                      </Link>
                    </h3>
                    <p className={`${cellSecondary} break-all`}>Request {record.requestId}</p>
                  </div>
                  <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 text-sm min-[420px]:grid-cols-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Settlement option</dt>
                      <dd className="mt-0.5 text-ink">
                        {humanize(record.settlementOption)}
                        {record.paymentMethod ? (
                          <span className={cellSecondary}>
                            {humanize(record.paymentMethod)} payment
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Settlement status</dt>
                      <dd className="mt-1">
                        {record.settlementStatus ? (
                          <span className={settlementStatusBadge[record.settlementStatus]}>
                            {humanize(record.settlementStatus)}
                          </span>
                        ) : (
                          <span className="text-ink">—</span>
                        )}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">
                        {record.deferredChargeReference && !record.transactionReference
                          ? "Deferred-charge reference"
                          : "Transaction reference"}
                      </dt>
                      <dd className="mt-0.5 break-all text-ink tabular-nums">
                        {record.transactionReference ?? record.deferredChargeReference ?? "—"}
                        {record.transactionReference && record.deferredChargeReference ? (
                          <span className={`${cellSecondary} break-all`}>
                            Deferred charge {record.deferredChargeReference}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Recorded</dt>
                      <dd className="mt-0.5 text-ink">{formatInstant(record.recordedAt)}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3 lg:flex-col lg:items-end lg:gap-2 lg:border-t-0 lg:pt-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={badge.neutral}>{humanize(record.status)}</span>
                      {record.reversalRequestedAt && record.status !== "cancelled" ? (
                        <span className={badge.warning}>
                          <Icon name="clock" className="size-3.5" />
                          Cancellation requested
                        </span>
                      ) : null}
                      <p className="font-semibold tabular-nums text-ink">
                        {money.format(record.amount)}
                      </p>
                    </div>
                    <Link
                      className={glassButton}
                      to={`/extra-hours/financial-records/${record.requestId}`}
                      state={detailLinkState()}
                    >
                      View details
                      <Icon name="arrow" className={iconLean} />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination label="Financial record pages" {...pagination} />
          </div>
        )}
      </section>
    </div>
  );
}
