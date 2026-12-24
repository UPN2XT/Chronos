import { useState } from "react";
import { flushSync } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router";
import { glassPanel, glassButton, eyebrow, pageTitle } from "../../shared/ui/styles";
import { Icon } from "../../shared/ui/Icon";
import { formatInstant, humanize } from "../../shared/ui/labels";
import { QueryState } from "../../shared/ui/QueryState";
import { fetchProcessedSchedule, useProcessedSchedule } from "./queries";
import { dayName, orderedSessions, type ProcessedSchedule } from "./export";

export function PrintableSchedule({ result }: { result: ProcessedSchedule }) {
  const { student, schedule } = result;
  return (
    <article
      className={`${glassPanel} p-6 sm:p-8 print:rounded-none print:border-0 print:bg-white print:bg-none print:p-0 print:shadow-none print:backdrop-blur-none`}
    >
      <header className="mb-6 space-y-2">
        <p className={eyebrow}>Chronos · Processed schedule</p>
        <h1 className={pageTitle}>{student.fullName}</h1>
        <p className="text-sm">
          Student ID: {student.studentId ?? "Not recorded"} · {humanize(student.studentType)}
        </p>
        <p className="text-sm font-semibold">
          {schedule.term.name} · {schedule.term.academicYear}
        </p>
        {schedule.groupNumber && <p className="text-sm">Schedule group: {schedule.groupNumber}</p>}
        <p className="text-xs text-muted">
          All weekly times are in {schedule.term.timezone}. Revision {schedule.revision}.
        </p>
      </header>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="mb-3 text-left text-sm font-semibold">
            Assigned weekly sessions
          </caption>
          <thead className="bg-white/70 print:bg-white">
            <tr>
              {["Day / time", "Course", "Session / group", "Room / instructor"].map((label) => (
                <th key={label} scope="col" className="border-b border-black/15 px-3 py-3">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orderedSessions(result).map((session) => (
              <tr key={session.id} className="break-inside-avoid">
                <td className="border-b border-black/10 px-3 py-3">
                  <p className="font-semibold">{dayName(session.day)}</p>
                  <p className="mt-1 whitespace-nowrap">
                    {session.startTime}–{session.endTime}
                  </p>
                </td>
                <td className="border-b border-black/10 px-3 py-3">
                  <p className="font-semibold">{session.courseCode}</p>
                  <p className="mt-1">{session.courseName}</p>
                </td>
                <td className="border-b border-black/10 px-3 py-3">
                  {humanize(session.component)} {session.sessionNumber}
                  <p className="mt-1">Group {session.groupNumber}</p>
                </td>
                <td className="border-b border-black/10 px-3 py-3">
                  {session.room}
                  <p className="mt-1">{session.instructor ?? "Instructor not recorded"}</p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="mt-5 space-y-2 text-xs text-muted">
        <p>
          Days off: {schedule.daysOff.length ? schedule.daysOff.map(dayName).join(", ") : "None"}
        </p>
        <p>Schedule updated {formatInstant(schedule.updatedAt)} · Africa/Cairo</p>
      </footer>
    </article>
  );
}

export function PrintSchedulePage() {
  const query = useProcessedSchedule();
  const [snapshot, setSnapshot] = useState<ProcessedSchedule | null>(null);
  const print = useMutation({
    mutationFn: fetchProcessedSchedule,
    onSuccess: (result) => {
      flushSync(() => setSnapshot(result));
      window.print();
    },
    onError: () => setSnapshot(null),
  });
  const result = print.isError || query.isError ? null : (snapshot ?? query.data);
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-8 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/timetable" className={glassButton}>
          <Icon name="arrow" />
          Back to timetable
        </Link>
        {result && (
          <button
            type="button"
            className={glassButton}
            disabled={print.isPending || query.isFetching}
            onClick={() => print.mutate()}
          >
            <Icon name="print" />
            {print.isPending ? "Checking schedule…" : "Print / Save PDF"}
          </button>
        )}
      </div>
      <div className="print:hidden">
        <QueryState pending={query.isPending} error={false} retry={() => query.refetch()} />
        {(query.isError || print.isError) && (
          <p role="alert" className="text-sm text-red-800">
            {print.error?.message ?? query.error?.message}
          </p>
        )}
        {query.isError && (
          <button type="button" className={`${glassButton} mt-3`} onClick={() => query.refetch()}>
            Reload processed schedule
          </button>
        )}
        {print.isError && (
          <button
            type="button"
            className={`${glassButton} mt-3`}
            onClick={() => {
              print.reset();
              void query.refetch();
            }}
          >
            Reload processed schedule
          </button>
        )}
        {result && (
          <p className="text-xs text-muted">
            Choose your printer or Save as PDF in the print dialog. Your current schedule is checked
            again before printing.
          </p>
        )}
      </div>
      {result && <PrintableSchedule result={result} />}
    </main>
  );
}
