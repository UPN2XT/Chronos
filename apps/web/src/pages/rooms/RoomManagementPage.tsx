import { useRef, useState } from "react";
import { Link } from "react-router";
import type { RoomCandidate, StaffRoom } from "../../shared/api/staff-rooms";
import { getStaffRoom } from "../../shared/api/staff-rooms";
import { QueryState } from "../../shared/ui/QueryState";
import { Dialog, DialogClose } from "../../shared/ui/Dialog";
import { notify } from "../../shared/ui/messages";
import { EmptyState } from "../../shared/ui/EmptyState";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  contentPanel,
  fieldInput,
  glassButton,
  inputIcon,
  pageIntro,
  pageTitle,
  primaryButton,
  segmentButton,
  textLink,
} from "../../shared/ui/styles";
import { useRoomDiscovery, useStaffRooms } from "./staff-queries";
import { StaffRoomsOnly } from "./components/StaffRoomsOnly";
import { RoomNavigation } from "./components/RoomNavigation";
import { StaffRoomPicker } from "./components/StaffRoomPicker";
import { StaffRoomError } from "./components/StaffRoomError";
import { RoomEditorDialog } from "./components/RoomEditorDialog";
import { ReviewRoomDialog } from "./components/ReviewRoomDialog";
import { Pagination } from "../../shared/ui/Pagination";
import { distinctRoomLabels } from "./staff-time";

const shortDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** One line per distinct time range, such as "Sun–Sat 08:30–15:00". */
function hoursSummary(hours: StaffRoom["openingHours"]) {
  if (!hours.length) return "No opening hours recorded";
  const ranges = new Map<string, number[]>();
  for (const hour of hours) {
    const key = `${hour.startTime}–${hour.endTime}`;
    ranges.set(key, [...(ranges.get(key) ?? []), hour.day]);
  }
  return [...ranges]
    .map(([range, days]) => {
      const sorted = [...new Set(days)].sort((a, b) => a - b);
      const contiguous =
        sorted.length > 2 && sorted.every((day, i) => i === 0 || day === sorted[i - 1]! + 1);
      const label = contiguous
        ? `${shortDays[sorted[0]!]}–${shortDays[sorted.at(-1)!]}`
        : sorted.map((day) => shortDays[day]).join(", ");
      return `${label} ${range}`;
    })
    .join(" · ");
}

export function RoomManagementPage() {
  return (
    <StaffRoomsOnly>
      <RoomCatalogue />
    </StaffRoomsOnly>
  );
}
function RoomCatalogue() {
  const [tab, setTab] = useState<"catalogue" | "discovery">("catalogue"),
    [status, setStatus] = useState<"active" | "archived" | "all">("active"),
    [offset, setOffset] = useState(0),
    [searchText, setSearchText] = useState({ catalogue: "", discovery: "" }),
    [searchQuery, setSearchQuery] = useState({ catalogue: "", discovery: "" });
  const rooms = useStaffRooms({
      status,
      offset,
      limit: 10,
      ...(searchQuery.catalogue ? { q: searchQuery.catalogue } : {}),
    }),
    candidates = useRoomDiscovery(offset, tab === "discovery", searchQuery.discovery);
  const [editor, setEditor] = useState<{
      room: StaffRoom | null;
      candidate?: RoomCandidate;
    } | null>(null),
    [review, setReview] = useState<StaffRoom | null>(null),
    [assign, setAssign] = useState<RoomCandidate | null>(null),
    [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  function saved(room: StaffRoom) {
    setEditor(null);
    if (room.active) setReview(room);
    setNotice(
      `${room.code} saved. ${room.active ? "Choose booking permissions after checking calculated availability." : "The room is archived."}`,
    );
    notify.success(`${room.code} saved.`);
    requestAnimationFrame(() => heading.current?.focus());
  }
  const query = tab === "catalogue" ? rooms : candidates;
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle} tabIndex={-1} ref={heading}>
          Manage rooms
        </h1>
        <button className={primaryButton} type="button" onClick={() => setEditor({ room: null })}>
          Add a room
        </button>
      </header>
      <RoomNavigation staff />
      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-line bg-wash p-4 text-sm">
          {notice}
        </p>
      )}
      <section className={`${contentPanel} min-w-0 overflow-hidden`}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <div role="group" aria-label="Room catalogue views" className="flex gap-1">
            {[
              ["catalogue", "Room catalogue", "Catalogue"],
              ["discovery", "Discovered teaching rooms", "Discovered"],
            ].map(([value, label, short]) => (
              <button
                type="button"
                key={value}
                className={segmentButton}
                aria-label={label}
                aria-pressed={tab === value}
                onClick={() => {
                  setTab(value as typeof tab);
                  setOffset(0);
                }}
              >
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
          <form
            aria-label={
              tab === "catalogue" ? "Search room catalogue" : "Search discovered teaching rooms"
            }
            className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 sm:basis-auto sm:justify-end"
            onSubmit={(event) => {
              event.preventDefault();
              const next = searchText[tab].trim();
              if (next === searchQuery[tab] && offset === 0) void query.refetch();
              setSearchQuery((current) => ({ ...current, [tab]: next }));
              setOffset(0);
            }}
          >
            {tab === "catalogue" && (
              <div className="w-full sm:w-36">
                <label htmlFor="room-catalogue-status" className="sr-only">
                  Room status
                </label>
                <select
                  id="room-catalogue-status"
                  className={fieldInput}
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value as typeof status);
                    setOffset(0);
                  }}
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                  <option value="all">All</option>
                </select>
              </div>
            )}
            <div className="group relative flex min-w-0 flex-1 items-center sm:max-w-72">
              <label htmlFor="room-catalogue-search" className="sr-only">
                {tab === "catalogue" ? "Search rooms" : "Search teaching-room labels"}
              </label>
              <Icon name="search" className={`${inputIcon} size-4`} />
              <input
                id="room-catalogue-search"
                type="search"
                className={`${fieldInput} pl-9`}
                maxLength={200}
                value={searchText[tab]}
                onChange={(event) =>
                  setSearchText((current) => ({ ...current, [tab]: event.target.value }))
                }
                placeholder={
                  tab === "catalogue" ? "Code, building or label" : "Teaching-room label"
                }
              />
            </div>
            <button className={glassButton} type="submit" disabled={query.isFetching}>
              Search
            </button>
          </form>
        </div>
        {tab === "discovery" && (
          <p className="border-b border-line bg-surface/60 px-4 py-2.5 text-sm text-muted">
            Unmapped labels from teaching schedules. Supply verified capacity and room details
            before enabling a room, or assign the labels to an existing room.
          </p>
        )}
        <QueryState pending={query.isPending} error={query.isError} retry={() => query.refetch()} />
        {tab === "catalogue" && rooms.data && !rooms.isError && (
          <>
            <p className="sr-only" role="status">
              {rooms.data.total} {rooms.data.total === 1 ? "room" : "rooms"}
            </p>
            {rooms.data.items.length === 0 ? (
              <EmptyState compact icon="location" title="No rooms in this view">
                Try another status or search, or add a room.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {rooms.data.items.map((room) => (
                  <li
                    key={room.id}
                    className="grid min-w-0 gap-x-6 gap-y-3 px-4 py-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto] md:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold wrap-anywhere text-ink">
                          {room.code}
                        </h2>
                        <span className={room.bookable ? badge.success : badge.neutral}>
                          {!room.active
                            ? "Archived"
                            : room.bookable
                              ? "Bookable"
                              : "Closed to bookings"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-sm wrap-anywhere text-muted">
                        {room.building} · {room.capacity} people
                        {room.facilities.length > 0 && ` · ${room.facilities.join(", ")}`}
                      </p>
                    </div>
                    <dl className="min-w-0 text-sm">
                      <div className="flex gap-2">
                        <dt className="sr-only">Opening hours</dt>
                        <Icon name="clock" className="mt-0.5 size-4 shrink-0 text-muted" />
                        <dd className="wrap-anywhere text-ink">
                          {hoursSummary(room.openingHours)}
                        </dd>
                      </div>
                      <div className="mt-1 flex gap-2 text-muted">
                        <dt className="sr-only">Teaching labels</dt>
                        <Icon name="file" className="mt-0.5 size-4 shrink-0" />
                        <dd className="wrap-anywhere">{distinctRoomLabels(room).join(" · ")}</dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 md:justify-end">
                      <button
                        type="button"
                        className={`${textLink} min-h-11`}
                        disabled={query.isFetching}
                        onClick={() => setEditor({ room })}
                        aria-label={`Edit ${room.code}`}
                      >
                        Edit
                      </button>
                      {room.active && (
                        <button
                          type="button"
                          className={`${textLink} min-h-11`}
                          disabled={query.isFetching}
                          onClick={() => setReview(room)}
                          aria-label={`Review ${room.code}`}
                        >
                          Availability
                        </button>
                      )}
                      <Link
                        className={`${textLink} min-h-11`}
                        to={`/room-management/closures?room=${encodeURIComponent(room.id)}`}
                      >
                        Closures<span className="sr-only"> for {room.code}</span>
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {tab === "discovery" && candidates.data && !candidates.isError && (
          <>
            <p className="sr-only" role="status">
              {candidates.data.total} unmapped teaching-room{" "}
              {candidates.data.total === 1 ? "label" : "labels"}
            </p>
            {candidates.data.items.length === 0 ? (
              <EmptyState compact icon="check" title="Every teaching-room label is mapped">
                New labels from published schedules appear here.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {candidates.data.items.map((candidate) => (
                  <li
                    key={candidate.label}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3.5"
                  >
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold wrap-anywhere text-ink">
                        {candidate.label}
                      </h2>
                      <p className="mt-0.5 text-sm wrap-anywhere text-muted">
                        {candidate.aliases.join(" · ")}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-x-4">
                      <button
                        type="button"
                        className={`${textLink} min-h-11`}
                        onClick={() => setEditor({ room: null, candidate })}
                      >
                        Create room<span className="sr-only"> from {candidate.label}</span>
                      </button>
                      <button
                        type="button"
                        className={`${textLink} min-h-11`}
                        onClick={() => setAssign(candidate)}
                      >
                        Assign to existing room<span className="sr-only">: {candidate.label}</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {query.data && !query.isError && query.data.total > 10 && (
          <div className="border-t border-line px-4">
            <Pagination
              offset={offset}
              count={query.data.items.length}
              total={query.data.total}
              limit={10}
              pending={query.isFetching}
              onPage={setOffset}
            />
          </div>
        )}
      </section>
      {editor && (
        <RoomEditorDialog
          key={editor.room?.id ?? editor.candidate?.label ?? "new"}
          room={editor.room}
          candidate={editor.candidate}
          onClose={() => setEditor(null)}
          onDone={saved}
        />
      )}
      {review && (
        <ReviewRoomDialog
          room={review}
          onClose={() => setReview(null)}
          onDone={(mode) => {
            setNotice(
              mode === "all-free" && review.locationType !== "lecture-hall"
                ? `${review.code} is enabled for booking.`
                : `${review.code} booking permissions saved.`,
            );
            setReview(null);
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
      {assign && (
        <AssignRoomLabel
          candidate={assign}
          onClose={() => setAssign(null)}
          onSelect={(room) => {
            const candidate = assign;
            setAssign(null);
            setEditor({ room, candidate });
          }}
        />
      )}
    </div>
  );
}
function AssignRoomLabel({
  candidate,
  onClose,
  onSelect,
}: {
  candidate: RoomCandidate;
  onClose: () => void;
  onSelect: (room: StaffRoom) => void;
}) {
  const [id, setId] = useState(""),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState(false),
    busy = useRef(false);
  async function open() {
    if (!id || busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      onSelect(await getStaffRoom(id));
    } catch (failure) {
      setError(failure);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <Dialog
      labelledBy="assign-room-title"
      onClose={onClose}
      dismissible={!pending}
      className="max-w-lg"
    >
      <h2 id="assign-room-title" className="break-words text-xl font-semibold">
        Assign {candidate.label}
      </h2>
      <p className="my-4 text-sm text-muted">
        Choose the physical room these labels refer to. Review the added labels in the room editor
        before saving.
      </p>
      <StaffRoomPicker
        value={id}
        onChange={setId}
        label="Existing room"
        allOption="Choose a room"
        disabled={pending}
      />
      <StaffRoomError error={error} />
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <DialogClose className={glassButton} disabled={pending}>
          Close
        </DialogClose>
        <button
          type="button"
          className={primaryButton}
          disabled={!id || pending}
          onClick={() => void open()}
        >
          Open room editor
        </button>
      </div>
    </Dialog>
  );
}
