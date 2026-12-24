import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import { useAccount } from "../accounts/session";
import {
  badge,
  cellSecondary,
  detailLabel,
  fieldInput,
  glassPanel,
  iconButton,
  iconLean,
  inputIcon,
  pageTitle,
  pageSubtitle,
  pulseDot,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";
import { humanize, formatInstant } from "../../shared/ui/labels";
import {
  useGraduationAdvisorOptions,
  useGraduationPlans,
  type GraduationPlanFilters,
  type GraduationPlanListItem,
} from "./queries";

type PlanStatus = GraduationPlanListItem["status"];

const statusBadge: Record<PlanStatus, string> = {
  draft: badge.neutral,
  submitted: badge.warning,
  accepted: badge.success,
  rejected: badge.danger,
};

export function GraduationPlansPage() {
  const account = useAccount();
  const role = account.data?.role;
  const isAdvisor = role === "advisor";
  const isCoordinator = role === "coordinator";
  const canView = isAdvisor || isCoordinator;

  // A Coordinator filters submitted plans by status, Advisor
  // and submission date. An Advisor only needs the status filter for their own.
  const [statusFilter, setStatusFilter] = useState<PlanStatus | "">("");
  const [advisorFilter, setAdvisorFilter] = useState("");
  const [submittedFrom, setSubmittedFrom] = useState("");
  const [submittedTo, setSubmittedTo] = useState("");

  // A Coordinator searches submitted plans by student ID,
  // Advisor name or university email. The term is debounced before it hits the API.
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [search]);

  const advisorOptions = useGraduationAdvisorOptions(isCoordinator);

  const filters: GraduationPlanFilters = {
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(isCoordinator && advisorFilter ? { advisorUserId: advisorFilter } : {}),
    ...(submittedFrom ? { submittedFrom } : {}),
    ...(submittedTo ? { submittedTo } : {}),
    ...(isCoordinator && debouncedSearch ? { search: debouncedSearch } : {}),
  };
  const hasActiveFilters = Object.keys(filters).length > 0;

  const plans = useGraduationPlans(canView, filters);

  // An Advisor sees the plans they submitted (and their private
  // drafts); a Coordinator sees every submitted plan from all advisors.
  const statusOptions = isAdvisor
    ? (["draft", "submitted", "accepted", "rejected"] as const)
    : (["submitted", "accepted", "rejected"] as const);

  function clearFilters() {
    setStatusFilter("");
    setAdvisorFilter("");
    setSubmittedFrom("");
    setSubmittedTo("");
    setSearch("");
    setDebouncedSearch("");
  }

  const { page, pagination } = usePagedList(plans.data ?? [], 25, JSON.stringify(filters));

  if (!canView) {
    return <Navigate to="/" replace />;
  }

  const visiblePlans = plans.data ?? [];

  return (
    <div className="w-full min-w-0 space-y-4">
      <header className={`w-full`}>
        <h1 className={pageTitle}>Graduation plans</h1>
        <p className={pageSubtitle}>
          {isAdvisor
            ? "The graduation plans you created, including private drafts and their decision status."
            : "Every submitted graduation plan from all advisors and its current status."}
        </p>
      </header>

      <FilterBar
        label="Filter graduation plans"
        search={
          isCoordinator ? (
            <div className="group relative min-w-0 flex items-center">
              <span className={`${inputIcon} left-3.5`}>
                <Icon name="search" />
              </span>
              <input
                id="graduation-plan-search"
                type="text"
                className={`${fieldInput} pr-10 pl-11`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Student ID, Advisor name or university email"
                aria-label="Search graduation plans by student ID, Advisor name or university email"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setDebouncedSearch("");
                  }}
                  aria-label="Clear search"
                  className={`${iconButton} absolute right-0`}
                >
                  ✕
                </button>
              )}
            </div>
          ) : undefined
        }
        activeCount={
          [statusFilter, advisorFilter, submittedFrom, submittedTo].filter(Boolean).length
        }
        onClear={clearFilters}
        status={
          plans.data
            ? visiblePlans.length === 1
              ? "1 matching plan"
              : `${visiblePlans.length} matching plans`
            : "Loading graduation plans…"
        }
      >
        <div>
          <label className={detailLabel} htmlFor="graduation-plan-status-filter">
            Status
          </label>
          <select
            id="graduation-plan-status-filter"
            className={fieldInput}
            onChange={(event) => setStatusFilter(event.target.value as PlanStatus | "")}
            value={statusFilter}
          >
            <option value="">All statuses</option>
            {statusOptions.map((status) => (
              <option key={status} value={status}>
                {humanize(status)}
              </option>
            ))}
          </select>
        </div>

        {isCoordinator && (
          <>
            <div>
              <label className={detailLabel} htmlFor="graduation-plan-advisor-filter">
                Advisor
              </label>
              <select
                id="graduation-plan-advisor-filter"
                className={fieldInput}
                value={advisorFilter}
                disabled={advisorOptions.isPending || advisorOptions.isError}
                onChange={(event) => setAdvisorFilter(event.target.value)}
              >
                <option value="">
                  {advisorOptions.isPending ? "Loading Advisors…" : "All Advisors"}
                </option>
                {advisorOptions.data?.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={detailLabel} htmlFor="graduation-plan-submitted-from">
                Submitted from
              </label>
              <input
                id="graduation-plan-submitted-from"
                className={fieldInput}
                type="date"
                value={submittedFrom}
                max={submittedTo || undefined}
                onChange={(event) => setSubmittedFrom(event.target.value)}
              />
            </div>

            <div>
              <label className={detailLabel} htmlFor="graduation-plan-submitted-to">
                Submitted through
              </label>
              <input
                id="graduation-plan-submitted-to"
                className={fieldInput}
                type="date"
                value={submittedTo}
                min={submittedFrom || undefined}
                onChange={(event) => setSubmittedTo(event.target.value)}
              />
            </div>
          </>
        )}
      </FilterBar>

      {plans.isPending && <p className="w-full">Loading graduation plans…</p>}

      {plans.isError && (
        <div role="alert" className="w-full rounded-xl bg-red-50 p-4 text-red-700">
          {plans.error.message}
          <button
            type="button"
            className="ml-3 font-semibold underline"
            onClick={() => plans.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {plans.data && (
        <section className={`${glassPanel} overflow-hidden motion-safe:animate-fade-in`}>
          {visiblePlans.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-muted">
              {hasActiveFilters
                ? "No graduation plans match the selected filters."
                : "No graduation plans are available yet."}
            </p>
          ) : (
            <div className={tableWrap}>
              <table className={table}>
                <thead className={tableHead}>
                  <tr>
                    <th>Student</th>
                    {isCoordinator && <th>Advisor</th>}
                    <th>Status</th>
                    <th className="text-right">Credit hours</th>
                    <th>Submitted</th>
                  </tr>
                </thead>

                <tbody className={tableBody}>
                  {page.map((plan) => (
                    <tr key={plan.id} className={tableRow}>
                      <td className={tableCell}>
                        <Link
                          to={`/graduation-plan?student=${encodeURIComponent(plan.studentUserId)}`}
                          className="group inline-flex items-center gap-1 rounded font-semibold text-ink transition-colors duration-150 hover:text-secondary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#17675f]"
                          aria-label={`Open graduation plan for ${plan.student.fullName}`}
                        >
                          {plan.student.fullName}
                          <Icon name="chevronRight" className={iconLean} />
                        </Link>
                        <span className={cellSecondary}>
                          {plan.student.studentId ?? "Student ID not assigned"}
                        </span>
                      </td>

                      {isCoordinator && (
                        <td className={tableCell}>
                          {plan.advisorName ?? <span className="text-muted">—</span>}
                        </td>
                      )}

                      <td className={tableCell}>
                        <span className={statusBadge[plan.status]}>
                          {plan.status === "submitted" && <span className={pulseDot} />}
                          {humanize(plan.status)}
                        </span>
                      </td>

                      <td className={`${tableCell} ${tableNumeric}`}>
                        <span className="text-ink">{plan.totalCreditHours}</span>
                        <span className={cellSecondary}>
                          {plan.termCount === 1 ? "1 term" : `${plan.termCount} terms`}
                        </span>
                      </td>

                      <td className={`${tableCell} text-muted`}>
                        {plan.submittedAt ? formatInstant(plan.submittedAt) : "Not submitted"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            label="Graduation plan pages"
            className="border-t border-line px-4 py-3"
            {...pagination}
          />
        </section>
      )}
    </div>
  );
}
