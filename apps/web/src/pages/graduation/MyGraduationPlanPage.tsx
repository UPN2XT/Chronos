import type { UseQueryResult } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import { CountUp } from "../../shared/ui/CountUp";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  emptyIcon,
  glassPanel,
  pageTitle,
  pageSubtitle,
  pulseDot,
  softIcon,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
} from "../../shared/ui/styles";
import { formatInstant, humanize } from "../../shared/ui/labels";
import { useGraduationPlan, useExitExamRequests } from "./queries";
import type { GraduationPlanView, ExitExamRequestView } from "./queries";

/**
 * An Advising Student views their accepted graduation plan.
 * The API only returns the plan after Coordinator acceptance, so a null
 * response means the plan is not (yet) visible to the student.
 *
 * The same page shows the status of any exit-exam request
 * submitted for the student and the Coordinator's response to it.
 */
export function MyGraduationPlanPage() {
  const account = useAccount();
  const role = account.data?.role;
  const isAdvisingStudent = role === "advising-student";

  // Only fetch for the advising student themself; the queries stay disabled
  // for other roles, which are redirected away below.
  const planQuery = useGraduationPlan(isAdvisingStudent ? (account.data?.id ?? null) : null);
  const exitExamQuery = useExitExamRequests(isAdvisingStudent ? (account.data?.id ?? null) : null);

  if (!isAdvisingStudent) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="w-full min-w-0 space-y-4">
      <header className="w-full">
        <h1 className={pageTitle}>Graduation plan</h1>
        <p className={pageSubtitle}>
          Your graduation plan appears here once your Coordinator accepts it. Until then, your
          Advisor prepares it and submits it for review. You can also follow the status of any
          exit-exam request submitted for you.
        </p>
      </header>

      <ExitExamRequestsSection query={exitExamQuery} />

      {planQuery.isPending && (
        <section
          className={`${glassPanel} p-6`}
          aria-busy="true"
          aria-label="Loading graduation plan"
        >
          <p className="text-sm text-muted">Loading your graduation plan…</p>
        </section>
      )}

      {planQuery.isError && (
        <div role="alert" className="w-full rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {planQuery.error.message}
          <button
            type="button"
            className="ml-3 font-semibold underline cursor-pointer"
            onClick={() => planQuery.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {!planQuery.isPending && !planQuery.isError && planQuery.data === null && (
        <section className={`${glassPanel} p-8`}>
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 text-center">
            <span className={`${softIcon} ${emptyIcon}`} aria-hidden="true">
              <Icon name="file" />
            </span>
            <h2 className="text-base font-bold text-ink">No accepted plan yet</h2>
            <p className="text-sm leading-relaxed text-muted">
              Your graduation plan is not visible until your Coordinator accepts it. If your Advisor
              has already submitted one, it is awaiting the Coordinator&rsquo;s decision.
            </p>
          </div>
        </section>
      )}

      {planQuery.data && <AcceptedPlanView plan={planQuery.data} />}
    </div>
  );
}

// An Advising Student views the status of any exit-exam
// request submitted for them and the Coordinator's response. The section is
// independent of the graduation plan, so it stays visible while no accepted
// plan exists yet.
function ExitExamRequestsSection({
  query,
}: {
  query: UseQueryResult<ExitExamRequestView[], Error>;
}) {
  return (
    <>
      {query.isPending && (
        <section
          className={`${glassPanel} p-6`}
          aria-busy="true"
          aria-label="Loading exit-exam requests"
        >
          <p className="text-sm text-muted">Loading your exit-exam request…</p>
        </section>
      )}

      {query.isError && (
        <div role="alert" className="w-full rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {query.error.message}
          <button
            type="button"
            className="ml-3 font-semibold underline cursor-pointer"
            onClick={() => query.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {!query.isPending && !query.isError && (
        <section aria-label="Exit exam request" className={`${glassPanel} p-5`}>
          <header>
            <h2 className="text-base font-bold text-ink">Exit exam request</h2>
            <p className="mt-1 text-xs text-muted">
              An approved exit exam can replace your single failed course in the graduation plan.
            </p>
          </header>

          {query.data && query.data.length > 0 ? (
            <ul className="mt-2 divide-y divide-line/70">
              {query.data.map((request) => (
                <ExitExamRequestCard key={request.id} request={request} />
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">
              No exit-exam request has been submitted for you yet.
            </p>
          )}
        </section>
      )}
    </>
  );
}

function ExitExamRequestCard({ request }: { request: ExitExamRequestView }) {
  const statusBadge =
    request.status === "pending"
      ? badge.warning
      : request.status === "approved"
        ? badge.success
        : badge.danger;

  return (
    <li className="py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <strong className="text-ink">{request.courseCode}</strong>
          {request.course && <span className="ml-2 text-xs text-muted">{request.course.name}</span>}
        </div>
        <span className={statusBadge}>
          {request.status === "pending" && <span className={pulseDot} />}
          {humanize(request.status)}
        </span>
      </div>
      <p className="mt-2 text-xs text-muted">Reason: {request.reason}</p>
      {request.responseNote && (
        <p className="mt-1 text-xs text-muted">
          Coordinator&rsquo;s response: {request.responseNote}
        </p>
      )}
      <p className="mt-1 text-xs text-muted">
        Requested {formatInstant(request.createdAt)}
        {request.decidedAt
          ? ` · Decided ${formatInstant(request.decidedAt)}`
          : " · Awaiting the Coordinator\u2019s decision"}
      </p>
    </li>
  );
}

function AcceptedPlanView({ plan }: { plan: GraduationPlanView }) {
  return (
    <div className="w-full min-w-0 space-y-4">
      {/* Acceptance notice (response, visibility) */}
      <section aria-label="Plan acceptance" className={`${glassPanel} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className={badge.success}>Accepted by the Coordinator</span>
            <p className="mt-2 text-sm font-semibold text-ink">
              You can complete the remaining graduation requirements within one year.
            </p>
            {plan.responseNote && (
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Coordinator&rsquo;s response: {plan.responseNote}
              </p>
            )}
          </div>
          <dl className="shrink-0 space-y-1 text-xs text-muted">
            {plan.submittedAt && (
              <div className="flex gap-2">
                <dt className="font-medium">Submitted</dt>
                <dd>{formatInstant(plan.submittedAt)}</dd>
              </div>
            )}
            {plan.decidedAt && (
              <div className="flex gap-2">
                <dt className="font-medium">Accepted</dt>
                <dd>{formatInstant(plan.decidedAt)}</dd>
              </div>
            )}
          </dl>
        </div>
      </section>

      {/* Plan summary */}
      <section className={`${glassPanel} grid gap-5 p-6 sm:grid-cols-3`}>
        <div>
          <p className="text-xs font-medium text-muted">Total credit hours</p>
          <p className="mt-1 text-lg font-semibold text-ink">
            <CountUp value={plan.totalCreditHours} />
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Planned terms</p>
          <p className="mt-1 text-lg font-semibold text-ink">
            {plan.terms.length === 1 ? "1 term" : `${plan.terms.length} terms`}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Exit exam</p>
          <p className="mt-1 text-lg font-semibold text-ink">
            {plan.exitExamCourse ? plan.exitExamCourse.code : "None"}
          </p>
        </div>
      </section>

      {/* Term-by-term assignments */}
      {plan.terms.map((term) => (
        <section
          key={`${term.season}-${term.academicYear}`}
          className={`${glassPanel} overflow-hidden`}
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
            <h2 className="text-base font-bold text-ink">
              {humanize(term.season)} {term.academicYear}
            </h2>
            <span className="text-xs text-muted tabular-nums">
              {term.totalCreditHours} / {term.maxCreditHours} credit hrs
            </span>
          </header>
          <table className={table}>
            <thead className={tableHead}>
              <tr>
                <th>Course</th>
                <th className="text-right">Credit hours</th>
              </tr>
            </thead>
            <tbody className={tableBody}>
              {term.courses.map((course) => (
                <tr key={course.code} className={tableRow}>
                  <td className={tableCell}>
                    <strong className="text-ink">{course.code}</strong>
                    <span className="block text-sm text-muted">{course.name}</span>
                  </td>
                  <td className={`${tableCell} ${tableNumeric} text-ink`}>
                    {course.creditHours ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      {/* Exit exam course, when the plan replaces a failed course with an exit exam */}
      {plan.exitExamCourse && (
        <section className={`${glassPanel} p-5`}>
          <h2 className="text-base font-bold text-ink">Exit exam</h2>
          <p className="mt-1 text-xs text-muted">
            This failed course is represented by an approved exit exam instead of a term placement.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <strong className="text-ink">{plan.exitExamCourse.code}</strong>
            <span className="text-muted text-xs">{plan.exitExamCourse.name}</span>
            {typeof plan.exitExamCourse.creditHours === "number" && (
              <span className={badge.neutral}>{plan.exitExamCourse.creditHours} hrs</span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
