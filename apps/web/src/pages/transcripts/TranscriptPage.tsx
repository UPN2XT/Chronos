import { Navigate, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import { useScheduleStudents } from "../../shared/api/schedules";
import { Icon } from "../../shared/ui/Icon";
import {
  useAttendedYears,
  useDownloadTranscriptPdf,
  useTranscript,
} from "../../shared/api/transcripts";
import { QueryState } from "../../shared/ui/QueryState";
import {
  cellSecondary,
  fieldInput,
  glassPanel,
  iconLift,
  pageTitle,
  primaryButton,
  spinner,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";

const seasons = ["winter", "spring", "summer"] as const;

export function TranscriptPage() {
  const account = useAccount();
  const role = account.data?.role;
  const own = role === "advising-student";
  const staff = role === "advisor" || role === "coordinator";
  const [params, setParams] = useSearchParams();
  const studentId = staff ? params.get("student") : null;
  const students = useScheduleStudents(staff);
  const years = useAttendedYears(studentId, own);
  const requestedYear = params.get("year");
  const selectedYear = years.data?.includes(requestedYear ?? "")
    ? requestedYear
    : (years.data?.[0] ?? null);
  const transcript = useTranscript(studentId, own, selectedYear);
  const download = useDownloadTranscriptPdf();

  if (!own && !staff) return <Navigate to="/" replace />;

  const update = (student: string | null, year: string | null) => {
    const next = new URLSearchParams();
    if (student) next.set("student", student);
    if (year) next.set("year", year);
    setParams(next);
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6">
      <h1 className={pageTitle}>Academic transcript</h1>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-4">
          {staff && (
            <div className="min-w-[220px]">
              <label htmlFor="transcript-student" className="mb-2 block text-sm font-semibold">
                Student
              </label>
              <select
                id="transcript-student"
                className={fieldInput}
                value={studentId ?? ""}
                onChange={(event) => update(event.target.value || null, null)}
              >
                <option value="">Select a student</option>
                {students.data?.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.fullName} · {student.studentId ?? "ID not recorded"}
                  </option>
                ))}
              </select>
              <QueryState
                pending={students.isPending}
                error={students.isError}
                retry={() => students.refetch()}
              />
            </div>
          )}
          {(own || studentId) && (
            <div className="min-w-[180px]">
              <label htmlFor="transcript-year" className="mb-2 block text-sm font-semibold">
                Academic year
              </label>
              <select
                id="transcript-year"
                className={fieldInput}
                value={selectedYear ?? ""}
                disabled={!years.data?.length}
                onChange={(event) => update(studentId, event.target.value)}
              >
                {!selectedYear && <option value="">No attended years recorded</option>}
                {years.data?.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {(own || studentId) && selectedYear && transcript.data && (
          <div>
            <button
              type="button"
              className={primaryButton}
              disabled={download.isPending}
              onClick={() => download.mutate({ studentId, own, academicYear: selectedYear })}
            >
              {download.isPending ? (
                <span aria-hidden="true" className={spinner} />
              ) : (
                <Icon name="download" className={iconLift} />
              )}
              <span>
                {download.isPending ? "Downloading PDF…" : "Download Official Transcript PDF"}
              </span>
            </button>
          </div>
        )}
      </div>
      {download.isError && (
        <p role="alert" className="text-xs text-red-700 motion-safe:animate-rise">
          {download.error.message}
        </p>
      )}

      {staff && !studentId && <p>Select a student to view their transcript.</p>}
      {(own || studentId) && (
        <QueryState pending={years.isPending} error={years.isError} retry={() => years.refetch()} />
      )}
      {years.data?.length === 0 && (
        <p role="status" className={`${glassPanel} p-5 text-sm`}>
          No attended academic years have been recorded for this student.
        </p>
      )}
      {selectedYear && (
        <QueryState
          pending={transcript.isPending}
          error={transcript.isError}
          retry={() => transcript.refetch()}
        />
      )}
      {transcript.isError && <p role="alert">{transcript.error.message}</p>}
      {transcript.data && (
        <div className="space-y-6">
          <p className="text-sm text-neutral-600">
            {transcript.data.student.fullName} ·{" "}
            {transcript.data.student.studentId ?? "ID not recorded"}
          </p>
          <p className="text-sm text-muted">
            Results are shown as recorded. No final course grade is calculated from makeup results.
          </p>
          {transcript.data.courses.length === 0 ? (
            <p role="status" className={`${glassPanel} p-5 text-sm`}>
              No academic results have been recorded for {transcript.data.academicYear}.
            </p>
          ) : (
            seasons.map((season) => {
              const courses = transcript.data.courses.filter(
                (course) => course.term.season === season,
              );
              if (courses.length === 0) return null;
              return (
                <section key={season} aria-label={`${season} results`} className="space-y-3">
                  <h2 className="text-lg font-semibold capitalize">{season}</h2>
                  <div className={`${glassPanel} ${tableWrap}`}>
                    <table className={table}>
                      <thead className={tableHead}>
                        <tr>
                          <th scope="col">Course</th>
                          <th scope="col">Attempt</th>
                          <th scope="col" className="text-right">
                            Result
                          </th>
                        </tr>
                      </thead>
                      {courses.map((course) => (
                        <tbody key={course.id} className={`${tableBody} border-t border-line/70`}>
                          <tr className={tableRow}>
                            <td className={tableCell}>
                              <span className="font-medium text-ink">
                                {course.courseCode} · {course.courseName}
                              </span>
                              <span className={cellSecondary}>
                                {course.term.name}
                                {course.creditHours == null
                                  ? ""
                                  : ` · ${course.creditHours} credit hours`}
                              </span>
                            </td>
                            <td className={`${tableCell} text-muted`}>
                              Original course-attempt result
                            </td>
                            <td className={`${tableCell} ${tableNumeric} text-ink`}>
                              {course.result ?? "—"}
                            </td>
                          </tr>
                          {course.makeups.map((makeup) => (
                            <tr key={makeup.attempt} className={tableRow}>
                              <td className={tableCell} />
                              <td className={`${tableCell} text-muted`}>
                                <span className="capitalize">{makeup.attempt} makeup result</span>
                                {" · Exam "}
                                {formatCairoDate(makeup.examinationDate, {
                                  dateStyle: "medium",
                                })}
                              </td>
                              <td className={`${tableCell} ${tableNumeric} text-ink`}>
                                {makeup.result}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      ))}
                    </table>
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
import { formatCairoDate } from "../../shared/ui/labels";
