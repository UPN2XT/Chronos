import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import { StudentDetailsDrawer } from "../accounts/components/StudentDetailsDrawer";
import { Dialog } from "../../shared/ui/Dialog";
import { humanize } from "../../shared/ui/labels";
import {
  contentPanel,
  fieldInput,
  filterGrid,
  glassButton,
  pageTitle,
  spinner,
} from "../../shared/ui/styles";
import { useInsightsTrends, type InsightsFilters, type InsightsTrendsResponse } from "./queries";
import { ExpandableSummaryList } from "./components/ExpandableSummaryList";
import { GroupAnalysisPanel } from "./components/GroupAnalysisPanel";
import { InsightsDisclosure } from "./components/InsightsDisclosure";
import { TrendsCharts } from "./components/TrendsCharts";

const STAFF_ROLES = new Set(["advisor", "coordinator", "administrator"]);

type KnownTermOption = InsightsTrendsResponse["filterOptions"]["terms"][number];

export function InsightsPage() {
  const account = useAccount();
  const role = account.data?.role;
  const isStaff = Boolean(role && STAFF_ROLES.has(role));

  const [major, setMajor] = useState("");
  const [semester, setSemester] = useState("");
  const [studentType, setStudentType] = useState<"" | "normal-student" | "advising-student">("");
  const [academicTermId, setAcademicTermId] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  const [knownMajors, setKnownMajors] = useState<string[]>([]);
  const [knownSemesters, setKnownSemesters] = useState<number[]>([]);
  const [knownTerms, setKnownTerms] = useState<KnownTermOption[]>([]);

  const filters: InsightsFilters = {
    ...(major ? { major } : {}),
    ...(semester ? { semester: Number(semester) } : {}),
    ...(studentType ? { studentType } : {}),
    ...(academicTermId ? { academicTermId } : {}),
  };

  const trends = useInsightsTrends(filters, isStaff);

  useEffect(() => {
    const options = trends.data?.filterOptions;
    if (!options) return;
    setKnownMajors((prev) => Array.from(new Set([...prev, ...options.majors])).sort());
    setKnownSemesters((prev) =>
      Array.from(new Set([...prev, ...options.semesters])).sort((a, b) => a - b),
    );
    setKnownTerms((prev) => {
      const byId = new Map<string, KnownTermOption>();
      for (const term of prev) byId.set(term.id, term);
      for (const term of options.terms) byId.set(term.id, term);
      return Array.from(byId.values());
    });
  }, [trends.data]);

  if (account.data && !isStaff) {
    return <Navigate to="/" replace />;
  }

  const hasActiveFilters = Boolean(major || semester || studentType || academicTermId);

  const clearFilters = () => {
    setMajor("");
    setSemester("");
    setStudentType("");
    setAcademicTermId("");
  };

  const scope = trends.data?.scope;
  const studentTypeOptions = trends.data?.filterOptions.studentTypes ?? [
    "normal-student",
    "advising-student",
  ];

  return (
    <div className="mx-auto w-full max-w-[1280px] min-w-0 space-y-4">
      <header className="space-y-3">
        <h1 className={pageTitle}>Academic insights</h1>

        {scope && (
          <p
            aria-label="Active scope summary"
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted"
          >
            <span className="font-medium text-ink">{scope.label}</span>
            <span>
              {scope.studentCount === scope.totalScopeStudentCount
                ? `${scope.studentCount} ${scope.studentCount === 1 ? "student" : "students"}`
                : `${scope.studentCount} of ${scope.totalScopeStudentCount} students`}
            </span>
            <span>
              {scope.termCount === 0
                ? "No recorded terms"
                : `${scope.termCount} ${scope.termCount === 1 ? "term" : "terms"}`}
            </span>
          </p>
        )}
      </header>

      <div className={contentPanel}>
        <InsightsDisclosure
          title="Filters"
          summary={
            [
              major,
              semester && `Semester ${semester}`,
              studentType && humanize(studentType),
              knownTerms.find((term) => term.id === academicTermId)?.name,
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        >
          <div className={filterGrid}>
            <div className="flex flex-col gap-1">
              <label htmlFor="insights-filter-major" className="text-xs font-medium text-muted">
                Major
              </label>
              <select
                id="insights-filter-major"
                value={major}
                onChange={(event) => setMajor(event.target.value)}
                className={fieldInput}
              >
                <option value="">All majors</option>
                {knownMajors.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="insights-filter-semester" className="text-xs font-medium text-muted">
                Semester
              </label>
              <select
                id="insights-filter-semester"
                value={semester}
                onChange={(event) => setSemester(event.target.value)}
                className={fieldInput}
              >
                <option value="">All semesters</option>
                {(knownSemesters.length > 0 ? knownSemesters : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).map(
                  (sem) => (
                    <option key={sem} value={String(sem)}>
                      Semester {sem}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="insights-filter-student-type"
                className="text-xs font-medium text-muted"
              >
                Student type
              </label>
              <select
                id="insights-filter-student-type"
                value={studentType}
                onChange={(event) =>
                  setStudentType(event.target.value as "" | "normal-student" | "advising-student")
                }
                className={fieldInput}
              >
                <option value="">All student types</option>
                {studentTypeOptions.map((type) => (
                  <option key={type} value={type}>
                    {humanize(type)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="insights-filter-term" className="text-xs font-medium text-muted">
                Academic term
              </label>
              <select
                id="insights-filter-term"
                value={academicTermId}
                onChange={(event) => setAcademicTermId(event.target.value)}
                className={fieldInput}
              >
                <option value="">All covered terms</option>
                {knownTerms.map((term) => (
                  <option key={term.id} value={term.id}>
                    {term.name} ({term.academicYear})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {hasActiveFilters && (
            <button type="button" onClick={clearFilters} className={glassButton}>
              Clear filters
            </button>
          )}
        </InsightsDisclosure>
      </div>

      {isStaff && (
        <GroupAnalysisPanel
          filters={filters}
          enabled={!trends.isPlaceholderData}
          studentCount={scope?.studentCount}
        />
      )}

      {(trends.isPending || trends.isPlaceholderData) && (
        <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted">
          <span aria-hidden="true" className={spinner} />
          {trends.isPlaceholderData ? "Updating academic insights…" : "Loading academic insights…"}
        </p>
      )}

      {trends.isError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <span>{trends.error.message}</span>
          <button type="button" className={glassButton} onClick={() => void trends.refetch()}>
            Retry
          </button>
        </div>
      )}

      {trends.data && (
        <div className="space-y-5" aria-busy={trends.isFetching} inert={trends.isPlaceholderData}>
          <ExpandableSummaryList
            key={JSON.stringify(filters)}
            summaries={trends.data.summaries}
            filters={filters}
            onSelectStudent={setSelectedStudentId}
          />

          <TrendsCharts trends={trends.data} />
        </div>
      )}

      {selectedStudentId && (
        <Dialog
          labelledBy="drawerStudentName"
          onClose={() => setSelectedStudentId(null)}
          className="max-w-xl"
          placement="drawer"
        >
          <StudentDetailsDrawer
            studentId={selectedStudentId}
            onClose={() => setSelectedStudentId(null)}
            embedded
          />
        </Dialog>
      )}
    </div>
  );
}
