import { useId, useState } from "react";
import type { useScheduleStudents } from "../../../shared/api/schedules";
import { Icon } from "../../../shared/ui/Icon";
import { Pagination, usePagedList } from "../../../shared/ui/Pagination";
import { QueryState } from "../../../shared/ui/QueryState";
import { humanize } from "../../../shared/ui/labels";
import {
  badge,
  fieldInput,
  glassButton,
  glassPanel,
  iconLean,
  iconLift,
  inputIcon,
  interactivePanel,
  pressable,
} from "../../../shared/ui/styles";

type StudentsQuery = ReturnType<typeof useScheduleStudents>;
type ScheduleStudent = NonNullable<StudentsQuery["data"]>[number];
type TypeFilter = "all" | ScheduleStudent["studentType"];

const typeFilterLabels: Record<TypeFilter, string> = {
  all: "All",
  "normal-student": "Normal",
  "advising-student": "Advising",
};

function matches(student: ScheduleStudent, query: string) {
  if (!query) return true;
  return (
    student.fullName.toLowerCase().includes(query) ||
    (student.studentId?.toLowerCase().includes(query) ?? false)
  );
}

/** Browsable, searchable list of the students whose timetable the viewer may open. */
export function ScheduleStudentBrowser({
  students,
  heading,
  onSelect,
}: {
  students: StudentsQuery;
  heading: string;
  onSelect: (studentId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const headingId = useId();
  const searchId = useId();
  const all = students.data ?? [];
  const query = search.trim().toLowerCase();
  const hasBothTypes =
    all.some((s) => s.studentType === "normal-student") &&
    all.some((s) => s.studentType === "advising-student");
  const activeType = hasBothTypes ? typeFilter : "all";
  const visible = all.filter(
    (student) =>
      (activeType === "all" || student.studentType === activeType) && matches(student, query),
  );
  const filtered = query !== "" || activeType !== "all";
  const { page, pagination } = usePagedList(visible, 24, `${query}|${activeType}`);

  return (
    <section className={`${glassPanel} p-4 sm:p-5`} aria-labelledby={headingId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-base font-semibold text-ink">
          {heading}
        </h2>
        {students.data && all.length > 0 && (
          <p role="status" aria-live="polite" className="text-xs text-muted tabular-nums">
            {filtered
              ? `Showing ${visible.length} of ${all.length} students`
              : `${all.length} ${all.length === 1 ? "student" : "students"}`}
          </p>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">Choose a student to open their weekly schedule.</p>

      {students.data && all.length > 0 && (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="group relative flex min-w-0 items-center sm:max-w-md sm:flex-1">
            <label htmlFor={searchId} className="sr-only">
              Search students by name or ID
            </label>
            <Icon name="search" className={inputIcon} />
            <input
              id={searchId}
              type="search"
              placeholder="Search by name or ID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className={`${fieldInput} pl-10`}
            />
          </div>
          {hasBothTypes && (
            <div
              role="group"
              aria-label="Student type"
              className="flex flex-wrap items-center gap-2"
            >
              {(["all", "normal-student", "advising-student"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={activeType === type}
                  onClick={() => setTypeFilter(type)}
                  className={`${pressable} min-h-11 cursor-pointer rounded-lg px-3.5 py-2 text-sm font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    activeType === type
                      ? "border border-accent bg-accent text-white"
                      : "border border-line bg-white text-ink hover:bg-wash"
                  }`}
                >
                  {typeFilterLabels[type]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-4">
        <QueryState
          pending={students.isPending}
          error={students.isError}
          retry={() => students.refetch()}
          pendingMessage="Loading students…"
          errorMessage="We couldn’t load the student list."
        />
      </div>
      {students.data && all.length === 0 && (
        <p className="text-sm text-muted">No students are available.</p>
      )}
      {students.data && all.length > 0 && visible.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm text-muted motion-safe:animate-fade-in">
          <p>No students match this search.</p>
          <button
            type="button"
            className={glassButton}
            onClick={() => {
              setSearch("");
              setTypeFilter("all");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {visible.length > 0 && (
        <ul
          aria-label={heading}
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3"
        >
          {page.map((student) => (
            <li key={student.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onSelect(student.id)}
                className={`${interactivePanel} flex min-h-11 w-full cursor-pointer items-center gap-3 p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:bg-wash`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold break-words text-ink">
                    {student.fullName}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span className="tabular-nums">{student.studentId ?? "ID not recorded"}</span>
                    <span
                      className={
                        student.studentType === "advising-student" ? badge.accent : badge.neutral
                      }
                    >
                      {humanize(student.studentType)}
                    </span>
                  </span>
                </span>
                <Icon name="arrow" className={`${iconLean} text-muted group-hover:text-accent`} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Pagination label="Student pages" {...pagination} />
    </section>
  );
}

/** Compact student switcher shown above an open timetable. */
export function ScheduleStudentSwitcher({
  students,
  label,
  studentId,
  onChange,
}: {
  students: StudentsQuery;
  label: string;
  studentId: string;
  onChange: (studentId: string | null) => void;
}) {
  return (
    <section className="mb-2 flex flex-wrap items-end gap-2" aria-label="Choose student">
      <div className="min-w-0 basis-full sm:max-w-md sm:flex-1">
        <label htmlFor="schedule-student" className="mb-1 block text-xs font-semibold">
          {label}
        </label>
        <select
          id="schedule-student"
          className={fieldInput}
          value={studentId}
          onChange={(event) => onChange(event.target.value || null)}
        >
          <option value="">Select a student</option>
          {students.data?.map((student) => (
            <option key={student.id} value={student.id}>
              {student.fullName} · {student.studentId ?? "ID not recorded"} ·{" "}
              {humanize(student.studentType)}
            </option>
          ))}
        </select>
      </div>
      <button type="button" className={`${glassButton} sm:self-end`} onClick={() => onChange(null)}>
        <Icon name="list" className={iconLift} />
        All students
      </button>
      {students.isError && (
        <div className="sm:self-center">
          <QueryState
            variant="compact"
            pending={false}
            error
            retry={() => students.refetch()}
            errorMessage="We couldn’t load the student list."
          />
        </div>
      )}
    </section>
  );
}
