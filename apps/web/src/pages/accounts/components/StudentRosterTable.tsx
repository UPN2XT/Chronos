import type { paths } from "../../../shared/api/schema";
import { humanize, formatInstant } from "../../../shared/ui/labels";
import {
  badge,
  cellSecondary,
  pressable,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableRow,
  tableRowSelected,
  tableWrap,
} from "../../../shared/ui/styles";
type Students =
  paths["/api/accounts/students"]["get"]["responses"][200]["content"]["application/json"];
type Student = Students[number];

const nameLink =
  "inline-flex min-h-11 items-center rounded text-left font-semibold text-secondary underline decoration-transparent underline-offset-4 transition-colors duration-150 hover:text-ink hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const Dash = () => <span className="text-muted">—</span>;

function program(student: Student) {
  return `${student.major || "Undeclared"} · ${
    student.currentSemester ? `Semester ${student.currentSemester}` : "No semester"
  }`;
}

function Flags({ student }: { student: Student }) {
  if (student.accountStatus !== "inactive" && student.academicStanding !== "probation") return null;
  return (
    <>
      {student.accountStatus === "inactive" && <span className={badge.neutral}>Inactive</span>}
      {student.academicStanding === "probation" && <span className={badge.warning}>Probation</span>}
    </>
  );
}

export function StudentRosterTable({
  students,
  selectedStudentId,
  onSelect,
}: {
  students: Students;
  selectedStudentId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      <div className="divide-y divide-line wrap-anywhere md:hidden">
        {students.map((student) => {
          const isSelected = selectedStudentId === student.id;
          return (
            <div
              key={student.id}
              className={`p-4 ${isSelected ? "bg-wash" : "bg-white"} transition-colors duration-150`}
            >
              <button
                type="button"
                onClick={() => onSelect(student.id)}
                aria-pressed={isSelected}
                aria-label={`View details for ${student.fullName}`}
                className={nameLink}
              >
                {student.fullName}
              </button>
              <p className={cellSecondary}>{student.email}</p>
              <p className={cellSecondary}>
                {student.studentId || "No ID"} · {program(student)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className={badge.accent}>{humanize(student.schedule.status)}</span>
                <Flags student={student} />
              </div>
            </div>
          );
        })}
      </div>
      <div
        role="region"
        aria-label="Student records table, scroll horizontally for more columns"
        tabIndex={0}
        className={`${tableWrap} hidden rounded-xl md:block`}
      >
        <table className={`${table} min-w-[900px] [&_td]:wrap-anywhere`}>
          <thead className={tableHead}>
            <tr>
              <th scope="col">Student</th>
              <th scope="col">ID &amp; type</th>
              <th scope="col">Program</th>
              <th scope="col">Advisor</th>
              <th scope="col">Schedule status</th>
              <th scope="col">Last update</th>
            </tr>
          </thead>
          <tbody className={tableBody}>
            {students.map((student) => {
              const isSelected = selectedStudentId === student.id;
              return (
                <tr key={student.id} className={isSelected ? tableRowSelected : tableRow}>
                  <td className={tableCell}>
                    <button
                      type="button"
                      onClick={() => onSelect(student.id)}
                      aria-pressed={isSelected}
                      aria-label={`View details for ${student.fullName}`}
                      className={`${nameLink} ${pressable} !min-h-6`}
                    >
                      {student.fullName}
                    </button>
                    <span className={cellSecondary}>{student.email}</span>
                  </td>
                  <td className={tableCell}>
                    <span className="text-ink">{student.studentId || <Dash />}</span>
                    <span className={`${cellSecondary} whitespace-nowrap`}>
                      {humanize(student.studentType)}
                    </span>
                  </td>
                  <td className={tableCell}>
                    <span className="text-ink">{student.major || "Undeclared"}</span>
                    <span className={`${cellSecondary} flex flex-wrap items-center gap-1.5`}>
                      {student.currentSemester ? `Semester ${student.currentSemester}` : "—"}
                      <Flags student={student} />
                    </span>
                  </td>
                  <td className={`${tableCell} text-ink`}>
                    {student.assignedAdvisor ? student.assignedAdvisor.fullName : <Dash />}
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
                    {student.schedule.updatedAt ? (
                      formatInstant(student.schedule.updatedAt)
                    ) : (
                      <Dash />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
