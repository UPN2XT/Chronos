import { useId, useState } from "react";
import type { DestinationGroupSchedule } from "../../../shared/api/requests";
import { calendarDays } from "../../schedules/calendar";
import { CalendarGrid } from "../../schedules/components/CalendarGrid";
import { DayList } from "../../schedules/components/DayList";
import { Icon } from "../../../shared/ui/Icon";
import { interactivePanel, pressable, textLink } from "../../../shared/ui/styles";

export function DestinationGroupCard({
  group,
  selected = false,
  onSelectionChange,
  selectionDisabled = false,
}: {
  group: DestinationGroupSchedule;
  selected?: boolean;
  onSelectionChange?: (selected: boolean) => void;
  selectionDisabled?: boolean;
}) {
  const [viewMode, setViewMode] = useState<"components" | "calendar" | "dayList">("calendar");
  const [open, setOpen] = useState(false);
  const scheduleId = useId();
  const daysOff =
    group.daysOff
      .map((day) => calendarDays.find((entry) => entry.day === day)?.name)
      .filter(Boolean)
      .join(", ") || "—";
  return (
    <article
      aria-labelledby={`destination-group-heading-${group.groupNumber}`}
      className={`${interactivePanel} p-5 sm:p-6 ${selected ? "border-accent bg-wash/40 hover:border-accent" : ""}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            id={`destination-group-heading-${group.groupNumber}`}
            className="text-lg font-semibold"
          >
            Group {group.groupNumber}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {group.major} · Semester {group.semester} · {group.sessions.length} weekly sessions
          </p>
          <p className="mt-1 text-sm text-muted">
            Days off: {daysOff} · Matching courses: {group.courseCodes.join(", ") || "—"}
          </p>
        </div>
        {onSelectionChange && (
          <label
            className={`${pressable} inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold ${selected ? "border-accent bg-wash text-secondary" : "border-line bg-white hover:border-accent hover:bg-wash"}`}
          >
            <input
              checked={selected}
              disabled={selectionDisabled}
              onChange={(event) => onSelectionChange(event.target.checked)}
              type="checkbox"
              className="size-4 accent-accent"
            />{" "}
            Request this group
            {selected && (
              <Icon name="check" className="size-4 text-accent motion-safe:animate-pop-in" />
            )}
          </label>
        )}
      </header>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={scheduleId}
        onClick={() => setOpen((value) => !value)}
        className={`${textLink} group/toggle mt-3 min-h-11`}
      >
        {open ? "Hide weekly schedule" : "View weekly schedule"}
        <Icon
          name="chevronDown"
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={scheduleId} hidden={!open}>
        <div
          role="group"
          aria-label="Display mode"
          className="my-4 inline-flex flex-wrap gap-1 rounded-lg bg-surface p-1"
        >
          {(
            [
              ["calendar", "Weekly grid"],
              ["dayList", "Day list"],
              ["components", "By component"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={viewMode === mode}
              onClick={() => setViewMode(mode)}
              className={`${pressable} inline-flex min-h-11 cursor-pointer items-center rounded-md px-4 py-2 text-sm font-semibold transition-colors duration-150 ${viewMode === mode ? "bg-white text-ink shadow-glass" : "text-muted hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {viewMode === "components" && (
          <div className="space-y-4">
            {(["lecture", "tutorial", "lab"] as const).map((component) => {
              const sessions = group.sessions.filter((session) => session.component === component);
              return (
                <section key={component} aria-label={`${component} sessions`}>
                  <h3 className="text-sm font-semibold capitalize">
                    {component}s ({sessions.length})
                  </h3>
                  {sessions.length === 0 ? (
                    <p className="mt-2 text-sm text-muted">No {component} sessions scheduled.</p>
                  ) : (
                    <ul className="mt-2 grid gap-x-8 md:grid-cols-2 [&>li]:border-t [&>li]:border-line/70">
                      {sessions.map((session) => (
                        <li key={session.id} className="py-3 text-sm">
                          <p className="font-semibold">
                            {session.courseCode} · {session.courseName}
                          </p>
                          <p className="mt-1 text-muted">
                            {calendarDays.find((day) => day.day === session.day)?.name ??
                              `Day ${session.day}`}{" "}
                            · {session.startTime}–{session.endTime} · {session.room} · Group{" "}
                            {session.groupNumber} · Session {session.sessionNumber}
                          </p>
                          {session.instructor && (
                            <p className="mt-1 text-xs text-muted">{session.instructor}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
        {viewMode === "dayList" && <DayList sessions={group.sessions} embedded />}
        {viewMode === "calendar" && <CalendarGrid sessions={group.sessions} embedded />}
      </div>
    </article>
  );
}
