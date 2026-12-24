import { Link } from "react-router";
import { titleFor } from "../../../app/RouteMetadata";
import { workspaceNavigation } from "../../../app/WorkspaceLayout";
import { Icon } from "../../../shared/ui/Icon";
import {
  useRecentPlaces,
  useRecentStudents,
  type RecentPlace,
  type RecentStudent,
} from "../../../shared/recent-students";
import { glassPanel, iconLean } from "../../../shared/ui/styles";
import { formatCairoDate, humanize } from "../../../shared/ui/labels";
import type { HomeRole } from "../home-work";

type IconName = Parameters<typeof Icon>[0]["name"];
type Destination = { label: string; to: string; icon: IconName };

/** Record-level pages for one student, limited to what the role may open. */
export function studentDestinations(
  student: Pick<RecentStudent, "id" | "studentType">,
  role: HomeRole,
): Destination[] {
  if (role === "normal-student" || role === "advising-student") return [];
  const id = encodeURIComponent(student.id);
  const advising = student.studentType === "advising-student";
  const list: Destination[] = [
    { label: "Timetable", to: `/timetable?student=${id}`, icon: "calendar" },
  ];
  if (advising && (role === "advisor" || role === "coordinator"))
    list.push(
      { label: "Graduation plan", to: `/graduation-plan?student=${id}`, icon: "file" },
      { label: "Transcript", to: `/transcript?student=${id}`, icon: "file" },
      { label: "Academic history", to: `/academic-history?student=${id}`, icon: "book" },
    );
  if (advising && (role === "coordinator" || role === "administrator"))
    list.push({
      label: "Schedule activity",
      to: `/schedule-history?studentUserId=${id}`,
      icon: "clock",
    });
  return list;
}

const shortDate = (value: string) =>
  formatCairoDate(`${value}T12:00:00Z`, { day: "numeric", month: "short" });

/** Turns a visited place into a title and readable filter summary. */
export function describePlace(
  place: RecentPlace,
  role: HomeRole,
  students: ReadonlyMap<string, RecentStudent>,
) {
  const [pathname = "/", query = ""] = place.path.split("?");
  const params = new URLSearchParams(query);
  const student = place.studentUserId ? students.get(place.studentUserId) : undefined;
  const studentLabel = student
    ? `${student.fullName}${student.studentId ? ` (${student.studentId})` : ""}`
    : place.studentUserId
      ? "Selected student"
      : null;
  const details: string[] = [];
  if (place.kind === "details") {
    return {
      title: studentLabel ?? "Student details",
      details: [`Details opened from ${titleFor(pathname)}`],
      to: pathname,
      icon: "person" as IconName,
      student,
    };
  }
  if (studentLabel) details.push(studentLabel);
  const from = params.get("from");
  const to = params.get("to");
  if (from && to)
    details.push(from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);
  else if (from) details.push(`From ${shortDate(from)}`);
  else if (to) details.push(`Until ${shortDate(to)}`);
  for (const [key, value] of params) {
    if (!value || ["student", "studentUserId", "from", "to", "returnTo"].includes(key)) continue;
    if (key === "action") details.push(humanize(value));
    else if (key === "search") details.push(`“${value}”`);
    else if (key === "year") details.push(`Year ${value}`);
    else details.push(`${humanize(key)}: ${value}`);
  }
  const navigation = workspaceNavigation(role).find((item) => item.to === pathname);
  return {
    title: titleFor(pathname),
    details,
    to: place.path,
    icon: (navigation?.icon ?? "file") as IconName,
    student,
  };
}

function when(value: string, now: Date) {
  const day = (date: Date | string) => formatCairoDate(date, { dateStyle: "short" });
  return day(value) === day(now)
    ? formatCairoDate(value, { hour: "2-digit", minute: "2-digit" })
    : formatCairoDate(value, { day: "numeric", month: "short" });
}

export function RecentWork({ role, userId, now }: { role: HomeRole; userId: string; now: Date }) {
  const places = useRecentPlaces(userId);
  const students = new Map(useRecentStudents(userId).map((student) => [student.id, student]));
  const entries = places.slice(0, 5).map((place) => ({
    place,
    ...describePlace(place, role, students),
  }));
  if (entries.length === 0) return null;
  return (
    <section className={`${glassPanel} p-5 sm:p-6`} aria-labelledby="recent-work-title">
      <h2 id="recent-work-title" className="text-lg font-semibold">
        Pick up where you left off
      </h2>
      <ul className="mt-3 divide-y divide-line border-t border-line">
        {entries.map(({ place, title, details, to, icon, student }) => {
          const records = student
            ? studentDestinations(student, role).filter((destination) => destination.to !== to)
            : [];
          return (
            <li key={`${place.kind ?? "page"}|${place.path}|${place.viewedAt}`} className="py-1">
              <Link
                to={to}
                className="group -mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 transition-[background-color] duration-150 ease-out hover:bg-wash focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-wash text-secondary transition-colors duration-150 group-hover:bg-white">
                  <Icon name={icon} className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink wrap-anywhere">
                    {title}
                  </span>
                  {details.length > 0 && (
                    <span className="mt-0.5 block text-xs text-muted wrap-anywhere">
                      {details.join(" · ")}
                    </span>
                  )}
                </span>
                <time
                  dateTime={place.viewedAt}
                  className="shrink-0 text-xs text-muted tabular-nums"
                >
                  {when(place.viewedAt, now)}
                </time>
                <Icon name="arrow" className={`${iconLean} size-4 shrink-0 text-muted`} />
              </Link>
              {records.length > 0 && (
                <ul
                  className="mb-2 ml-12 flex flex-wrap gap-1.5"
                  aria-label={`Other records for ${student?.fullName ?? "this student"}`}
                >
                  {records.map((destination) => (
                    <li key={destination.to}>
                      <Link
                        to={destination.to}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line bg-white px-2.5 text-xs font-semibold text-ink transition-[background-color,border-color,color,transform] duration-150 ease-out hover:border-accent/50 hover:bg-wash hover:text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.97] motion-reduce:transition-none pointer-coarse:min-h-11"
                      >
                        <Icon name={destination.icon} className="size-3.5 text-secondary" />
                        {destination.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
