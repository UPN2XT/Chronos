import { Navigate } from "react-router";
import { StudentDetailsDrawer } from "../accounts/components/StudentDetailsDrawer";
import { useEffect, useState } from "react";
import { useAccount } from "../accounts/session";
import { useAdvisingStudentFilterOptions, useAdvisingStudents } from "./queries";
import {
  advisorFilterChoices,
  hasAdvisingStudentFilters,
  type AdvisingStudentFilters,
} from "./advising-student-filters";
import { humanize, formatInstant } from "../../shared/ui/labels";
import {
  badge,
  cellSecondary,
  fieldInput,
  glassPanel,
  inputIcon,
  pageSubtitle,
  pageTitle,
  pressable,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";
import { Icon } from "../../shared/ui/Icon";
import { Dialog } from "../../shared/ui/Dialog";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";

const filterSelect = fieldInput;
const filterLabel = "text-xs font-medium text-muted";

export function AdvisingStudentsPage() {
  const account = useAccount();
  const canViewAdvisingStudents = account.data?.role === "advisor";

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [filters, setFilters] = useState<AdvisingStudentFilters>({});

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchTerm(searchTerm.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [searchTerm]);

  const students = useAdvisingStudents(debouncedSearchTerm, filters, canViewAdvisingStudents);
  const filterOptions = useAdvisingStudentFilterOptions(canViewAdvisingStudents);
  const filtered = hasAdvisingStudentFilters(filters);
  const { page, pagination } = usePagedList(
    students.data ?? [],
    25,
    JSON.stringify([debouncedSearchTerm, filters]),
  );
  const setFilter = <K extends keyof AdvisingStudentFilters>(
    key: K,
    value: AdvisingStudentFilters[K] | "",
  ) => setFilters((current) => ({ ...current, [key]: value || undefined }));

  if (!canViewAdvisingStudents) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="w-full min-w-0 space-y-4">
      <header className="w-full">
        <h1 className={pageTitle}>Advising students</h1>
        <p className={pageSubtitle}>
          Open a student to build their schedule, review preferences or start a request.
        </p>
      </header>

      {/* Selected student's academic and advising details */}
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

      <FilterBar
        label="Filter advising students"
        search={
          <>
            <label className="sr-only" htmlFor="advising-student-search">
              Search advising students
            </label>

            <div className="group relative flex min-w-0 items-center">
              <span className={`${inputIcon} left-3.5`}>
                <Icon name="search" />
              </span>
              <input
                autoComplete="off"
                className={`${fieldInput} pl-11`}
                id="advising-student-search"
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Student ID, name or email"
                type="search"
                value={searchTerm}
              />
            </div>
          </>
        }
        activeCount={Object.values(filters).filter(Boolean).length}
        onClear={() => setFilters({})}
        status={
          students.data
            ? students.data.length === 1
              ? "1 student"
              : `${students.data.length} students`
            : ""
        }
      >
        <div className="flex flex-col gap-1">
          <label className={filterLabel} htmlFor="advising-filter-advisor">
            Advisor
          </label>
          <select
            className={filterSelect}
            id="advising-filter-advisor"
            onChange={(event) => setFilter("assignedAdvisorId", event.target.value)}
            value={filters.assignedAdvisorId ?? ""}
          >
            <option value="">All Advisors</option>
            {advisorFilterChoices(filterOptions.data?.advisors ?? [], account.data?.id).map(
              (advisor) => (
                <option key={advisor.value} value={advisor.value}>
                  {advisor.label}
                </option>
              ),
            )}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className={filterLabel} htmlFor="advising-filter-major">
            Major
          </label>
          <select
            className={filterSelect}
            id="advising-filter-major"
            onChange={(event) => setFilter("major", event.target.value)}
            value={filters.major ?? ""}
          >
            <option value="">All Majors</option>
            {filterOptions.data?.majors.map((major) => (
              <option key={major} value={major}>
                {major}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className={filterLabel} htmlFor="advising-filter-reason">
            Advising Reason
          </label>
          <select
            className={filterSelect}
            id="advising-filter-reason"
            onChange={(event) =>
              setFilter(
                "advisingReason",
                event.target.value as AdvisingStudentFilters["advisingReason"],
              )
            }
            value={filters.advisingReason ?? ""}
          >
            <option value="">All Reasons</option>
            {filterOptions.data?.advisingReasons.map((reason) => (
              <option key={reason} value={reason}>
                {humanize(reason)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className={filterLabel} htmlFor="advising-filter-status">
            Schedule Status
          </label>
          <select
            className={filterSelect}
            id="advising-filter-status"
            onChange={(event) =>
              setFilter(
                "scheduleStatus",
                event.target.value as AdvisingStudentFilters["scheduleStatus"],
              )
            }
            value={filters.scheduleStatus ?? ""}
          >
            <option value="">All Statuses</option>
            {filterOptions.data?.scheduleStatuses.map((status) => (
              <option key={status} value={status}>
                {humanize(status)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className={filterLabel} htmlFor="advising-filter-request">
            Pending Request Type
          </label>
          <select
            className={filterSelect}
            id="advising-filter-request"
            onChange={(event) =>
              setFilter(
                "pendingRequestType",
                event.target.value as AdvisingStudentFilters["pendingRequestType"],
              )
            }
            value={filters.pendingRequestType ?? ""}
          >
            <option value="">All Students</option>
            {filterOptions.data?.pendingRequestTypes.map((type) => (
              <option key={type} value={type}>
                {humanize(type)}
              </option>
            ))}
          </select>
        </div>
        {filterOptions.isError && (
          <p className="text-xs text-red-700" role="alert">
            {filterOptions.error.message}
          </p>
        )}
      </FilterBar>

      {students.isPending && <p className="w-full">Loading advising students…</p>}

      {students.isError && (
        <div role="alert" className="w-full rounded-xl bg-red-50 p-4 text-red-700">
          {students.error.message}
          <button
            type="button"
            className="ml-3 font-semibold underline"
            onClick={() => students.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {students.data && (
        <section className={`${glassPanel} overflow-hidden`}>
          <h2 className="sr-only">
            {debouncedSearchTerm
              ? "Search results"
              : filtered
                ? "Filtered advising students"
                : "All advising students"}
          </h2>

          {students.data.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-muted">
              {debouncedSearchTerm && filtered
                ? "No advising students match your search and the selected filters."
                : debouncedSearchTerm
                  ? "No advising students match your search."
                  : filtered
                    ? "No advising students match the selected filters."
                    : "No advising students are available."}
            </p>
          ) : (
            <div className={tableWrap}>
              <table className={table}>
                <thead className={tableHead}>
                  <tr>
                    <th scope="col">Student</th>
                    <th scope="col">Student ID</th>
                    <th scope="col">Advisor</th>
                    <th scope="col">Schedule status</th>
                    <th scope="col">Last update</th>
                  </tr>
                </thead>

                <tbody className={tableBody}>
                  {page.map((student) => (
                    <tr key={student.id} className={tableRow}>
                      <td className={tableCell}>
                        {/* Select student to open advising details */}
                        <button
                          type="button"
                          onClick={() => setSelectedStudentId(student.id)}
                          className={`${pressable} cursor-pointer rounded font-semibold text-secondary underline decoration-transparent underline-offset-4 hover:text-ink hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`}
                          aria-label={`View advising details for ${student.fullName}`}
                        >
                          {student.fullName}
                        </button>
                        <span className={cellSecondary}>{student.email}</span>
                      </td>

                      <td className={`${tableCell} text-ink`}>
                        {student.studentId ?? <span className="text-muted">—</span>}
                      </td>

                      <td className={`${tableCell} text-ink`}>
                        {student.assignedAdvisor ? (
                          student.assignedAdvisor.fullName
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>

                      <td className={tableCell}>
                        <span className={badge.accent}>{humanize(student.schedule.status)}</span>
                        {student.schedule.blockingStep && (
                          <span className={cellSecondary}>
                            Blocked by: {student.schedule.blockingStep}
                          </span>
                        )}
                      </td>

                      <td className={`${tableCell} text-muted`}>
                        {student.schedule.updatedAt
                          ? formatInstant(student.schedule.updatedAt)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            label="Student pages"
            className="border-t border-line px-4 py-3"
            {...pagination}
          />
        </section>
      )}
    </div>
  );
}
