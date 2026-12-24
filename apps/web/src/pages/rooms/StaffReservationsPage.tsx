import { useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import type { StaffReservation, StaffReservationFilters } from "../../shared/api/staff-rooms";
import { QueryState } from "../../shared/ui/QueryState";
import { EmptyState } from "../../shared/ui/EmptyState";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  contentPanel,
  detailLabel,
  fieldInput,
  glassButton,
  iconButton,
  pageIntro,
  pageTitle,
  primaryButton,
} from "../../shared/ui/styles";
import {
  useCancelStaffReservation,
  useStaffReservations,
  useStaffReservationMonth,
} from "./staff-queries";
import { StaffRoomsOnly } from "./components/StaffRoomsOnly";
import { RoomNavigation } from "./components/RoomNavigation";
import { RoomMonthCalendar } from "./components/RoomMonthCalendar";
import { calendarDateLabel, monthCells, reservationsOnDate } from "./month";
import { StaffRoomPicker } from "./components/StaffRoomPicker";
import { StaffReasonDialog } from "./components/StaffReasonDialog";
import { Pagination } from "../../shared/ui/Pagination";
import {
  cairoDate,
  validDate,
  roomDate,
  roomDateTimeRange,
  roomSlotTime,
  roomTime,
  useRoomNow,
  reservationStatus,
  canCancelReservation,
} from "./time";

export function StaffReservationsPage() {
  return (
    <StaffRoomsOnly>
      <ReservationsContent />
    </StaffRoomsOnly>
  );
}
function ReservationsContent() {
  const now = useRoomNow(),
    today = cairoDate(now);
  const [date, setDate] = useState(today);
  const [params, setParams] = useSearchParams(),
    target = params.get("reservation"),
    validTarget = target && /^[a-f\d]{24}$/i.test(target) ? target : null;
  const [roomId, setRoomId] = useState(""),
    [status, setStatus] = useState<NonNullable<StaffReservationFilters["status"]>>("upcoming"),
    [dateFrom, setDateFrom] = useState(""),
    [dateTo, setDateTo] = useState(""),
    [offset, setOffset] = useState(0),
    [filters, setFilters] = useState<StaffReservationFilters>({ status: "upcoming" }),
    [selected, setSelected] = useState<StaffReservation | null>(null),
    [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [datesOpen, setDatesOpen] = useState(false);
  const targetQuery = useStaffReservations(
      {
        ...(validTarget ? { reservationId: validTarget } : {}),
        status: "all",
        limit: 10,
        offset: 0,
      },
      Boolean(validTarget),
    ),
    monthQuery = useStaffReservationMonth(date, filters, !validTarget),
    query = validTarget ? targetQuery : monthQuery,
    cancel = useCancelStaffReservation(),
    heading = useRef<HTMLHeadingElement>(null);
  const dayRecords = validTarget
    ? (query.data?.items ?? [])
    : reservationsOnDate(query.data?.items ?? [], date);
  const pageOffset = Math.min(offset, Math.max(0, Math.floor((dayRecords.length - 1) / 10) * 10));
  const items = dayRecords.slice(pageOffset, pageOffset + 10);
  const counts =
    !validTarget && query.data && !query.isError
      ? Object.fromEntries(
          monthCells(date)
            .filter((day): day is string => day !== null)
            .map((day) => [day, reservationsOnDate(query.data.items, day).length]),
        )
      : undefined;
  function chooseDate(value: string) {
    setDate(value);
    setOffset(0);
  }
  function search(event: FormEvent) {
    event.preventDefault();
    if (
      [dateFrom, dateTo].some(
        (value) => value && (!validDate(value) || value < "2000-01-01" || value > "2100-12-31"),
      )
    ) {
      setError("Choose valid Cairo dates between 2000 and 2100.");
      return;
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setError("Start date must not follow end date.");
      return;
    }
    setError("");
    setOffset(0);
    setParams({});
    if (dateFrom && date < dateFrom) setDate(dateFrom);
    else if (dateTo && date > dateTo) setDate(dateTo);
    setFilters({
      status,
      ...(roomId ? { roomId } : {}),
      ...(dateFrom ? { dateFrom } : {}),
      ...(dateTo ? { dateTo } : {}),
    });
  }
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle} ref={heading} tabIndex={-1}>
          Room reservations
        </h1>
      </header>
      <RoomNavigation staff />
      {target && !validTarget && (
        <p role="alert" className="mb-4 text-sm text-red-800">
          This reservation link is invalid. Use the filters below.
        </p>
      )}
      {validTarget && (
        <div className="mb-5 rounded-lg border border-line bg-wash p-4 text-sm">
          <p>
            Reviewing the reservation linked from a blocked change. After explicit cancellation,
            return to the previous tab and retry that change.
          </p>
          <button
            className={`${glassButton} mt-3`}
            type="button"
            onClick={() => {
              setParams({});
              setOffset(0);
            }}
          >
            Back to reservation calendar
          </button>
        </div>
      )}
      {!validTarget && (
        <form
          aria-label="Filter staff reservations"
          onSubmit={search}
          className={`${contentPanel} mb-5 space-y-3 p-3 sm:p-4`}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_auto] sm:items-end">
            <StaffRoomPicker value={roomId} onChange={setRoomId} />
            <div>
              <label htmlFor="staff-reservation-status" className={detailLabel}>
                Reservation status
              </label>
              <select
                id="staff-reservation-status"
                className={fieldInput}
                value={status}
                onChange={(event) => setStatus(event.target.value as typeof status)}
              >
                {[
                  ["upcoming", "Upcoming"],
                  ["ongoing", "Ongoing"],
                  ["completed", "Completed"],
                  ["cancelled", "Cancelled"],
                  ["all", "All"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={glassButton}
                aria-expanded={datesOpen}
                aria-controls="reservation-date-range"
                onClick={() => setDatesOpen((open) => !open)}
              >
                <Icon name="calendar" className="size-4 shrink-0" />
                Dates
                {(dateFrom || dateTo) && (
                  <span className="size-2 rounded-full bg-accent">
                    <span className="sr-only"> (set)</span>
                  </span>
                )}
              </button>
              <button className={primaryButton} type="submit" disabled={query.isFetching}>
                Apply<span className="sr-only"> reservation filters</span>
              </button>
              <button
                className={iconButton}
                type="button"
                title="Refresh"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                <Icon name="refresh" className="size-4" />
                <span className="sr-only">Refresh reservations</span>
              </button>
            </div>
          </div>
          <div
            id="reservation-date-range"
            hidden={!datesOpen}
            className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2"
          >
            <div>
              <label htmlFor="reservation-from" className={detailLabel}>
                From date (Cairo)
              </label>
              <input
                id="reservation-from"
                className={fieldInput}
                type="date"
                min="2000-01-01"
                max="2100-12-31"
                value={dateFrom}
                onChange={(event) => setDateFrom(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="reservation-to" className={detailLabel}>
                Through date
              </label>
              <input
                id="reservation-to"
                className={fieldInput}
                type="date"
                min="2000-01-01"
                max="2100-12-31"
                value={dateTo}
                onChange={(event) => setDateTo(event.target.value)}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-800">
              {error}
            </p>
          )}
        </form>
      )}
      <div
        className={
          validTarget
            ? ""
            : "grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[22.5rem_minmax(0,1fr)] lg:gap-6"
        }
      >
        {!validTarget && (
          <div className="w-full max-w-lg lg:sticky lg:top-4">
            <RoomMonthCalendar
              value={date}
              onChange={chooseDate}
              today={today}
              min={filters.dateFrom || "2000-01-01"}
              max={filters.dateTo || "2100-12-31"}
              counts={counts}
              busy={query.isFetching}
            />
          </div>
        )}
        <div className={`${contentPanel} min-w-0 p-4 sm:p-5`}>
          {!validTarget && (
            <h2 className="text-lg font-semibold text-ink" aria-live="polite">
              {calendarDateLabel(date)}
            </h2>
          )}
          {notice && (
            <p role="status" className="mb-4 rounded-lg border border-line bg-wash p-4 text-sm">
              {notice}
            </p>
          )}
          <QueryState
            pending={query.isPending}
            error={query.isError}
            retry={() => query.refetch()}
            pendingMessage="Loading room reservations…"
            errorMessage="Could not load room reservations. Please try again."
          />
          {query.isFetching && !query.isPending && (
            <p role="status" className="mb-3 text-sm text-muted">
              Refreshing room reservations…
            </p>
          )}
          {query.data && !query.isError && (
            <section aria-label="Staff reservation records" aria-busy={query.isFetching}>
              <p className={dayRecords.length ? "text-sm text-muted" : "sr-only"}>
                {dayRecords.length} {dayRecords.length === 1 ? "reservation" : "reservations"}
              </p>
              <ul
                className={
                  items.length ? "mt-3 divide-y divide-line border-t border-line" : "hidden"
                }
              >
                {items.map((record) => {
                  const label = reservationStatus(record, now);
                  return (
                    <li
                      key={record.id}
                      className="grid min-w-0 gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="break-words text-base font-bold text-ink">
                            {record.roomCode ?? "Room details unavailable"}
                          </h2>
                          <span
                            className={
                              label === "Confirmed" || label === "In progress"
                                ? badge.accent
                                : badge.neutral
                            }
                          >
                            {label}
                          </span>
                        </div>
                        <p className="mt-1 break-words text-sm text-muted">
                          {record.building ?? "Building not recorded"}
                          {record.attendance !== null ? ` · ${record.attendance} people` : ""}
                        </p>
                        <p className="mt-2 text-sm">
                          {roomDateTimeRange(record.startsAt, record.endsAt)}
                        </p>
                        <dl className="mt-3 space-y-2 text-sm">
                          <div>
                            <dt className="text-muted">Organizer</dt>
                            <dd className="break-words">
                              {record.organizer?.fullName ?? "Name not recorded"}
                              {record.organizer?.email && <> · {record.organizer.email}</>}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted">Purpose</dt>
                            <dd className="break-words">
                              {record.purpose ?? "Purpose not recorded"}
                            </dd>
                          </div>
                          {record.status === "cancelled" && (
                            <div>
                              <dt className="text-muted">Cancellation</dt>
                              <dd className="break-words">
                                {record.cancellationReason ?? "Reason not recorded"} ·{" "}
                                {record.cancelledByName ??
                                  record.cancelledByEmail ??
                                  "Actor not recorded"}
                                {record.cancelledAt && (
                                  <>
                                    {" "}
                                    · {roomDate(record.cancelledAt)} {roomTime(record.cancelledAt)}
                                  </>
                                )}
                              </dd>
                            </div>
                          )}
                        </dl>
                        {label === "In progress" && (
                          <p className="mt-3 text-sm text-muted">
                            This booking has started. Choose a compatible change or wait for it to
                            end.
                          </p>
                        )}
                      </div>
                      {canCancelReservation(record, now) && (
                        <button
                          type="button"
                          className={`${glassButton} self-start`}
                          disabled={query.isFetching}
                          onClick={() => setSelected(record)}
                          aria-label={`Cancel reservation for ${record.roomCode ?? "this room"} on ${roomDate(record.startsAt)} at ${roomSlotTime(record.startsAt)}`}
                        >
                          Cancel reservation
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!dayRecords.length && (
                <EmptyState
                  compact
                  icon="calendar"
                  title={validTarget ? "Reservation not found" : "No reservations on this day"}
                >
                  {validTarget
                    ? "Refresh or use the reservation filters."
                    : "Try another day or clear the filters."}
                </EmptyState>
              )}
              {!validTarget && (
                <Pagination
                  offset={pageOffset}
                  count={items.length}
                  total={dayRecords.length}
                  limit={10}
                  pending={query.isFetching}
                  onPage={setOffset}
                />
              )}
            </section>
          )}
        </div>
      </div>
      {selected && (
        <StaffReasonDialog
          title={`Cancel reservation for ${selected.roomCode ?? "this room"}?`}
          description={
            <>
              {selected.organizer?.fullName ?? "Organizer"} ·{" "}
              {roomDateTimeRange(selected.startsAt, selected.endsAt)}. The organizer will receive
              the reason. History is retained.
            </>
          }
          actionLabel="Cancel reservation"
          action={(reason) => cancel.mutateAsync({ id: selected.id, reason })}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            setOffset(0);
            setNotice(
              `Reservation for ${selected.roomCode ?? "the room"} cancelled. ${validTarget ? "Return to the previous tab and retry the blocked change." : "History is retained."}`,
            );
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
    </div>
  );
}
