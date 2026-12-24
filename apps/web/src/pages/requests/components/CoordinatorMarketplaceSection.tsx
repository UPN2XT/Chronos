import { useEffect, useMemo, useState } from "react";
import {
  useCoordinatorMarketplaceMatches,
  type CoordinatorMarketplaceFilters,
  type CoordinatorMarketplaceMatchView,
  type CoordinatorMarketplaceTerm,
  type MarketplaceMatchStatus,
  type MarketplaceMatchType,
} from "../../../shared/api/marketplace";
import { formatInstant } from "../../../shared/ui/labels";
import { QueryState } from "../../../shared/ui/QueryState";
import {
  detailLabel,
  fieldInput,
  glassButton,
  glassPanel,
  iconTurn,
  pulseDot,
} from "../../../shared/ui/styles";
import { FilterBar } from "../../../shared/ui/FilterBar";
import { Icon } from "../../../shared/ui/Icon";
import { cairoLocalToInstant } from "../../terms/term-form";
import { MarketplaceCycleDiagram } from "./MarketplaceCycleDiagram";
import {
  defaultTerminalReason,
  matchStatusBadge,
  matchStatusLabel,
  matchTypeLabel,
  termLabelFor,
} from "./marketplace-display";

const PAGE_SIZE = 25;
const statuses = Object.keys(matchStatusLabel) as MarketplaceMatchStatus[];

function CoordinatorMatchRow({
  match,
  termLabel,
}: {
  match: CoordinatorMarketplaceMatchView;
  termLabel: string | null;
}) {
  const headingId = `oversight-match-${match.id}`;
  const open = match.status === "AwaitingConfirmation";
  return (
    <article aria-labelledby={headingId} className="py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 id={headingId} className="text-sm font-semibold text-ink">
            {matchTypeLabel(match.matchType, match.participantCount)}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {termLabel ? `${termLabel} · ` : ""}Proposed {formatInstant(match.proposedAt)}
            {open ? ` · Expires ${formatInstant(match.expiresAt)} (Cairo time)` : ""}
          </p>
        </div>
        <span className={matchStatusBadge[match.status]}>
          {open && <span className={pulseDot} />}
          {matchStatusLabel[match.status]}
        </span>
      </div>

      <div className="mt-4">
        <MarketplaceCycleDiagram matchType={match.matchType} participants={match.participants} />
      </div>

      <p className="mt-3 text-xs font-semibold text-ink">
        {match.confirmedCount} of {match.participantCount} confirmed
        {match.status === "Executed" && match.executedAt
          ? ` · Executed ${formatInstant(match.executedAt)}`
          : ""}
      </p>
      {match.status !== "AwaitingConfirmation" && match.status !== "Executed" && (
        <p className="mt-1 text-xs text-muted">
          {match.terminalReason ?? defaultTerminalReason[match.status]}
        </p>
      )}

      <details className="group mt-3">
        <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 text-xs font-semibold text-secondary transition-colors duration-150 hover:text-accent [&::-webkit-details-marker]:hidden">
          Schedule references
          <Icon name="chevronRight" className={`size-3.5 ${iconTurn}`} />
        </summary>
        <ul className="mt-2 space-y-1 text-xs text-muted motion-safe:animate-fade-in">
          {match.participants.map((participant) => (
            <li key={participant.scheduleId} className="break-all">
              <span className="font-semibold text-ink">{participant.anonymousLabel}:</span> schedule{" "}
              {participant.scheduleId}, revision {participant.scheduleRevision}
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}

/** Read-only oversight of every marketplace match. Coordinators cannot act on a match. */
export function CoordinatorMarketplaceSection() {
  const [status, setStatus] = useState<"" | MarketplaceMatchStatus>("");
  const [matchType, setMatchType] = useState<"" | MarketplaceMatchType>("");
  const [termId, setTermId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const dateError =
    from && to && from > to ? "The start date must be on or before the end date." : "";
  const filters = useMemo<CoordinatorMarketplaceFilters>(() => {
    const proposedFrom = from ? cairoLocalToInstant(`${from}T00:00:00`) : null;
    const proposedTo = to ? cairoLocalToInstant(`${to}T23:59:59`) : null;
    return {
      ...(status ? { status } : {}),
      ...(matchType ? { matchType } : {}),
      ...(termId ? { academicTermId: termId } : {}),
      ...(proposedFrom ? { proposedFrom } : {}),
      ...(proposedTo ? { proposedTo } : {}),
      page,
      pageSize: PAGE_SIZE,
    };
  }, [status, matchType, termId, from, to, page]);

  const matchesQuery = useCoordinatorMarketplaceMatches(filters, !dateError);
  const result = matchesQuery.data;
  const matches = result?.items;
  const terms = result?.availableTerms ?? [];
  const totalPages = result?.totalPages ?? 0;

  // Filtering narrows the result set, so always start again from the first page.
  function changeFilter<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }
  const changeStatus = changeFilter(setStatus);
  const changeMatchType = changeFilter(setMatchType);
  const changeTerm = changeFilter(setTermId);
  const changeFrom = changeFilter(setFrom);
  const changeTo = changeFilter(setTo);

  // Matches can settle while the page is open; step back if the last page emptied.
  useEffect(() => {
    if (result && result.totalPages > 0 && page > result.totalPages) setPage(result.totalPages);
  }, [result, page]);

  // The term list comes from the server, so it is complete regardless of the current page.
  const termsById = useMemo(
    () => new Map<string, CoordinatorMarketplaceTerm>(terms.map((term) => [term.id, term])),
    [terms],
  );
  const termLabel = (match: CoordinatorMarketplaceMatchView) => {
    const known = termsById.get(match.academicTermId);
    return (
      termLabelFor(match) ??
      (known
        ? termLabelFor({
            academicTermName: known.name,
            season: known.season,
            academicYear: known.academicYear,
          })
        : null)
    );
  };
  const filtered = status !== "" || matchType !== "" || termId !== "" || from !== "" || to !== "";

  function reset() {
    setStatus("");
    setMatchType("");
    setTermId("");
    setFrom("");
    setTo("");
    setPage(1);
  }

  return (
    <section
      id="marketplace-oversight"
      aria-labelledby="marketplace-oversight-heading"
      className={`${glassPanel} scroll-mt-6 space-y-5 p-5 sm:p-6`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="marketplace-oversight-heading" className="text-base font-bold text-ink">
            Smart Schedule Swap Marketplace
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            Read-only view of proposed exchanges. Students appear as anonymous participants;
            confirmation, execution and expiry follow the exchange rules automatically.
          </p>
        </div>
        {result && (
          <span className="text-sm font-semibold text-muted">
            {result.totalItems} {result.totalItems === 1 ? "match" : "matches"}
          </span>
        )}
      </div>

      <FilterBar
        embedded
        label="Marketplace filters"
        activeCount={[status, matchType, termId, from, to].filter(Boolean).length}
        onClear={reset}
        hint="Dates use Cairo time."
      >
        <div>
          <label htmlFor="marketplace-status" className={detailLabel}>
            Status
          </label>
          <select
            id="marketplace-status"
            className={fieldInput}
            value={status}
            onChange={(event) => changeStatus(event.target.value as "" | MarketplaceMatchStatus)}
          >
            <option value="">All statuses</option>
            {statuses.map((value) => (
              <option key={value} value={value}>
                {matchStatusLabel[value]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="marketplace-type" className={detailLabel}>
            Exchange type
          </label>
          <select
            id="marketplace-type"
            className={fieldInput}
            value={matchType}
            onChange={(event) => changeMatchType(event.target.value as "" | MarketplaceMatchType)}
          >
            <option value="">All types</option>
            <option value="direct">Direct exchange</option>
            <option value="circular">Circular exchange</option>
          </select>
        </div>
        {(terms.length > 1 || termId) && (
          <div>
            <label htmlFor="marketplace-term" className={detailLabel}>
              Academic term
            </label>
            <select
              id="marketplace-term"
              className={fieldInput}
              value={termId}
              onChange={(event) => changeTerm(event.target.value)}
            >
              <option value="">All terms</option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {termLabelFor({
                    academicTermName: term.name,
                    season: term.season,
                    academicYear: term.academicYear,
                  })}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="marketplace-from" className={detailLabel}>
            Proposed from
          </label>
          <input
            id="marketplace-from"
            type="date"
            className={fieldInput}
            value={from}
            max={to || undefined}
            aria-describedby={dateError ? "marketplace-date-error" : undefined}
            aria-invalid={dateError ? true : undefined}
            onChange={(event) => changeFrom(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="marketplace-to" className={detailLabel}>
            Proposed to
          </label>
          <input
            id="marketplace-to"
            type="date"
            className={fieldInput}
            value={to}
            min={from || undefined}
            aria-describedby={dateError ? "marketplace-date-error" : undefined}
            aria-invalid={dateError ? true : undefined}
            onChange={(event) => changeTo(event.target.value)}
          />
        </div>
      </FilterBar>
      {dateError && (
        <p id="marketplace-date-error" role="alert" className="text-sm text-red-800">
          {dateError}
        </p>
      )}

      {!dateError && (
        <QueryState
          pending={matchesQuery.isPending}
          error={matchesQuery.isError}
          retry={() => matchesQuery.refetch()}
          variant="compact"
          pendingMessage="Loading marketplace matches…"
          errorMessage={matchesQuery.error?.message ?? "We couldn’t load marketplace matches."}
          retryLabel="Try loading matches again"
        />
      )}

      {matches?.length === 0 && (
        <div className="py-2">
          <h3 className="text-sm font-semibold text-ink">
            {filtered ? "No matches fit these filters" : "No marketplace matches yet"}
          </h3>
          <p className="mt-1 max-w-xl text-xs text-muted">
            {filtered
              ? "Widen the dates or clear a filter to see more matches."
              : "Matches appear here when students’ open swap requests line up."}
          </p>
        </div>
      )}

      {matches && matches.length > 0 && result && (
        <div aria-busy={matchesQuery.isPlaceholderData}>
          <div
            className={`divide-y divide-line/70 motion-safe:transition-opacity motion-safe:duration-150 ${
              matchesQuery.isPlaceholderData ? "opacity-60" : "opacity-100"
            }`}
          >
            {matches.map((match) => (
              <CoordinatorMatchRow key={match.id} match={match} termLabel={termLabel(match)} />
            ))}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label="Marketplace match pages"
              className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4"
            >
              <p role="status" className="text-xs text-muted tabular-nums">
                Page {result.page} of {totalPages} · Showing{" "}
                {(result.page - 1) * result.pageSize + 1}–
                {(result.page - 1) * result.pageSize + matches.length} of {result.totalItems}
              </p>
              <div className="flex gap-3">
                <button
                  type="button"
                  className={glassButton}
                  disabled={result.page <= 1 || matchesQuery.isPlaceholderData}
                  onClick={() => setPage(result.page - 1)}
                >
                  Previous page
                </button>
                <button
                  type="button"
                  className={glassButton}
                  disabled={result.page >= totalPages || matchesQuery.isPlaceholderData}
                  onClick={() => setPage(result.page + 1)}
                >
                  Next page
                </button>
              </div>
            </nav>
          )}
        </div>
      )}
    </section>
  );
}
