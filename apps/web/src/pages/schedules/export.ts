import type { paths } from "../../shared/api/schema";
import { calendarDays } from "./calendar";

export type ProcessedSchedule =
  paths["/api/schedules/me/export"]["get"]["responses"][200]["content"]["application/json"];

export function orderedSessions(result: ProcessedSchedule) {
  const dayOrder = calendarDays.map(({ day }) => day);
  return [...result.schedule.sessions].sort(
    (a, b) =>
      dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day) ||
      a.startTime.localeCompare(b.startTime) ||
      a.courseCode.localeCompare(b.courseCode) ||
      a.component.localeCompare(b.component) ||
      a.id.localeCompare(b.id),
  );
}

export function dayName(day: number) {
  return calendarDays.find((entry) => entry.day === day)!.name;
}

function csvCell(value: string | number | null) {
  const text = String(value ?? "");
  // Quote delimiters and neutralize spreadsheet formulas in user-authored labels.
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function scheduleCsv(result: ProcessedSchedule) {
  const { student, schedule } = result;
  const rows = [
    ["Chronos", "Processed schedule"],
    ["Student", student.fullName, "Student ID", student.studentId],
    ["Term", schedule.term.name, "Academic year", schedule.term.academicYear],
    ["Timezone", schedule.term.timezone, "Revision", schedule.revision],
    ["Schedule group", schedule.groupNumber, "Updated (UTC)", schedule.updatedAt],
    ["Days off", schedule.daysOff.map(dayName).join(", ")],
    [],
    ["Day", "Start", "End", "Course code", "Course name", "Session", "Group", "Room", "Instructor"],
    ...orderedSessions(result).map((session) => [
      dayName(session.day),
      session.startTime,
      session.endTime,
      session.courseCode,
      session.courseName,
      `${session.component} ${session.sessionNumber}`,
      session.groupNumber,
      session.room,
      session.instructor,
    ]),
  ];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function downloadSchedule(result: ProcessedSchedule) {
  const blob = new Blob([scheduleCsv(result)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const identifier =
    `${result.student.studentId ?? "student"}-${result.schedule.term.name}`.replace(
      /[^a-zA-Z0-9-]/g,
      "-",
    );
  link.href = url;
  link.download = `chronos-schedule-${identifier}-r${result.schedule.revision}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
