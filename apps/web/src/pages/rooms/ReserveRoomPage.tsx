import { submitHallRequest, type HallBooking, type HallRequest } from "../../shared/api/halls";
import { advisorEventsQuery, eventQueryKey } from "../../shared/api/events";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { QueryState } from "../../shared/ui/QueryState";
import { notify } from "../../shared/ui/messages";
import {
  contentPanel,
  detailLabel,
  sectionHeading,
  fieldInput,
  glassButton,
  pageIntro,
  pageTitle,
} from "../../shared/ui/styles";
import { Icon } from "../../shared/ui/Icon";
import {
  roomErrorMessage,
  type RoomPolicy,
  type RoomReservation,
  type RoomSearch,
} from "../../shared/api/rooms";
import { useRoomAvailability, useRoomPolicy } from "./queries";
import {
  cairoDate,
  durationLabel,
  roomDateTimeRange,
  shiftDate,
  useRoomNow,
  validDate,
} from "./time";
import { StudentRoomsOnly } from "./components/StudentRoomsOnly";
import { RoomNavigation } from "./components/RoomNavigation";
import { BookingDialog, type RoomSelection } from "./components/BookingDialog";
import { RoomResult } from "./components/RoomResult";
import { Pagination } from "../../shared/ui/Pagination";
import { RoomFacilityPicker } from "./components/RoomFacilityPicker";
import { calendarDateLabel } from "./month";
import { useAccount } from "../accounts/session";

export function ReserveRoomPage() {
  return (
    <StudentRoomsOnly>
      <ReserveRoomContent />
    </StudentRoomsOnly>
  );
}
export function ReserveRoomContent({ hall = false }: { hall?: boolean }) {
  const policy = useRoomPolicy(true);
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle}>{hall ? "Request a hall" : "Reserve a room"}</h1>
      </header>
      <RoomNavigation />
      <QueryState
        pending={policy.isPending}
        error={policy.isError}
        retry={() => policy.refetch()}
        pendingMessage="Loading booking rules…"
        errorMessage={roomErrorMessage(
          policy.error,
          "Could not load booking rules. Please try again.",
        )}
      />
      {policy.data && <RoomSearchForm policy={policy.data} hall={hall} />}
    </div>
  );
}
export function RoomSearchForm({ policy, hall = false }: { policy: RoomPolicy; hall?: boolean }) {
  const cache = useQueryClient();
  const account = useAccount().data;
  const [params, setParams] = useSearchParams();
  // Advisors and club heads can attach a hall request to one of their events.
  const hallAdvisorId =
    hall && (account?.role === "advisor" || account?.clubHead) ? account.id : undefined;
  const linkedEventId = hallAdvisorId ? params.get("eventId") : null;
  const organizerEvents = useQuery({
    ...advisorEventsQuery(hallAdvisorId ?? ""),
    enabled: !!linkedEventId,
  });
  const linkedEvent = organizerEvents.data?.items.find((item) => item.id === linkedEventId);
  const [hallSuccess, setHallSuccess] = useState<HallRequest | null>(null);
  const now = useRoomNow(),
    today = cairoDate(now),
    lastDate = shiftDate(today, policy.advanceDays);
  const [date, setDate] = useState(today),
    [duration, setDuration] = useState(policy.incrementMinutes),
    [attendance, setAttendance] = useState("1"),
    [facilities, setFacilities] = useState<string[]>([]),
    [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = (attendance !== "1" ? 1 : 0) + (facilities.length > 0 ? 1 : 0);
  const [submitted, setSubmitted] = useState<RoomSearch | null>(null),
    [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<RoomSelection | null>(null),
    [purpose, setPurpose] = useState(""),
    [success, setSuccess] = useState<RoomReservation | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);
  const prefilled = useRef<string | null>(null);
  // Start the hall search from the event's own date, length and attendance.
  useEffect(() => {
    if (!linkedEvent || prefilled.current === linkedEvent.id) return;
    prefilled.current = linkedEvent.id;
    if (linkedEvent.startsAt && linkedEvent.endsAt) {
      const eventDate = cairoDate(Date.parse(linkedEvent.startsAt));
      if (eventDate >= today && eventDate <= lastDate) setDate(eventDate);
      const minutes = (Date.parse(linkedEvent.endsAt) - Date.parse(linkedEvent.startsAt)) / 60000;
      const rounded = Math.min(
        policy.maxDurationMinutes,
        Math.max(
          policy.incrementMinutes,
          Math.ceil(minutes / policy.incrementMinutes) * policy.incrementMinutes,
        ),
      );
      setDuration(rounded);
    }
    if (linkedEvent.attendeeCount > 0) setAttendance(String(linkedEvent.attendeeCount));
  }, [linkedEvent, today, lastDate, policy.maxDurationMinutes, policy.incrementMinutes]);
  const query = useRoomAvailability(
    submitted ? { ...submitted, limit: 10, offset } : null,
    true,
    hall,
  );
  const requiredFacilities = facilities;
  const dirty =
    submitted !== null &&
    (submitted.date !== date ||
      submitted.durationMinutes !== duration ||
      submitted.attendance !== Number(attendance) ||
      JSON.stringify(submitted.facilities) !== JSON.stringify(requiredFacilities));
  const durations = Array.from(
    { length: Math.floor(policy.maxDurationMinutes / policy.incrementMinutes) },
    (_, index) => (index + 1) * policy.incrementMinutes,
  );
  const validationError =
    !validDate(date) || date < today || date > lastDate
      ? `Choose a date from ${today} through ${lastDate}.`
      : !durations.includes(duration)
        ? "Booking rules changed. Choose a valid duration."
        : !Number.isInteger(Number(attendance)) ||
            Number(attendance) < 1 ||
            Number(attendance) > 10000
          ? "Enter a whole number of people between 1 and 10,000."
          : facilities.length > 30 || facilities.some((value) => value.length > 200)
            ? "Use up to 30 facilities, each no longer than 200 characters."
            : "";
  const currentSearch = useMemo<RoomSearch | null>(
    () =>
      validationError
        ? null
        : { date, durationMinutes: duration, attendance: Number(attendance), facilities },
    [validationError, date, duration, attendance, facilities],
  );
  useEffect(() => {
    setOffset(0);
    setSubmitted(currentSearch);
    setSuccess(null);
    setHallSuccess(null);
  }, [hall, currentSearch]);
  useEffect(() => {
    if (focusResults.current && query.data && !query.isFetching) {
      focusResults.current = false;
      resultsHeading.current?.focus({ preventScroll: true });
    }
  }, [query.data, query.isFetching]);
  function done(record: RoomReservation) {
    setSelection(null);
    setSuccess(record);
    setPurpose("");
    if (record.status === "confirmed")
      notify.success(`Room ${record.roomCode ?? "reservation"} reserved.`);
    else
      notify.info(
        record.status === "cancelled"
          ? "This request was already cancelled. Check My reservations."
          : "This reservation has already ended.",
      );
    requestAnimationFrame(() => resultsHeading.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <form
        onSubmit={(event) => event.preventDefault()}
        aria-label={hall ? "Find available halls" : "Find available rooms"}
      >
        <div className={`${contentPanel} min-w-0 space-y-3 p-3 sm:p-4`}>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <div>
              <label htmlFor="room-date" className={detailLabel}>
                Date (Cairo)
              </label>
              <input
                id="room-date"
                className={fieldInput}
                type="date"
                value={date}
                min={today}
                max={lastDate}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="room-duration" className={detailLabel}>
                Duration
              </label>
              <select
                id="room-duration"
                className={fieldInput}
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value))}
              >
                {!durations.includes(duration) && (
                  <option value={duration} disabled>
                    Choose a new duration
                  </option>
                )}
                {durations.map((value) => (
                  <option key={value} value={value}>
                    {durationLabel(value)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className={glassButton}
              aria-expanded={filtersOpen}
              aria-controls="room-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Icon name="sliders" className="size-4 shrink-0" />
              Filters
              {activeFilters > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs leading-5 text-white tabular-nums">
                  {activeFilters}
                </span>
              )}
              <Icon
                name="chevronRight"
                className="size-4 shrink-0 rotate-90 transition-transform duration-200 ease-out group-aria-expanded:-rotate-90 motion-reduce:transition-none"
              />
            </button>
          </div>
          <div
            id="room-filters"
            hidden={!filtersOpen}
            className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2"
          >
            <div>
              <label htmlFor="room-attendance" className={detailLabel}>
                Number of people
              </label>
              <input
                id="room-attendance"
                className={fieldInput}
                type="number"
                min={1}
                max={10000}
                step={1}
                required
                inputMode="numeric"
                value={attendance}
                onChange={(event) => setAttendance(event.target.value)}
              />
            </div>
            <div>
              <RoomFacilityPicker
                label="Required facilities (optional)"
                value={facilities}
                onChange={setFacilities}
              />
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Book up to {durationLabel(policy.maxDurationMinutes)} at a time, {policy.advanceDays}{" "}
            days ahead. You may hold {policy.maxUpcomingBookings} upcoming or ongoing reservations,
            including future pending hall requests.
          </p>
          {validationError && (
            <p role="alert" className="text-sm text-red-800">
              {validationError}
            </p>
          )}
        </div>
      </form>
      {linkedEvent && !hallSuccess && (
        <p className="mt-3 text-sm text-muted wrap-anywhere">
          For <span className="font-semibold text-ink">{linkedEvent.title}</span>
          {linkedEvent.startsAt && linkedEvent.endsAt
            ? ` · ${roomDateTimeRange(linkedEvent.startsAt, linkedEvent.endsAt)}. The event takes the time of the hall you request.`
            : ". The event takes the time of the hall you request."}
        </p>
      )}
      {hallSuccess && (
        <p role="status" className="mt-5 border border-line bg-wash p-4 text-sm">
          {hallSuccess.roomCode}:{" "}
          {hallSuccess.status === "pending"
            ? "request submitted for staff approval; the hall is not reserved"
            : hallSuccess.status}
          .{" "}
          <Link to={`/rooms/hall-requests?request=${hallSuccess.id}`} className="underline">
            View hall requests
          </Link>
          {hallSuccess.eventId && (
            <>
              {" · "}
              <Link to={`/events/${hallSuccess.eventId}`} className="underline">
                View event
              </Link>
            </>
          )}
        </p>
      )}
      {success && (
        <div role="status" className="mt-5 rounded-lg border border-line bg-wash p-4 text-sm">
          <p className="font-semibold">
            {success.status === "confirmed"
              ? `Room ${success.roomCode ?? "reservation"} reserved`
              : success.status === "cancelled"
                ? "This reservation was cancelled"
                : "This reservation has ended"}
          </p>
          <p className="mt-1">{roomDateTimeRange(success.startsAt, success.endsAt)}</p>
          <Link
            to={{
              pathname: "/rooms/reservations",
              search: new URLSearchParams({
                reservation: success.id,
              }).toString(),
            }}
            className="mt-2 inline-flex min-h-11 items-center font-semibold text-secondary underline"
          >
            View My reservations
          </Link>
        </div>
      )}
      {submitted && (
        <section className="mt-4" aria-labelledby="room-results-title" aria-busy={query.isFetching}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line pb-2">
            <div className="min-w-0">
              <h2
                id="room-results-title"
                ref={resultsHeading}
                tabIndex={-1}
                className={sectionHeading}
              >
                Available {hall ? "halls" : "rooms"}
              </h2>
              {query.data && (
                <p role="status" className="mt-1 text-sm text-muted">
                  {query.data.total}{" "}
                  {hall
                    ? query.data.total === 1
                      ? "hall"
                      : "halls"
                    : query.data.total === 1
                      ? "room"
                      : "rooms"}{" "}
                  · {calendarDateLabel(submitted.date)} ·{" "}
                  {durationLabel(submitted.durationMinutes ?? policy.incrementMinutes)}
                </p>
              )}
            </div>
            <button
              type="button"
              className={glassButton}
              disabled={query.isFetching || dirty}
              onClick={() => void query.refetch()}
            >
              Refresh availability
            </button>
          </div>
          {query.isFetching && !query.isPending && (
            <p role="status" className="mt-3 text-sm text-muted">
              Refreshing availability…
            </p>
          )}
          <div className="mt-3">
            <QueryState
              pending={query.isPending}
              error={query.isError}
              retry={() => query.refetch()}
              variant="compact"
              pendingMessage={hall ? "Checking available halls…" : "Checking available rooms…"}
              errorMessage={roomErrorMessage(
                query.error,
                "Could not load room availability. Please try again.",
              )}
            />
          </div>
          {query.data && !query.isError && (
            <>
              {query.data.items.length === 0 && (
                <p className="py-3 text-sm text-muted">
                  No {hall ? "halls" : "rooms"} match these filters. Try another date, duration or
                  set of facilities.
                </p>
              )}
              <div className="grid items-start gap-3 md:grid-cols-2">
                {query.data.items.map((room) => (
                  <RoomResult
                    key={`${room.id}:${submitted.date}:${submitted.durationMinutes}`}
                    room={room}
                    hall={hall}
                    duration={submitted.durationMinutes ?? policy.incrementMinutes}
                    attendance={submitted.attendance ?? 1}
                    policy={policy}
                    now={now}
                    disabled={dirty || query.isFetching}
                    onSelect={setSelection}
                  />
                ))}
              </div>
              <Pagination
                offset={offset}
                count={query.data.items.length}
                total={query.data.total}
                limit={10}
                pending={query.isFetching}
                onPage={(value) => {
                  focusResults.current = true;
                  setOffset(value);
                }}
              />
            </>
          )}
        </section>
      )}
      {selection && (
        <BookingDialog
          {...(hall
            ? {
                requestHall: async (body: HallBooking) => {
                  const record = await submitHallRequest(body);
                  if (record.eventId) {
                    void cache.invalidateQueries({ queryKey: eventQueryKey });
                  }
                  if (params.has("eventId")) {
                    setParams(
                      (current) => {
                        const next = new URLSearchParams(current);
                        next.delete("eventId");
                        return next;
                      },
                      { replace: true, preventScrollReset: true },
                    );
                  }
                  setHallSuccess(record);
                  setSelection(null);
                  setPurpose("");
                  await cache.invalidateQueries({ queryKey: ["rooms"] });
                  requestAnimationFrame(() => resultsHeading.current?.focus());
                },
              }
            : {})}
          selection={selection}
          hallAdvisorId={hallAdvisorId}
          initialEventId={hallAdvisorId ? (params.get("eventId") ?? undefined) : undefined}
          purpose={purpose}
          setPurpose={setPurpose}
          onClose={() => setSelection(null)}
          onDone={done}
          onStale={() => {
            void query.refetch();
          }}
        />
      )}
    </>
  );
}
