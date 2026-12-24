import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import {
  useDecideExtraHoursRequest,
  useExtraHoursRequestingAdvisors,
  useExtraHoursSearch,
  type ExtraHoursSearchFilters,
} from "../../shared/api/finance";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import { ExtraHoursNavigation } from "./ExtraHoursNavigation";
import { formatInstant, humanize } from "../../shared/ui/labels";
import { ExtraHoursRequestHistory, ExtraHoursStatus } from "./ExtraHoursRequestHistory";
import {
  cellSecondary,
  detailLabel,
  fieldInput,
  glassButton,
  glassPanel,
  iconLift,
  iconTurn,
  inputIcon,
  pageIntro,
  pageSubtitle,
  pageTitle,
  primaryButton,
  spinner,
} from "../../shared/ui/styles";

const money = new Intl.NumberFormat("en-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0,
});
const studentIdPattern = /^\d{2}-\d{4,5}$/;

export function ExtraHoursSearchPage() {
  const account = useAccount();
  const [studentId, setStudentId] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [advisorId, setAdvisorId] = useState("");
  const [decision, setDecision] = useState<"" | NonNullable<ExtraHoursSearchFilters["decision"]>>(
    "",
  );
  const [settlementOption, setSettlementOption] = useState<
    "" | NonNullable<ExtraHoursSearchFilters["settlementOption"]>
  >("");
  const [settlementStatus, setSettlementStatus] = useState<
    "" | NonNullable<ExtraHoursSearchFilters["settlementStatus"]>
  >("");
  const filters = useMemo<ExtraHoursSearchFilters>(
    () => ({
      ...(advisorId ? { advisorId } : {}),
      ...(decision ? { decision } : {}),
      ...(settlementOption ? { settlementOption } : {}),
      ...(settlementStatus ? { settlementStatus } : {}),
    }),
    [advisorId, decision, settlementOption, settlementStatus],
  );
  const filtersActive = Object.keys(filters).length > 0;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteErrors, setNoteErrors] = useState<Record<string, string>>({});
  const advisors = useExtraHoursRequestingAdvisors(submitted);
  const search = useExtraHoursSearch(submitted, filters);
  const { page, pagination } = usePagedList(
    search.data ?? [],
    15,
    JSON.stringify([submitted, filters]),
  );
  const decisionMutation = useDecideExtraHoursRequest(submitted);
  function saveDecision(requestId: string, action: "approved" | "rejected") {
    const note = (notes[requestId] ?? "").trim();
    if (!note || note.length > 500) {
      setNoteErrors((current) => ({
        ...current,
        [requestId]: note
          ? "Enter a response note of at most 500 characters."
          : "Enter a response note.",
      }));
      return;
    }
    setNoteErrors((current) => ({ ...current, [requestId]: "" }));
    decisionMutation.mutate({ id: requestId, decision: action, responseNote: note });
  }

  useEffect(() => {
    if (!advisorId || !advisors.data) return;
    if (!advisors.data.some((advisor) => advisor.id === advisorId)) setAdvisorId("");
  }, [advisorId, advisors.data]);

  if (account.data && account.data.role !== "coordinator") return <Navigate to="/" replace />;

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Extra-hours requests</h1>
          <p className={pageSubtitle}>
            Advisors ask for credit hours above a student&apos;s limit. Open a request to check
            eligibility and cost, then approve or reject it.
          </p>
        </div>
      </div>
      <ExtraHoursNavigation />
      <FilterBar
        label="Filter extra-hours requests"
        search={
          <form
            className="flex flex-wrap items-start gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const value = studentId.trim();
              if (!value) {
                setInputError(null);
                setSubmitted(null);
                return;
              }
              if (!studentIdPattern.test(value)) {
                setInputError("Enter a student ID in the XX-XXXX format.");
                return;
              }
              setInputError(null);
              setSubmitted(value);
            }}
          >
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label className="sr-only" htmlFor="extra-hours-student-id">
                Student ID
              </label>
              <div className="group relative flex items-center">
                <Icon name="search" className={`${inputIcon} size-4`} />
                <input
                  id="extra-hours-student-id"
                  className={`${fieldInput} pl-9`}
                  value={studentId}
                  inputMode="text"
                  placeholder="Student ID, e.g. 64-12345"
                  autoComplete="off"
                  aria-invalid={inputError ? true : undefined}
                  aria-describedby={inputError ? "extra-hours-student-id-error" : undefined}
                  onChange={(event) => setStudentId(event.target.value)}
                />
              </div>
            </div>
            <button className={primaryButton} type="submit" disabled={search.isFetching}>
              {search.isFetching ? (
                <>
                  <span aria-hidden="true" className={spinner} />
                  Searching…
                </>
              ) : (
                "Search"
              )}
            </button>
            <button
              className={glassButton}
              type="button"
              onClick={() => {
                setStudentId("");
                setSubmitted(null);
                setInputError(null);
              }}
            >
              Clear
            </button>
            {inputError ? (
              <p
                id="extra-hours-student-id-error"
                className="text-sm text-red-800 motion-safe:animate-rise basis-full"
                role="alert"
              >
                {inputError}
              </p>
            ) : null}
          </form>
        }
        activeCount={Object.keys(filters).length}
        onClear={() => {
          setAdvisorId("");
          setDecision("");
          setSettlementOption("");
          setSettlementStatus("");
        }}
        status={
          search.data
            ? `${search.data.length} ${search.data.length === 1 ? "request" : "requests"}`
            : ""
        }
      >
        <div className="min-w-0">
          <label className={detailLabel} htmlFor="extra-hours-advisor">
            Requesting Advisor
          </label>
          <select
            id="extra-hours-advisor"
            className={fieldInput}
            value={advisorId}
            onChange={(event) => setAdvisorId(event.target.value)}
          >
            <option value="">All Advisors</option>
            {advisors.data?.map((advisor) => (
              <option key={advisor.id} value={advisor.id}>
                {advisor.fullName}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className={detailLabel} htmlFor="extra-hours-decision">
            Coordinator decision
          </label>
          <select
            id="extra-hours-decision"
            className={fieldInput}
            value={decision}
            onChange={(event) =>
              setDecision(
                event.target.value as "" | NonNullable<ExtraHoursSearchFilters["decision"]>,
              )
            }
          >
            <option value="">All decisions</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
        <div className="min-w-0">
          <label className={detailLabel} htmlFor="extra-hours-settlement-option">
            Settlement option
          </label>
          <select
            id="extra-hours-settlement-option"
            className={fieldInput}
            value={settlementOption}
            onChange={(event) =>
              setSettlementOption(
                event.target.value as "" | NonNullable<ExtraHoursSearchFilters["settlementOption"]>,
              )
            }
          >
            <option value="">All settlement options</option>
            <option value="pay-now">Pay now with wallet</option>
            <option value="next-installment">Add to next installment</option>
          </select>
        </div>
        <div className="min-w-0">
          <label className={detailLabel} htmlFor="extra-hours-settlement-status">
            Settlement status
          </label>
          <select
            id="extra-hours-settlement-status"
            className={fieldInput}
            value={settlementStatus}
            onChange={(event) =>
              setSettlementStatus(
                event.target.value as "" | NonNullable<ExtraHoursSearchFilters["settlementStatus"]>,
              )
            }
          >
            <option value="">All settlement statuses</option>
            <option value="outstanding">Outstanding</option>
            <option value="settled">Settled</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </FilterBar>

      <div className="mt-4" aria-live="polite">
        {search.isFetching ? (
          <p className="text-sm text-muted" role="status">
            {submitted || filtersActive
              ? "Searching extra-hours requests…"
              : "Loading extra-hours requests…"}
          </p>
        ) : null}
        {!search.isFetching && search.isError ? (
          <p className="text-sm text-red-800" role="alert">
            {search.error instanceof Error
              ? search.error.message
              : "Could not load extra-hours requests."}
          </p>
        ) : null}
        {!search.isFetching && !search.isError && search.data?.length === 0 ? (
          <p className="text-sm text-muted" role="status">
            {filtersActive
              ? "No extra-hours requests match these filters."
              : submitted
                ? "No extra-hours requests found for this student ID."
                : "No extra-hours requests."}
          </p>
        ) : null}
        {!search.isFetching && !search.isError && search.data && search.data.length > 0 ? (
          <>
            <ul className="grid gap-3">
              {page.map((request) => (
                <li key={request.id} className={glassPanel}>
                  <details open={request.status === "pending"} className="group">
                    <summary className="flex min-h-16 cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-1 rounded-xl px-4 py-3 transition-colors duration-150 hover:bg-surface/70 sm:px-5 [&::-webkit-details-marker]:hidden">
                      <div className="min-w-0 flex-1 basis-56">
                        <h2 className="break-words text-base font-semibold text-ink">
                          {request.student.fullName}
                        </h2>
                        <p className={cellSecondary}>
                          {request.requestedHours} extra{" "}
                          {request.requestedHours === 1 ? "hour" : "hours"} ·{" "}
                          {request.courses.map((course) => course.courseCode).join(", ")}
                        </p>
                      </div>
                      <p className="font-semibold text-ink tabular-nums">
                        {money.format(request.totalCost)}
                      </p>
                      <ExtraHoursStatus status={request.requestHistory.status} />
                      <Icon name="chevronDown" className={`${iconTurn} size-4 text-muted`} />
                    </summary>
                    <div className="grid gap-5 border-t border-line p-4 sm:p-5">
                      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
                        <div className="grid min-w-0 content-start gap-5">
                          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Student ID</dt>
                              <dd className="mt-0.5 text-ink">{request.student.studentId}</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Requesting Advisor</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.advisor?.fullName ?? "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Coordinator decision
                              </dt>
                              <dd className="mt-0.5 text-ink">{humanize(request.decision)}</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Settlement option</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.settlementOption === "pay-now"
                                  ? "Pay now"
                                  : request.settlementOption === "next-installment"
                                    ? "Add to next installment"
                                    : "Not selected"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Settlement status</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.settlementStatus
                                  ? humanize(request.settlementStatus)
                                  : request.status === "awaiting-payment-choice"
                                    ? "Awaiting payment choice"
                                    : request.status === "pending"
                                      ? "Not settled"
                                      : "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Requested hours</dt>
                              <dd className="mt-0.5 text-ink">{request.requestedHours}</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Total cost</dt>
                              <dd className="mt-0.5 text-ink">{money.format(request.totalCost)}</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Submitted</dt>
                              <dd className="mt-0.5 text-ink">
                                {formatInstant(request.submittedAt)}
                              </dd>
                            </div>
                          </dl>
                          <section aria-label={`Itemized cost for ${request.student.fullName}`}>
                            <h3 className="text-sm font-semibold text-ink">Itemized cost</h3>
                            <ul className="mt-2 divide-y divide-line/70 border-y border-line/70 text-sm">
                              {request.courses.map((course) => (
                                <li
                                  key={course.courseCode}
                                  className="flex min-w-0 items-start justify-between gap-4 py-2"
                                >
                                  <div className="min-w-0">
                                    <p className="break-words text-ink">
                                      {course.courseCode} · {course.courseName}
                                    </p>
                                    <p className={cellSecondary}>
                                      {course.creditHours} hours
                                      {course.classification
                                        ? ` · ${humanize(course.classification)}`
                                        : ""}{" "}
                                      · {money.format(course.pricePerHour)} / hour
                                    </p>
                                  </div>
                                  <p className="shrink-0 font-medium text-ink tabular-nums">
                                    {money.format(course.subtotal)}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          </section>
                        </div>
                        <section
                          className="min-w-0 lg:border-l lg:border-line lg:pl-8"
                          aria-label={`Eligibility checks for ${request.student.fullName}`}
                        >
                          <h3 className="text-sm font-semibold text-ink">Eligibility checks</h3>
                          {request.eligibility.recorded ? null : (
                            <p className="mt-1 text-sm text-muted">
                              Submission-time academic eligibility evidence was not fully recorded
                              for this historical request. Unavailable checks are marked Not
                              recorded.
                            </p>
                          )}
                          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 text-sm min-[420px]:grid-cols-2">
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Academic standing</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.academicStanding
                                  ? humanize(request.eligibility.academicStanding)
                                  : "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Current registered load
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.currentCreditHours ?? "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Standard load allowance
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.recorded
                                  ? (request.eligibility.standardAllowance ?? "Not defined")
                                  : (request.eligibility.standardAllowance ?? "Not recorded")}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Graduating within one year
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.graduatingWithinOneYear == null
                                  ? "Not recorded"
                                  : request.eligibility.graduatingWithinOneYear
                                    ? "Yes"
                                    : "No"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Extra-hours allowance
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.recorded
                                  ? (request.eligibility.allowedExtraHours ?? "Not defined")
                                  : (request.eligibility.allowedExtraHours ?? "Not recorded")}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Requested extra hours
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.requestedHours ?? "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Resulting load</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.resultingTotalHours ?? "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                Maximum permitted load
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.maximumTotalHours ?? "Not recorded"}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">
                                34-hour absolute maximum
                              </dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.withinAbsoluteMaximum == null ||
                                request.eligibility.absoluteMaximumHours == null
                                  ? "Not recorded"
                                  : request.eligibility.withinAbsoluteMaximum
                                    ? `Within ${request.eligibility.absoluteMaximumHours}`
                                    : `Exceeds ${request.eligibility.absoluteMaximumHours}`}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-xs font-medium text-muted">Eligibility result</dt>
                              <dd className="mt-0.5 text-ink">
                                {request.eligibility.eligible == null
                                  ? "Not recorded"
                                  : request.eligibility.eligible
                                    ? "Eligible"
                                    : "Not eligible"}
                              </dd>
                            </div>
                          </dl>
                        </section>
                      </div>
                      <ExtraHoursRequestHistory history={request.requestHistory} />
                      {request.status === "pending" ? (
                        <div className="grid gap-3 border-t border-line pt-4">
                          <div className="min-w-0">
                            <label
                              className={detailLabel}
                              htmlFor={`extra-hours-note-${request.id}`}
                            >
                              Response note
                            </label>
                            <textarea
                              id={`extra-hours-note-${request.id}`}
                              className={fieldInput}
                              rows={3}
                              maxLength={500}
                              value={notes[request.id] ?? ""}
                              aria-invalid={noteErrors[request.id] ? true : undefined}
                              onChange={(event) =>
                                setNotes((current) => ({
                                  ...current,
                                  [request.id]: event.target.value,
                                }))
                              }
                            />
                          </div>
                          {noteErrors[request.id] ? (
                            <p className="text-sm text-red-800" role="alert">
                              {noteErrors[request.id]}
                            </p>
                          ) : null}
                          {decisionMutation.isError &&
                          decisionMutation.variables?.id === request.id ? (
                            <p className="text-sm text-red-800" role="alert">
                              {decisionMutation.error instanceof Error
                                ? decisionMutation.error.message
                                : "Could not save the extra-hours decision."}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap gap-2">
                            <button
                              className={primaryButton}
                              type="button"
                              disabled={decisionMutation.isPending}
                              onClick={() => saveDecision(request.id, "approved")}
                            >
                              <Icon name="check" className={iconLift} />
                              Approve
                            </button>
                            <button
                              className={glassButton}
                              type="button"
                              disabled={decisionMutation.isPending}
                              onClick={() => saveDecision(request.id, "rejected")}
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            <Pagination label="Request pages" {...pagination} />
          </>
        ) : null}
      </div>
    </div>
  );
}
