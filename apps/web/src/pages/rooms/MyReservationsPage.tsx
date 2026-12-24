import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { QueryState } from "../../shared/ui/QueryState";
import { EmptyState } from "../../shared/ui/EmptyState";
import { notify } from "../../shared/ui/messages";
import {
  badge,
  contentPanel,
  fieldInput,
  glassButton,
  primaryButton,
  pageIntro,
  pageTitle,
  sectionHeading,
} from "../../shared/ui/styles";
import {
  roomErrorMessage,
  type ReservationFilters,
  type RoomReservation,
} from "../../shared/api/rooms";
import { useMyRoomReservations } from "./queries";
import {
  canCancelReservation,
  reservationStatus,
  roomDate,
  roomDateTimeRange,
  roomSlotTime,
  useRoomNow,
} from "./time";
import { StudentRoomsOnly } from "./components/StudentRoomsOnly";
import { RoomNavigation } from "./components/RoomNavigation";
import { CancelRoomDialog } from "./components/CancelRoomDialog";
import { Pagination } from "../../shared/ui/Pagination";

const pageSize = 10;

export function MyReservationsPage() {
  return (
    <StudentRoomsOnly>
      <MyReservationsContent />
    </StudentRoomsOnly>
  );
}

function MyReservationsContent() {
  const [params, setParams] = useSearchParams();
  const target = params.get("reservation");
  const validTarget = target && /^[a-f\d]{24}$/i.test(target) ? target : null;
  const [view, setView] = useState<NonNullable<ReservationFilters["view"]>>("all");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<RoomReservation | null>(null);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const now = useRoomNow();
  const query = useMyRoomReservations(
    validTarget
      ? { reservationId: validTarget, view: "all", limit: pageSize, offset: 0 }
      : { view, limit: pageSize, offset },
    !target || !!validTarget,
  );

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!target && query.data && offset > 0 && offset >= query.data.total) {
      setOffset(Math.max(0, Math.ceil(query.data.total / pageSize) - 1) * pageSize);
    }
  }, [offset, query.data, target]);

  function changeView(value: NonNullable<ReservationFilters["view"]>) {
    setParams({});
    setView(value);
    setOffset(0);
  }

  function done(record: RoomReservation) {
    setSelected(null);
    setNotice(`Reservation for ${record.roomCode ?? "the room"} cancelled. It remains in History.`);
    notify.success(`Reservation for ${record.roomCode ?? "the room"} cancelled.`);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle} ref={heading} tabIndex={-1}>
          My reservations
        </h1>
      </header>
      <RoomNavigation />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-sm">
          Status
          <select
            className={fieldInput}
            value={target ? "all" : view}
            onChange={(event) => changeView(event.target.value as typeof view)}
          >
            <option value="all">All statuses</option>
            <option value="upcoming">Upcoming and in progress</option>
            <option value="history">History</option>
          </select>
        </label>
        {!target && (
          <button
            className={glassButton}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Refresh reservations
          </button>
        )}
        {target && (
          <button className={glassButton} onClick={() => changeView("all")}>
            Show all reservations
          </button>
        )}
      </div>
      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-line bg-wash p-4 text-sm">
          {notice}
        </p>
      )}
      {target && !validTarget ? (
        <p role="alert">
          This reservation link is invalid. Choose Show all reservations to continue.
        </p>
      ) : (
        <>
          <QueryState
            pending={query.isPending}
            error={query.isError}
            retry={() => query.refetch()}
            pendingMessage="Loading your reservations…"
            errorMessage={roomErrorMessage(
              query.error,
              "Could not load your reservations. Please try again.",
            )}
          />
          {query.data && !query.isError && (
            <section aria-label="Your room reservations" aria-busy={query.isFetching}>
              <p role="status" className={query.data.total ? "mb-2 text-sm text-muted" : "sr-only"}>
                {query.data.total} {query.data.total === 1 ? "reservation" : "reservations"}
              </p>
              {query.data.items.length ? (
                <ul className={`${contentPanel} divide-y divide-line px-3 sm:px-4`}>
                  {query.data.items.map((reservation) => {
                    const status = reservationStatus(reservation, now);
                    return (
                      <li key={reservation.id} className="min-w-0 space-y-2 py-4">
                        <div className="flex flex-wrap items-center gap-3">
                          <h2 className={`${sectionHeading} wrap-anywhere`}>
                            {reservation.roomCode ?? "Room details unavailable"}
                          </h2>
                          <span
                            className={
                              status === "Confirmed" || status === "In progress"
                                ? badge.accent
                                : badge.neutral
                            }
                          >
                            {status}
                          </span>
                        </div>
                        <p className="text-sm">
                          {roomDateTimeRange(reservation.startsAt, reservation.endsAt)}
                          {reservation.attendance !== null &&
                            ` · ${reservation.attendance} ${reservation.attendance === 1 ? "person" : "people"}`}
                        </p>
                        {reservation.building && (
                          <p className="wrap-anywhere text-sm text-muted">{reservation.building}</p>
                        )}
                        <p className="wrap-anywhere whitespace-pre-wrap text-sm">
                          {reservation.purpose ?? "Purpose not recorded"}
                        </p>
                        {reservation.cancellationReason && (
                          <p className="wrap-anywhere text-sm">
                            Reason: {reservation.cancellationReason}
                          </p>
                        )}
                        {canCancelReservation(reservation, now) && (
                          <button
                            type="button"
                            className={glassButton}
                            disabled={query.isFetching}
                            onClick={() => setSelected(reservation)}
                            aria-label={`Cancel reservation for ${reservation.roomCode ?? "this room"} on ${roomDate(reservation.startsAt)} at ${roomSlotTime(reservation.startsAt)}`}
                          >
                            Cancel reservation
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className={contentPanel}>
                  <EmptyState
                    compact
                    icon="calendar"
                    title={
                      target
                        ? "Reservation not found"
                        : view === "history"
                          ? "No past reservations"
                          : view === "upcoming"
                            ? "Nothing booked ahead"
                            : "You haven’t reserved a room yet"
                    }
                    action={
                      !target && view !== "history" ? (
                        <Link className={primaryButton} to="/rooms">
                          Reserve a room
                        </Link>
                      ) : undefined
                    }
                  >
                    {target
                      ? "This reservation is unavailable or you do not have access to it."
                      : view === "history"
                        ? "Completed and cancelled reservations appear here."
                        : "Find a free room by date and time, then reserve it in one step."}
                  </EmptyState>
                </div>
              )}
              <Pagination
                offset={target ? 0 : offset}
                count={query.data.items.length}
                total={query.data.total}
                limit={pageSize}
                pending={query.isFetching}
                onPage={setOffset}
              />
            </section>
          )}
        </>
      )}
      {selected && (
        <CancelRoomDialog
          reservation={selected}
          onClose={() => setSelected(null)}
          onDone={done}
          onStale={() => void query.refetch()}
        />
      )}
    </div>
  );
}
