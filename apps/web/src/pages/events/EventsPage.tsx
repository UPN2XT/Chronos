import { useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  advisorEventQuery,
  advisorEventsQuery,
  type AdvisorEvent,
  type AdvisorEventSummary,
} from "../../shared/api/events";
import { Icon } from "../../shared/ui/Icon";
import { notify } from "../../shared/ui/messages";
import { QueryState } from "../../shared/ui/QueryState";
import { EmptyState } from "../../shared/ui/EmptyState";
import {
  badge,
  cellSecondary,
  contentPanel,
  glassButton,
  iconLeanBack,
  pageIntro,
  pageTitle,
  primaryButton,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableRow,
  tableWrap,
  textLink,
} from "../../shared/ui/styles";
import { useAccount } from "../accounts/session";
import { CancelRoomDialog } from "../rooms/components/CancelRoomDialog";
import { HallDecisionDialog } from "../rooms/components/HallDecisionDialog";
import { roomDate, roomDateTimeRange, roomSlotTime, useRoomNow } from "../rooms/time";
import { AttendanceSection } from "./AttendanceSection";
import { EventForm } from "./EventForm";
import { ScheduleDialog } from "./ScheduleDialog";

type BookingStatus = AdvisorEvent["booking"]["status"];

const statusLabels = {
  "not-requested": "No hall",
  pending: "Awaiting approval",
  confirmed: "Confirmed",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  cancelled: "Cancelled",
  expired: "Expired",
  completed: "Completed",
} satisfies Record<BookingStatus, string>;

function statusTone(status: BookingStatus) {
  return status === "confirmed"
    ? badge.success
    : status === "pending"
      ? badge.warning
      : status === "rejected" || status === "cancelled"
        ? badge.danger
        : badge.neutral;
}

function timeRange(event: Pick<AdvisorEvent, "startsAt" | "endsAt">) {
  return event.startsAt && event.endsAt
    ? `${roomSlotTime(event.startsAt)}–${roomSlotTime(event.endsAt)}`
    : null;
}

function activeRoom(event: AdvisorEventSummary) {
  const { booking } = event;
  if (booking.status !== "pending" && booking.status !== "confirmed") return null;
  return booking.reservation?.roomCode ?? booking.request?.roomCode ?? null;
}

export function EventsPage() {
  const account = useAccount().data;
  const { eventId } = useParams();
  if (!account) return null;
  if (account.role !== "advisor" && !account.clubHead) return <Navigate to="/" replace />;
  return eventId ? (
    <EventPage key={eventId} userId={account.id} eventId={eventId} />
  ) : (
    <EventsList userId={account.id} />
  );
}

/* ------------------------------------------------------------------ list */

function EventsList({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const now = useRoomNow();
  const query = useQuery(advisorEventsQuery(userId));
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<"upcoming" | "past">("upcoming");
  const { upcoming, past } = useMemo(() => {
    const items = query.data?.items ?? [];
    const ended = (item: AdvisorEventSummary) => !!item.endsAt && Date.parse(item.endsAt) <= now;
    return {
      // Scheduled events first, soonest on top; events without a time follow.
      upcoming: items
        .filter((item) => !ended(item))
        .sort(
          (a, b) =>
            (a.startsAt ? Date.parse(a.startsAt) : Infinity) -
            (b.startsAt ? Date.parse(b.startsAt) : Infinity),
        ),
      past: items.filter(ended).sort((a, b) => Date.parse(b.startsAt!) - Date.parse(a.startsAt!)),
    };
  }, [query.data, now]);
  const rows = view === "upcoming" ? upcoming : past;
  const hasEvents = !!query.data && query.data.items.length > 0;

  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle}>Events</h1>
        <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
          <Icon name="plus" className="size-4 shrink-0" />
          New event
        </button>
      </header>
      <QueryState
        pending={query.isPending}
        error={query.isError}
        retry={query.refetch}
        pendingMessage="Loading your events…"
        errorMessage="Could not load your events."
      />
      {query.data && !query.isError && !hasEvents && (
        <section className={contentPanel}>
          <EmptyState
            icon="calendar"
            title="No events yet"
            action={
              <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
                Create your first event
              </button>
            }
          >
            An event keeps its time, its hall booking and its attendance list in one place.
          </EmptyState>
        </section>
      )}
      {hasEvents && !query.isError && (
        <section className={`${contentPanel} overflow-hidden`} aria-label="Your events">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
            <div role="tablist" aria-label="Show events" className="flex gap-1">
              {(
                [
                  ["upcoming", "Upcoming", upcoming.length],
                  ["past", "Past", past.length],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={view === value}
                  onClick={() => setView(value)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-muted transition-colors duration-150 hover:bg-wash hover:text-ink aria-selected:bg-wash aria-selected:text-secondary motion-reduce:transition-none"
                >
                  {label}
                  <span className="text-xs font-medium tabular-nums">{count}</span>
                </button>
              ))}
            </div>
          </div>
          {rows.length === 0 ? (
            <EmptyState
              compact
              icon="calendar"
              title={view === "upcoming" ? "No upcoming events" : "No past events yet"}
            >
              {view === "upcoming"
                ? "Create an event or set a time on one to plan ahead."
                : "Events move here once their time has passed."}
            </EmptyState>
          ) : (
            <>
              <div className={`${tableWrap} hidden md:block`}>
                <table className={table}>
                  <thead className={tableHead}>
                    <tr>
                      <th scope="col">Event</th>
                      <th scope="col" className="w-48">
                        When (Cairo)
                      </th>
                      <th scope="col" className="w-44">
                        Hall
                      </th>
                      <th scope="col" className="w-32 text-right">
                        Attendance
                      </th>
                    </tr>
                  </thead>
                  <tbody className={tableBody}>
                    {rows.map((event) => (
                      <EventTableRow
                        key={event.id}
                        event={event}
                        onOpen={() => void navigate(`/events/${event.id}`)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-line md:hidden">
                {rows.map((event) => (
                  <EventCardRow key={event.id} event={event} />
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {creating && (
        <EventForm
          userId={userId}
          onClose={() => setCreating(false)}
          onDone={(event) => {
            setCreating(false);
            void navigate(`/events/${event.id}`);
          }}
        />
      )}
    </div>
  );
}

function AttendanceFigure({ event }: { event: AdvisorEventSummary }) {
  if (event.attendeeCount === 0) return <span className="text-muted">—</span>;
  return (
    <span className="tabular-nums">
      <span className="font-semibold text-ink">{event.presentCount}</span>
      <span className="text-muted"> / {event.attendeeCount}</span>
    </span>
  );
}

function EventTableRow({ event, onOpen }: { event: AdvisorEventSummary; onOpen: () => void }) {
  const room = activeRoom(event);
  return (
    <tr className={`${tableRow} cursor-pointer`} onClick={onOpen}>
      <td className={tableCell}>
        <Link
          to={`/events/${event.id}`}
          className="font-semibold wrap-anywhere text-secondary hover:underline focus-visible:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {event.title}
        </Link>
        {event.description && (
          <span className={`${cellSecondary} line-clamp-1 max-w-xl`}>{event.description}</span>
        )}
      </td>
      <td className={tableCell}>
        {event.startsAt ? (
          <>
            <span className="block text-ink">{roomDate(event.startsAt)}</span>
            <span className={cellSecondary}>{timeRange(event)}</span>
          </>
        ) : (
          <span className="text-muted">Not set</span>
        )}
      </td>
      <td className={tableCell}>
        {room && <span className="block font-medium text-ink">{room}</span>}
        {event.booking.status === "not-requested" ? (
          <span className="text-muted">No hall</span>
        ) : (
          <span className={`${statusTone(event.booking.status)} ${room ? "mt-1" : ""}`}>
            {statusLabels[event.booking.status]}
          </span>
        )}
      </td>
      <td className={`${tableCell} text-right`}>
        <AttendanceFigure event={event} />
      </td>
    </tr>
  );
}

function EventCardRow({ event }: { event: AdvisorEventSummary }) {
  const room = activeRoom(event);
  return (
    <li>
      <Link
        to={`/events/${event.id}`}
        className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-wash motion-reduce:transition-none"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold wrap-anywhere text-secondary">{event.title}</span>
          <span className="mt-0.5 block text-sm text-muted">
            {event.startsAt ? `${roomDate(event.startsAt)} · ${timeRange(event)}` : "No time set"}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
            {event.booking.status !== "not-requested" && (
              <span className={statusTone(event.booking.status)}>
                {room ? `${room} · ` : ""}
                {statusLabels[event.booking.status]}
              </span>
            )}
            {event.attendeeCount > 0 && (
              <span className="inline-flex items-center gap-1 text-muted">
                <Icon name="users" className="size-4" />
                <AttendanceFigure event={event} />
              </span>
            )}
          </span>
        </span>
        <Icon name="chevronRight" className="size-4 shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/* ---------------------------------------------------------------- detail */

function EventPage({ userId, eventId }: { userId: string; eventId: string }) {
  const validId = /^[a-f\d]{24}$/i.test(eventId);
  const query = useQuery({ ...advisorEventQuery(userId, eventId), enabled: validId });
  const event = query.isError ? undefined : query.data;
  return (
    <div className="mx-auto max-w-[1280px]">
      <Link to="/events" className={`${textLink} group -mt-1 mb-1 min-h-11`}>
        <Icon name="chevronLeft" className={iconLeanBack} />
        Events
      </Link>
      {!validId ? (
        <p className="text-sm" role="alert">
          This event link is invalid.
        </p>
      ) : event ? (
        <EventDetail userId={userId} event={event} refetch={() => void query.refetch()} />
      ) : (
        <QueryState
          pending={query.isPending}
          error={query.isError}
          retry={query.refetch}
          pendingMessage="Loading event…"
          errorMessage={query.error?.message ?? "Could not load this event."}
        />
      )}
    </div>
  );
}

function EventDetail({
  userId,
  event,
  refetch,
}: {
  userId: string;
  event: AdvisorEvent;
  refetch: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [withdraw, setWithdraw] = useState<AdvisorEvent["booking"]["request"]>(null);
  const [cancel, setCancel] = useState<AdvisorEvent["booking"]["reservation"]>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { booking } = event;
  const request = booking.request;
  const reservation = booking.reservation;
  const slot = reservation ?? request;
  const activeHall = booking.status === "pending" || booking.status === "confirmed";
  const hallDiffers =
    activeHall && slot && (slot.startsAt !== event.startsAt || slot.endsAt !== event.endsAt);
  const restoreHeading = () => requestAnimationFrame(() => heading.current?.focus());
  const label = "text-xs font-medium text-muted";
  const action = `${textLink} min-h-8`;

  return (
    <>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 flex-1">
          <h1
            ref={heading}
            tabIndex={-1}
            className={`${pageTitle} wrap-anywhere focus:outline-none`}
          >
            {event.title}
          </h1>
          {event.description ? (
            <p className="mt-2 max-w-3xl text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-muted">
              {event.description}
            </p>
          ) : (
            <button type="button" className={`${textLink} mt-1`} onClick={() => setEditing(true)}>
              Add a description
            </button>
          )}
        </div>
        <button
          type="button"
          className={`${glassButton} self-start`}
          onClick={() => setEditing(true)}
        >
          <Icon name="pencil" className="size-4 shrink-0" />
          Edit details
        </button>
      </header>

      <dl
        className={`${contentPanel} mt-5 grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-3`}
      >
        <div className="flex min-w-0 flex-col gap-1 bg-white px-4 py-3.5">
          <dt className={label}>When (Cairo)</dt>
          <dd className="font-semibold text-ink">
            {event.startsAt ? roomDate(event.startsAt) : "Not set"}
          </dd>
          {event.startsAt && <dd className="text-sm text-muted">{timeRange(event)}</dd>}
          <dd className="mt-auto pt-1">
            <button type="button" className={action} onClick={() => setScheduling(true)}>
              {event.startsAt ? "Change time" : "Set a time"}
            </button>
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 bg-white px-4 py-3.5">
          <dt className={label}>Hall</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span className="font-semibold wrap-anywhere text-ink">
              {activeHall && slot?.roomCode
                ? `${slot.roomCode}${reservation?.building ? ` · ${reservation.building}` : ""}`
                : "None"}
            </span>
            {booking.status !== "not-requested" && (
              <span className={statusTone(booking.status)}>{statusLabels[booking.status]}</span>
            )}
          </dd>
          {hallDiffers && slot && (
            <dd className="text-sm text-muted">{roomDateTimeRange(slot.startsAt, slot.endsAt)}</dd>
          )}
          {request?.reason && !activeHall && (
            <dd className="text-sm wrap-anywhere text-muted">{request.reason}</dd>
          )}
          {reservation?.cancellationReason && !activeHall && (
            <dd className="text-sm wrap-anywhere text-muted">{reservation.cancellationReason}</dd>
          )}
          <dd className="mt-auto flex flex-wrap gap-x-4 pt-1">
            {booking.actions.canRequestHall && (
              <Link className={action} to={`/rooms/halls?eventId=${event.id}`}>
                Request a hall
              </Link>
            )}
            {booking.actions.canWithdrawRequest && request && (
              <button type="button" className={action} onClick={() => setWithdraw(request)}>
                Withdraw request
              </button>
            )}
            {booking.actions.canCancelReservation && reservation && (
              <button type="button" className={action} onClick={() => setCancel(reservation)}>
                Cancel reservation
              </button>
            )}
          </dd>
        </div>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 bg-white px-4 py-3.5 sm:col-span-1">
          <dt className={label}>Attendance</dt>
          <dd className="font-semibold text-ink tabular-nums">
            {event.attendeeCount === 0
              ? "No one listed"
              : `${event.presentCount} of ${event.attendeeCount} present`}
          </dd>
          {event.attendeeCount > 0 && (
            <dd className="mt-1.5" aria-hidden="true">
              <span className="block h-1.5 overflow-hidden rounded-full bg-surface">
                <span
                  className="block h-full rounded-full bg-accent transition-[width] duration-300 ease-out motion-reduce:transition-none"
                  style={{ width: `${(event.presentCount / event.attendeeCount) * 100}%` }}
                />
              </span>
            </dd>
          )}
        </div>
      </dl>

      <AttendanceSection userId={userId} event={event} />

      {editing && (
        <EventForm
          userId={userId}
          event={event}
          onClose={() => setEditing(false)}
          onDone={() => setEditing(false)}
        />
      )}
      {scheduling && (
        <ScheduleDialog userId={userId} event={event} onClose={() => setScheduling(false)} />
      )}
      {withdraw && (
        <HallDecisionDialog
          record={withdraw}
          action="withdraw"
          onClose={() => setWithdraw(null)}
          onReload={() => {
            setWithdraw(null);
            refetch();
            restoreHeading();
          }}
          onDone={() => {
            setWithdraw(null);
            notify.success("Hall request withdrawn.");
            restoreHeading();
          }}
        />
      )}
      {cancel && (
        <CancelRoomDialog
          reservation={cancel}
          onClose={() => setCancel(null)}
          onStale={refetch}
          onDone={() => {
            setCancel(null);
            notify.success("Hall reservation cancelled.");
            restoreHeading();
          }}
        />
      )}
    </>
  );
}
