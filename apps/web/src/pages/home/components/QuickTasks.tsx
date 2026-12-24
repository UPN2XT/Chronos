import { Link } from "react-router";
import { Icon } from "../../../shared/ui/Icon";
import type { HomeRole } from "../home-work";

type Task = readonly [label: string, to: string, icon: Parameters<typeof Icon>[0]["name"]];

/** The tasks each role comes to Chronos for, named as actions rather than page titles. */
const tasks: Record<HomeRole, readonly Task[]> = {
  "normal-student": [
    ["See my timetable", "/timetable", "calendar"],
    ["Swap my group", "/requests", "swap"],
    ["Book a study room", "/rooms", "location"],
    ["Check my registered courses", "/schedule", "list"],
  ],
  "advising-student": [
    ["Set my scheduling preferences", "/scheduling-preferences", "sliders"],
    ["Request a slot change", "/schedule", "swap"],
    ["Pay for extra hours", "/wallet", "wallet"],
    ["Book a study room", "/rooms", "location"],
  ],
  advisor: [
    ["Build a student's schedule", "/advising", "calendar"],
    ["Review slot changes", "/slot-change-requests", "swap"],
    ["Prepare a graduation plan", "/graduation-plans", "file"],
    ["Spot students at risk", "/insights", "sparkles"],
  ],
  coordinator: [
    ["Review slot changes", "/slot-change-requests", "swap"],
    ["Decide extra hours", "/extra-hours", "clock"],
    ["Review graduation plans", "/graduation-plans", "file"],
    ["Assign schedule groups", "/schedule-templates", "layers"],
  ],
  administrator: [
    ["Set up a term", "/terms", "calendar"],
    ["Create or publish offerings", "/offerings", "layers"],
    ["Import courses", "/courses", "upload"],
    ["Manage rooms", "/room-management", "location"],
  ],
};

export function QuickTasks({ role }: { role: HomeRole }) {
  return (
    <nav aria-label="Common tasks" className="mb-6">
      <ul className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
        {tasks[role].map(([label, to, icon]) => (
          <li key={label}>
            <Link
              to={to}
              className="group flex h-full min-h-16 items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm font-semibold text-ink transition-[border-color,background-color] duration-150 ease-out hover:border-accent/60 hover:bg-wash"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-wash text-secondary transition-colors duration-150 group-hover:bg-white">
                <Icon name={icon} className="size-[18px]" />
              </span>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
