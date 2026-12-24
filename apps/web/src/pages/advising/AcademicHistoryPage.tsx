import { Link, Navigate, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import {
  cellSecondary,
  glassButton,
  glassPanel,
  iconLean,
  pageTitle,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";
import { humanize } from "../../shared/ui/labels";
import { CountUp } from "../../shared/ui/CountUp";
import { Icon } from "../../shared/ui/Icon";
import { useAcademicHistory } from "./queries";

function CourseTable({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`${glassPanel} overflow-hidden`}>
      <h2 className="border-b border-line px-4 py-3.5 text-base font-semibold text-ink">{title}</h2>
      <div className={tableWrap}>{children}</div>
    </section>
  );
}

export function AcademicHistoryPage() {
  const account = useAccount();
  const [params] = useSearchParams();
  const selectedStudentId = params.get("student");
  const role = account.data?.role;
  const historyStudentId =
    role === "advising-student" ? (account.data?.id ?? null) : selectedStudentId?.trim() || null;
  const history = useAcademicHistory(historyStudentId);

  if (account.data && !["advising-student", "advisor", "coordinator"].includes(account.data.role)) {
    return <Navigate to="/" replace />;
  }
  if (role !== "advising-student" && !selectedStudentId) {
    return <Navigate to={role === "advisor" ? "/advising" : "/roster"} replace />;
  }

  if (history.isPending) return <p className="mx-auto max-w-[1280px]">Loading academic history…</p>;
  if (history.isError || !history.data) {
    return (
      <div className="mx-auto max-w-[1280px] rounded-xl bg-red-50 p-5 text-sm font-medium text-red-700">
        {history.error?.message ?? "Academic history is unavailable."}
        <button
          type="button"
          className="ml-3 font-semibold underline"
          onClick={() => history.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }

  const { student, completedCourses, currentCourses, remainingCourses } = history.data;
  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className={pageTitle}>Academic history</h1>
        {(role === "advisor" || role === "coordinator") && (
          <Link
            className={glassButton}
            to={`/graduation-plan?student=${encodeURIComponent(student.id)}`}
          >
            Graduation plan
            <Icon name="arrow" className={iconLean} />
          </Link>
        )}
      </div>

      <section className={`${glassPanel} grid gap-5 p-6 md:grid-cols-[1.5fr_repeat(4,1fr)]`}>
        <div>
          <h2 className="text-xl font-bold text-ink">{student.fullName}</h2>
          <p className="mt-1 text-sm text-muted">Student ID: {student.studentId}</p>
          <p className="mt-3 text-sm text-muted">
            Advisor:{" "}
            <span className="font-semibold text-ink">
              {student.advisor?.fullName ?? "Unassigned"}
            </span>
            {student.advisor && ` · ${student.advisor.email}`}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Major</p>
          <p className="mt-1 font-semibold text-ink">{student.major ?? "Undeclared"}</p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">GPA</p>
          <p className="mt-1 font-semibold text-ink">{student.gpa?.toFixed(2) ?? "—"}</p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Completed hours</p>
          <p className="mt-1 font-semibold text-ink tabular-nums">
            <CountUp value={student.completedHours} />
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Current semester</p>
          <p className="mt-1 font-semibold text-ink">Semester {student.currentSemester}</p>
        </div>
      </section>

      <CourseTable title="Completed courses">
        <table className={table}>
          <thead className={tableHead}>
            <tr>
              <th className={tableCell}>Course</th>
              <th className={tableCell}>Credit hours</th>
              <th className={tableCell}>Grade</th>
            </tr>
          </thead>
          <tbody className={tableBody}>
            {completedCourses.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-7 text-sm text-muted">
                  No completed courses have been recorded.
                </td>
              </tr>
            ) : (
              completedCourses.map((course) => (
                <tr key={course.code} className={tableRow}>
                  <td className={tableCell}>
                    <span className="font-medium text-ink">{course.name}</span>
                    <span className={cellSecondary}>{course.code}</span>
                  </td>
                  <td className={tableCell}>{course.creditHours ?? "—"}</td>
                  <td className={`${tableCell} ${tableNumeric} font-semibold text-ink`}>
                    {course.grade}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CourseTable>

      <CourseTable title="Current courses">
        <table className={table}>
          <thead className={tableHead}>
            <tr>
              <th className={tableCell}>Course</th>
              <th className={tableCell}>Credit hours</th>
            </tr>
          </thead>
          <tbody className={tableBody}>
            {currentCourses.length === 0 ? (
              <tr>
                <td colSpan={2} className="px-4 py-7 text-sm text-muted">
                  No current courses are assigned.
                </td>
              </tr>
            ) : (
              currentCourses.map((course) => (
                <tr key={course.code} className={tableRow}>
                  <td className={tableCell}>
                    <span className="font-medium text-ink">{course.name}</span>
                    <span className={cellSecondary}>{course.code}</span>
                  </td>
                  <td className={tableCell}>{course.creditHours ?? "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CourseTable>

      <CourseTable title="Remaining courses">
        <table className={table}>
          <thead className={tableHead}>
            <tr>
              <th className={tableCell}>Course</th>
              <th className={tableCell}>Credit hours</th>
              <th className={tableCell}>Prerequisites</th>
              <th className={tableCell}>Offering season</th>
            </tr>
          </thead>
          <tbody className={tableBody}>
            {remainingCourses.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-7 text-sm text-muted">
                  No remaining courses were found for this major.
                </td>
              </tr>
            ) : (
              remainingCourses.map((course) => (
                <tr key={course.code} className={tableRow}>
                  <td className={tableCell}>
                    <span className="font-medium text-ink">{course.name}</span>
                    <span className={cellSecondary}>{course.code}</span>
                  </td>
                  <td className={tableCell}>{course.creditHours ?? "—"}</td>
                  <td className={tableCell}>
                    {course.prerequisites.length ? course.prerequisites.join(", ") : "—"}
                  </td>
                  <td className={tableCell}>{course.offeringSeasons.map(humanize).join(", ")}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CourseTable>
    </div>
  );
}
