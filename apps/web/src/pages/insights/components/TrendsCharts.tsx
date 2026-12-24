import { humanize } from "../../../shared/ui/labels";
import {
  badge,
  cellSecondary,
  contentPanel,
  subsectionHeading,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../../shared/ui/styles";
import type { InsightsTrendsResponse } from "../queries";
import { InsightsDisclosure } from "./InsightsDisclosure";

const GPA_BEST = 0.7;
const GPA_WORST = 5.0;
const GPA_PROBATION = 3.7;

function formatRatePercent(rate: number | null, count: number, total: number): string {
  if (rate == null || total <= 0) return "No data";
  const ratio = count / total;
  const pct = ratio * 100;
  const normalized = Math.abs(rate - ratio) <= Math.abs(rate - pct) ? rate * 100 : rate;
  const rounded = Math.round(normalized * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

function formatDurationHours(hours: number | null): string {
  if (hours == null) return "No data";
  if (hours < 24) {
    const rounded = Math.round(hours * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)} hrs`;
  }
  const days = Math.round((hours / 24) * 10) / 10;
  return `${Number.isInteger(days) ? days.toFixed(0) : days.toFixed(1)} days`;
}

function gpaPosition(gpa: number) {
  return ((gpa - GPA_BEST) / (GPA_WORST - GPA_BEST)) * 100;
}

function GpaTrendPlot({ points }: { points: InsightsTrendsResponse["gpaTrend"] }) {
  return (
    <figure className="max-w-3xl rounded-lg border border-line bg-surface px-3 py-4 sm:px-5">
      <figcaption className="mb-4 text-sm font-semibold text-ink">Average GPA by term</figcaption>
      <ul className="space-y-3">
        {points.map((point) => (
          <li
            key={point.academicTermId}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)_5rem]"
          >
            <span className="wrap-anywhere text-sm font-medium text-ink">{point.termName}</span>
            <div
              aria-hidden="true"
              className="relative col-span-2 row-start-2 mx-1.5 h-px bg-line sm:col-span-1 sm:row-start-auto"
            >
              <span
                className="absolute top-1/2 h-4 -translate-y-1/2 border-l border-dashed border-amber-700"
                style={{ left: `${gpaPosition(GPA_PROBATION)}%` }}
              />
              {point.averageGpa != null && (
                <span
                  className="absolute top-1/2 size-3 -translate-1/2 rounded-full bg-accent ring-2 ring-surface"
                  style={{ left: `${gpaPosition(point.averageGpa)}%` }}
                />
              )}
            </div>
            <span className="col-start-2 row-start-1 text-right text-sm font-semibold text-ink tabular-nums sm:col-start-auto sm:row-start-auto">
              {point.averageGpa?.toFixed(2) ?? "No grades"}
            </span>
          </li>
        ))}
      </ul>
      <div
        aria-hidden="true"
        className="mt-3 sm:grid sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)_5rem] sm:gap-3"
      >
        <div className="relative flex justify-between px-1.5 text-xs text-muted tabular-nums sm:col-start-2">
          <span>0.70</span>
          <span
            className="absolute -translate-x-1/2 text-amber-800"
            style={{ left: `${gpaPosition(GPA_PROBATION)}%` }}
          >
            3.70
          </span>
          <span>5.00</span>
        </div>
      </div>
    </figure>
  );
}

const bucketTone: Record<InsightsTrendsResponse["progress"]["buckets"][number]["status"], string> =
  {
    "on-track": "bg-accent",
    "slightly-behind": "bg-amber-600",
    "significantly-behind": "bg-red-700",
    "no-data": "bg-muted",
  };

export function TrendsCharts({ trends }: { trends: InsightsTrendsResponse }) {
  const latestGpa = trends.gpaTrend.filter((point) => point.averageGpa != null).at(-1);
  const latestStanding = trends.standingTransitions.at(-1);
  const progressTotal = trends.progress.evaluatedStudentCount + trends.progress.missingDataCount;
  const hasBachelorData =
    trends.bachelorEligibility.evaluatedStudentCount > 0 ||
    trends.bachelorEligibility.notApplicableCount > 0;
  const hasAdvisingData =
    trends.advising.advisingStudentCount > 0 ||
    trends.advising.reasonBreakdown.length > 0 ||
    trends.advising.workflowStatuses.length > 0 ||
    trends.advising.blockingSteps.length > 0;

  return (
    <section aria-labelledby="insights-trends-heading" className={`${contentPanel} min-w-0`}>
      <h2
        id="insights-trends-heading"
        className={`text-lg font-semibold border-b border-line px-4 py-3 sm:px-5`}
      >
        Academic trends
      </h2>
      <div className="divide-y divide-line">
        <InsightsDisclosure
          name="academic-trends"
          title="Term GPA trend"
          summary={
            latestGpa
              ? `${latestGpa.averageGpa?.toFixed(2)} average GPA · ${latestGpa.termName}`
              : "No graded results"
          }
        >
          <p className="text-sm text-muted">
            Lower is better on the German scale (0.70 best, 5.00 worst). Probation begins at 3.70.
            Averages are weighted by credit hours.
          </p>
          {trends.gpaTrend.length === 0 ? (
            <p className="py-2 text-sm text-muted">No recorded term results for this selection.</p>
          ) : (
            <>
              {latestGpa ? (
                <GpaTrendPlot points={trends.gpaTrend} />
              ) : (
                <p className="py-2 text-sm text-muted">
                  No graded results recorded across the covered terms yet.
                </p>
              )}
              <details className="border-t border-line pt-1">
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-secondary">
                  GPA data table
                </summary>
                <div className={tableWrap} role="region" aria-label="GPA data" tabIndex={0}>
                  <table className={table}>
                    <caption className="sr-only">
                      Term GPA trend table (German scale: lower GPA is better; probation starts at
                      3.70)
                    </caption>
                    <thead className={tableHead}>
                      <tr>
                        <th scope="col">Term</th>
                        <th scope="col" className={tableNumeric}>
                          Average GPA
                        </th>
                        <th scope="col" className={tableNumeric}>
                          Graded students
                        </th>
                        <th scope="col" className={tableNumeric}>
                          Good standing
                        </th>
                        <th scope="col" className={tableNumeric}>
                          Probation
                        </th>
                      </tr>
                    </thead>
                    <tbody className={tableBody}>
                      {trends.gpaTrend.map((point) => (
                        <tr key={point.academicTermId} className={tableRow}>
                          <td className={tableCell}>
                            <span className="font-medium text-ink">{point.termName}</span>
                            <span className={cellSecondary}>
                              {point.academicYear} · {humanize(point.season)}
                            </span>
                          </td>
                          <td className={`${tableCell} ${tableNumeric}`}>
                            {point.averageGpa != null ? (
                              <span
                                className={
                                  point.averageGpa >= GPA_PROBATION ? badge.warning : badge.success
                                }
                              >
                                {point.averageGpa.toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-xs text-muted">No graded results</span>
                            )}
                          </td>
                          <td className={`${tableCell} ${tableNumeric}`}>{point.studentCount}</td>
                          <td className={`${tableCell} ${tableNumeric}`}>
                            {point.goodStandingCount}
                          </td>
                          <td className={`${tableCell} ${tableNumeric}`}>{point.probationCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
        </InsightsDisclosure>

        <InsightsDisclosure
          name="academic-trends"
          title="Academic standing"
          summary={
            latestStanding
              ? `${latestStanding.probationCount} on probation · ${latestStanding.termName}`
              : "No standing history"
          }
        >
          {trends.standingTransitions.length === 0 ? (
            <p className="py-2 text-sm text-muted">
              No academic standing history recorded for this selection.
            </p>
          ) : (
            <div className={tableWrap} role="region" aria-label="Standing by term" tabIndex={0}>
              <table className={table}>
                <thead className={tableHead}>
                  <tr>
                    <th scope="col">Term</th>
                    <th scope="col" className={tableNumeric}>
                      Good standing
                    </th>
                    <th scope="col" className={tableNumeric}>
                      On probation
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Moved onto probation
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Moved off probation
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Stayed on probation
                    </th>
                  </tr>
                </thead>
                <tbody className={tableBody}>
                  {trends.standingTransitions.map((row) => (
                    <tr key={row.academicTermId} className={tableRow}>
                      <td className={tableCell}>
                        <span className="font-medium text-ink">{row.termName}</span>
                        <span className={cellSecondary}>
                          {row.academicYear} · {humanize(row.season)}
                        </span>
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>{row.goodStandingCount}</td>
                      <td className={`${tableCell} ${tableNumeric}`}>{row.probationCount}</td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        {row.movedOntoProbation > 0 ? (
                          <span className={badge.danger}>{row.movedOntoProbation}</span>
                        ) : (
                          <span className="text-muted">0</span>
                        )}
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        {row.movedOffProbation > 0 ? (
                          <span className={badge.success}>{row.movedOffProbation}</span>
                        ) : (
                          <span className="text-muted">0</span>
                        )}
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        {row.stayedOnProbation > 0 ? (
                          <span className={badge.warning}>{row.stayedOnProbation}</span>
                        ) : (
                          <span className="text-muted">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </InsightsDisclosure>

        <InsightsDisclosure
          name="academic-trends"
          title="Course outcomes"
          summary={
            trends.courseRates.length
              ? `${trends.courseRates.length} ${trends.courseRates.length === 1 ? "course result" : "course results"} by term`
              : "No course attempts"
          }
        >
          {trends.courseRates.length === 0 ? (
            <p className="py-2 text-sm text-muted">
              No recorded course attempts for this selection.
            </p>
          ) : (
            <div
              className={tableWrap}
              role="region"
              aria-label="Course results by term"
              tabIndex={0}
            >
              <table className={table}>
                <thead className={tableHead}>
                  <tr>
                    <th scope="col">Course</th>
                    <th scope="col">Term</th>
                    <th scope="col" className={tableNumeric}>
                      Attempts
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Pass rate
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Fail rate
                    </th>
                    <th scope="col" className={tableNumeric}>
                      Makeup rate
                    </th>
                  </tr>
                </thead>
                <tbody className={tableBody}>
                  {trends.courseRates.map((course) => (
                    <tr key={`${course.academicTermId}-${course.courseCode}`} className={tableRow}>
                      <td className={tableCell}>
                        <span className="font-medium text-ink">{course.courseCode}</span>
                        <span className={cellSecondary}>{course.courseName}</span>
                      </td>
                      <td className={tableCell}>{course.termName}</td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        <span>{course.totalAttempts}</span>
                        <span className={cellSecondary}>
                          {course.passedCount} passed · {course.failedCount} failed
                        </span>
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        {formatRatePercent(
                          course.passRate,
                          course.passedCount,
                          course.totalAttempts,
                        )}
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        {course.failedCount > 0 ? (
                          <span className="font-medium text-red-800">
                            {formatRatePercent(
                              course.failRate,
                              course.failedCount,
                              course.totalAttempts,
                            )}
                          </span>
                        ) : (
                          formatRatePercent(
                            course.failRate,
                            course.failedCount,
                            course.totalAttempts,
                          )
                        )}
                      </td>
                      <td className={`${tableCell} ${tableNumeric}`}>
                        <span>
                          {formatRatePercent(
                            course.makeupRate,
                            course.makeupCount,
                            course.totalAttempts,
                          )}
                        </span>
                        {course.makeupCount > 0 && (
                          <span className={cellSecondary}>
                            {course.makeupPassCount}/{course.makeupCount} passed makeup
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </InsightsDisclosure>

        <InsightsDisclosure
          name="academic-trends"
          title="Credit-hour progress"
          summary={
            progressTotal
              ? `${trends.progress.buckets.find((bucket) => bucket.status === "on-track")?.studentCount ?? 0} on track · ${trends.progress.evaluatedStudentCount} evaluated`
              : "No progress records"
          }
        >
          <p className="text-sm text-muted">
            Completed credit hours compared with the hours expected for each student’s semester.
          </p>
          {progressTotal === 0 ? (
            <p className="py-2 text-sm text-muted">
              No credit-hour progress data for this selection.
            </p>
          ) : (
            <div className="space-y-4">
              <dl className="grid grid-cols-1 gap-3 border-b border-line pb-4 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Average completed hours</dt>
                  <dd className="mt-1 font-semibold text-ink tabular-nums">
                    {trends.progress.averageCompletedHours != null
                      ? `${trends.progress.averageCompletedHours.toFixed(1)} hrs`
                      : "No data"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Average expected hours</dt>
                  <dd className="mt-1 font-semibold text-ink tabular-nums">
                    {trends.progress.averageExpectedHours != null
                      ? `${trends.progress.averageExpectedHours.toFixed(1)} hrs`
                      : "No data"}
                  </dd>
                </div>
              </dl>

              <ul className="max-w-3xl space-y-3" aria-label="Progress distribution">
                {trends.progress.buckets.map((bucket) => {
                  const pct =
                    progressTotal > 0 ? Math.round((bucket.studentCount / progressTotal) * 100) : 0;
                  const tone = bucketTone[bucket.status];
                  return (
                    <li key={bucket.status} className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-sm">
                        <span className="font-medium text-ink">{bucket.label}</span>
                        <span className="text-xs text-muted tabular-nums">
                          {bucket.studentCount} {bucket.studentCount === 1 ? "student" : "students"}{" "}
                          ({pct}%)
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className="h-2 w-full overflow-hidden rounded-full bg-surface"
                      >
                        <div
                          className={`h-full rounded-full ${tone}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </InsightsDisclosure>

        <InsightsDisclosure
          name="academic-trends"
          title="Bachelor eligibility"
          summary={
            hasBachelorData
              ? `${trends.bachelorEligibility.eligibleCount} eligible · ${trends.bachelorEligibility.ineligibleCount} not yet eligible`
              : "No eligibility records"
          }
        >
          {!hasBachelorData ? (
            <p className="py-2 text-sm text-muted">
              No bachelor-eligibility records for this selection.
            </p>
          ) : (
            <dl className="divide-y divide-line text-sm">
              <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0">
                <dt className="text-muted">Evaluated students</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {trends.bachelorEligibility.evaluatedStudentCount}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">Eligible for bachelor project</dt>
                <dd>
                  <span className={`${badge.success} tabular-nums`}>
                    {trends.bachelorEligibility.eligibleCount}
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">Not yet eligible</dt>
                <dd>
                  <span
                    className={`${
                      trends.bachelorEligibility.ineligibleCount > 0 ? badge.warning : badge.neutral
                    } tabular-nums`}
                  >
                    {trends.bachelorEligibility.ineligibleCount}
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">Missing semester 1–6 courses</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {trends.bachelorEligibility.missingSem1To6Count}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">Missing English / RPW (AS 102 / RPW 401)</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {trends.bachelorEligibility.missingEnglishRpwCount}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">Failed-course limit exceeded</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {trends.bachelorEligibility.failedLimitExceededCount}
                </dd>
              </div>
              {trends.bachelorEligibility.notApplicableCount > 0 && (
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-muted">Not applicable (other or undeclared major)</dt>
                  <dd className="text-muted tabular-nums">
                    {trends.bachelorEligibility.notApplicableCount}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </InsightsDisclosure>

        <InsightsDisclosure
          name="academic-trends"
          title="Advising workflow"
          summary={`${trends.advising.advisingStudentCount} advising ${trends.advising.advisingStudentCount === 1 ? "student" : "students"}`}
        >
          {!hasAdvisingData ? (
            <p className="py-2 text-sm text-muted">No advising students in this selection.</p>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="min-w-0 space-y-2">
                <h3 className={subsectionHeading}>Advising reasons</h3>
                {trends.advising.reasonBreakdown.length === 0 ? (
                  <p className="text-sm text-muted">No recorded advising reasons.</p>
                ) : (
                  <ul className="divide-y divide-line text-sm">
                    {trends.advising.reasonBreakdown.map((item) => (
                      <li
                        key={item.reason}
                        className="flex items-start justify-between gap-3 py-2 first:pt-0"
                      >
                        <span className="min-w-0 text-ink">{humanize(item.reason)}</span>
                        <span className="shrink-0 font-semibold text-ink tabular-nums">
                          {item.count}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="min-w-0 space-y-2">
                <h3 className={subsectionHeading}>Workflow stages</h3>
                {trends.advising.workflowStatuses.length === 0 ? (
                  <p className="text-sm text-muted">No recorded workflow stages.</p>
                ) : (
                  <ul className="divide-y divide-line text-sm">
                    {trends.advising.workflowStatuses.map((item) => (
                      <li
                        key={item.status}
                        className="flex items-start justify-between gap-3 py-2 first:pt-0"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-ink">{humanize(item.status)}</div>
                          <div className="text-xs text-muted tabular-nums">
                            Avg time: {formatDurationHours(item.averageHoursInStatus)}
                          </div>
                        </div>
                        <span className="shrink-0 font-semibold text-ink tabular-nums">
                          {item.count}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="min-w-0 space-y-2">
                <h3 className={subsectionHeading}>Blocking steps</h3>
                {trends.advising.blockingSteps.length === 0 ? (
                  <p className="text-sm text-muted">No students currently blocked.</p>
                ) : (
                  <ul className="divide-y divide-line text-sm">
                    {trends.advising.blockingSteps.map((item) => (
                      <li
                        key={item.blockingStep}
                        className="flex items-start justify-between gap-3 py-2 first:pt-0"
                      >
                        <span className="min-w-0 text-ink">{item.blockingStep}</span>
                        <span className={`${badge.warning} shrink-0 tabular-nums`}>
                          {item.count}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </InsightsDisclosure>
      </div>
    </section>
  );
}
