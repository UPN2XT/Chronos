import { useRef, useState, type FormEvent } from "react";
import type { StaffRoomPolicy } from "../../shared/api/staff-rooms";
import { QueryState } from "../../shared/ui/QueryState";
import {
  fieldInput,
  contentPanel,
  glassButton,
  pageIntro,
  pageTitle,
  primaryButton,
  spinner,
} from "../../shared/ui/styles";
import { useStaffRoomPolicy, useEditStaffRoomPolicy } from "./staff-queries";
import { StaffRoomsOnly } from "./components/StaffRoomsOnly";
import { RoomNavigation } from "./components/RoomNavigation";
import { StaffRoomError } from "./components/StaffRoomError";

export function RoomPolicyPage() {
  return (
    <StaffRoomsOnly>
      <PolicyContent />
    </StaffRoomsOnly>
  );
}
function PolicyContent() {
  const query = useStaffRoomPolicy();
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle}>Room booking limits</h1>
      </header>
      <RoomNavigation staff />
      <QueryState pending={query.isPending} error={query.isError} retry={() => query.refetch()} />
      {query.data && (
        <PolicyForm
          policy={query.data}
          reload={async () => {
            const result = await query.refetch();
            if (result.isError) throw result.error;
            return result.data!;
          }}
        />
      )}
    </div>
  );
}
function PolicyForm({
  policy,
  reload,
}: {
  policy: StaffRoomPolicy;
  reload: () => Promise<StaffRoomPolicy>;
}) {
  const [values, setValues] = useState({
      incrementMinutes: String(policy.incrementMinutes),
      maxDurationMinutes: String(policy.maxDurationMinutes),
      advanceDays: String(policy.advanceDays),
      maxUpcomingBookings: String(policy.maxUpcomingBookings),
    }),
    [revision, setRevision] = useState(policy.revision),
    [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState("");
  const busy = useRef(false),
    mutation = useEditStaffRoomPolicy();
  async function replace() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const latest = await reload();
      setValues({
        incrementMinutes: String(latest.incrementMinutes),
        maxDurationMinutes: String(latest.maxDurationMinutes),
        advanceDays: String(latest.advanceDays),
        maxUpcomingBookings: String(latest.maxUpcomingBookings),
      });
      setRevision(latest.revision);
      setNotice("Loaded the latest limits. Unsaved entries were replaced.");
    } catch (failure) {
      setError(failure);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setError(null);
    setNotice("");
    const body = {
      incrementMinutes: Number(values.incrementMinutes),
      maxDurationMinutes: Number(values.maxDurationMinutes),
      advanceDays: Number(values.advanceDays),
      maxUpcomingBookings: Number(values.maxUpcomingBookings),
      revision,
    };
    if (
      body.maxDurationMinutes < body.incrementMinutes ||
      body.maxDurationMinutes % body.incrementMinutes !== 0
    ) {
      setError("Maximum duration must be a positive multiple of the booking increment.");
      return;
    }
    busy.current = true;
    setPending(true);
    try {
      const saved = await mutation.mutateAsync(body);
      setRevision(saved.revision);
      setNotice("Booking limits saved. They apply to new bookings; existing reservations remain.");
    } catch (failure) {
      setError(failure);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className={`${contentPanel} max-w-3xl overflow-hidden`}
    >
      <p className="border-b border-line px-4 py-3 text-sm leading-relaxed text-muted sm:px-5">
        These limits apply to new student reservations. Opening hours, timetable conflicts and
        existing bookings are checked separately. Existing reservations are retained when limits
        change.
      </p>
      <fieldset disabled={pending} className="divide-y divide-line">
        <legend className="sr-only">Booking limits</legend>
        {(
          [
            [
              "incrementMinutes",
              "Booking increment",
              "Start and end times snap to this step.",
              "min",
              5,
              120,
            ],
            [
              "maxDurationMinutes",
              "Maximum duration",
              "The longest single booking.",
              "min",
              5,
              720,
            ],
            ["advanceDays", "Booking horizon", "How far ahead students can book.", "days", 1, 365],
            [
              "maxUpcomingBookings",
              "Upcoming bookings per student",
              "Pending hall requests count toward this.",
              "bookings",
              1,
              100,
            ],
          ] as const
        ).map(([key, label, help, unit, min, max]) => (
          <div
            key={key}
            className="grid gap-2 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:px-5"
          >
            <div className="min-w-0">
              <label htmlFor={`policy-${key}`} className="text-sm font-semibold text-ink">
                {label}
                {unit !== "bookings" && (
                  <span className="sr-only"> ({unit === "min" ? "minutes" : unit})</span>
                )}
              </label>
              <p id={`policy-${key}-help`} className="mt-0.5 text-sm text-muted">
                {help}
              </p>
            </div>
            <div className="relative flex items-center">
              <input
                id={`policy-${key}`}
                className={`${fieldInput} pr-20 tabular-nums`}
                type="number"
                min={min}
                max={max}
                step={1}
                required
                aria-describedby={`policy-${key}-help`}
                value={values[key]}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [key]: event.target.value }))
                }
              />
              <span
                className="pointer-events-none absolute right-3 text-sm text-muted"
                aria-hidden="true"
              >
                {unit}
              </span>
            </div>
          </div>
        ))}
      </fieldset>
      {(error || notice) && (
        <div className="space-y-2 border-t border-line px-4 py-3 sm:px-5">
          <StaffRoomError error={error} />
          {notice && (
            <p role="status" className="text-sm text-secondary">
              {notice}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-surface/60 px-4 py-3 sm:px-5">
        <button
          type="submit"
          className={`${primaryButton} aria-disabled:opacity-60`}
          aria-disabled={pending}
        >
          {pending && <span className={spinner} aria-hidden="true" />}
          {pending ? "Saving…" : "Save booking limits"}
        </button>
        <button
          type="button"
          className={glassButton}
          disabled={pending}
          onClick={() => void replace()}
          title="Replaces unsaved entries with the latest saved values"
        >
          Reload current limits
        </button>
      </div>
    </form>
  );
}
