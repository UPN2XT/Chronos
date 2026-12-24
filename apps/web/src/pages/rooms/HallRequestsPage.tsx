import { useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "../accounts/session";
import { getStaffRoom } from "../../shared/api/staff-rooms";
import type { HallRequest, HallFilters } from "../../shared/api/halls";
import { QueryState } from "../../shared/ui/QueryState";
import { EmptyState } from "../../shared/ui/EmptyState";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  contentPanel,
  fieldInput,
  glassButton,
  iconButton,
  primaryButton,
  pageIntro,
  pageTitle,
  sectionHeading,
} from "../../shared/ui/styles";
import { useHallRequests } from "./hall-queries";
import { ReserveRoomContent } from "./ReserveRoomPage";
import { RoomNavigation } from "./components/RoomNavigation";
import { HallDecisionDialog } from "./components/HallDecisionDialog";
import { ReviewRoomDialog } from "./components/ReviewRoomDialog";
import { Pagination } from "../../shared/ui/Pagination";
import { cairoDate, roomDate, roomDateTimeRange, roomSlotTime, useRoomNow } from "./time";

function HallAccess({ staff = false, children }: { staff?: boolean; children: ReactNode }) {
  const account = useAccount();
  if (account.isPending || account.isError)
    return (
      <QueryState
        pending={account.isPending}
        error={account.isError}
        retry={() => account.refetch()}
      />
    );
  if (!account.data) return <Navigate to="/login" replace />;
  if (
    !(staff ? ["administrator", "coordinator"] : ["advisor"]).includes(account.data.role) &&
    !(account.data.clubHead && !staff)
  )
    return <Navigate to="/" replace />;
  return children;
}
export function RequestHallPage() {
  return (
    <HallAccess>
      <ReserveRoomContent hall />
    </HallAccess>
  );
}
export function HallRequestsPage() {
  return (
    <HallAccess>
      <HallRequestsContent />
    </HallAccess>
  );
}
export function StaffHallRequestsPage() {
  return (
    <HallAccess staff>
      <HallRequestsContent staff />
    </HallAccess>
  );
}
const labels = {
  pending: "Pending approval",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  expired: "Expired",
};
export function HallRequestsContent({ staff = false }: { staff?: boolean }) {
  const [params, setParams] = useSearchParams(),
    target = params.get("request"),
    validTarget = target && /^[a-f\d]{24}$/i.test(target) ? target : null;
  const [status, setStatus] = useState<NonNullable<HallFilters["status"]>>(
      staff ? "pending" : "all",
    ),
    [offset, setOffset] = useState(0);
  const query = useHallRequests(
    {
      status: validTarget ? "all" : status,
      offset: validTarget ? 0 : offset,
      limit: 10,
      ...(validTarget ? { requestId: validTarget } : {}),
    },
    !target || !!validTarget,
  );
  const [selected, setSelected] = useState<{
      record: HallRequest;
      action: "approve" | "reject" | "withdraw";
    } | null>(null),
    [notice, setNotice] = useState("");
  const [inspect, setInspect] = useState<HallRequest | null>(null);
  const inspection = useQuery({
    queryKey: ["rooms", "hall-inspection", inspect?.roomId],
    queryFn: () => getStaffRoom(inspect!.roomId),
    enabled: !!inspect,
    retry: false,
  });
  const heading = useRef<HTMLHeadingElement>(null),
    now = useRoomNow();
  return (
    <div className={"mx-auto max-w-[1280px]"}>
      <header className={pageIntro}>
        <h1 className={pageTitle} tabIndex={-1} ref={heading}>
          {staff ? "Hall approval requests" : "My hall requests"}
        </h1>
      </header>
      <RoomNavigation staff={staff} />
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex items-center gap-2 text-sm font-medium text-muted">
          Status
          <span className="w-48">
            <select
              className={fieldInput}
              value={validTarget ? "all" : status}
              onChange={(event) => {
                setParams({});
                setStatus(event.target.value as typeof status);
                setOffset(0);
              }}
            >
              {Object.entries({ all: "All statuses", ...labels }).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </span>
        </label>
        <button
          className={iconButton}
          title="Refresh"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <Icon name="refresh" className="size-4" />
          <span className="sr-only">Refresh requests</span>
        </button>
        {target && (
          <button
            className={glassButton}
            onClick={() => {
              setParams({});
              setOffset(0);
            }}
          >
            Show all requests
          </button>
        )}
        <p className="max-w-sm text-xs leading-relaxed text-muted sm:ml-auto sm:text-right">
          Pending requests do not reserve the hall. Approval checks current availability and booking
          limits.
        </p>
      </div>
      {notice && (
        <p role="status" className="mb-4 border border-line bg-wash p-4 text-sm">
          {notice}
        </p>
      )}
      {target && !validTarget ? (
        <p role="alert">This request link is invalid. Choose Show all requests to continue.</p>
      ) : (
        <>
          <QueryState
            pending={query.isPending}
            error={query.isError}
            retry={() => query.refetch()}
          />
          {query.data && !query.isError && (
            <>
              <p className={query.data.total ? "mb-2 text-sm text-muted" : "sr-only"}>
                {query.data.total} {query.data.total === 1 ? "request" : "requests"}
              </p>
              {query.data.items.length > 0 && (
                <ul className={`${contentPanel} divide-y divide-line px-3 sm:px-4`}>
                  {query.data.items.map((record) => {
                    const current =
                      record.status === "pending" && Date.parse(record.startsAt) <= now
                        ? "expired"
                        : record.status;
                    return (
                      <li key={record.id} className="min-w-0 space-y-2 py-4">
                        <div className="flex flex-wrap items-center gap-3">
                          <h2 className={`${sectionHeading} wrap-anywhere`}>{record.roomCode}</h2>
                          <span
                            className={
                              current === "approved"
                                ? badge.success
                                : current === "rejected"
                                  ? badge.danger
                                  : badge.neutral
                            }
                          >
                            {labels[current]}
                          </span>
                        </div>
                        {record.eventId && (
                          <p className="text-sm [overflow-wrap:anywhere]">
                            Event:{" "}
                            {staff ? (
                              (record.eventTitle ?? "Event title unavailable")
                            ) : (
                              <Link
                                className="inline-flex min-h-11 items-center text-secondary underline"
                                to={`/events/${record.eventId}`}
                              >
                                {record.eventTitle ?? "View attached event"}
                              </Link>
                            )}
                          </p>
                        )}
                        {staff && (
                          <p className="break-words text-sm">
                            {record.organizerName || "Advisor account unavailable"}
                            {record.organizerEmail && (
                              <span className="text-muted"> · {record.organizerEmail}</span>
                            )}
                          </p>
                        )}
                        <p className="text-sm">
                          {roomDateTimeRange(record.startsAt, record.endsAt)} · {record.attendance}{" "}
                          {record.attendance === 1 ? "person" : "people"}
                        </p>
                        <p className="break-words whitespace-pre-wrap text-sm">{record.purpose}</p>
                        {record.reason && (
                          <p className="break-words text-sm">Reason: {record.reason}</p>
                        )}
                        {record.decidedAt && (
                          <p className="text-xs text-muted">
                            Updated {roomDate(record.decidedAt)} at {roomSlotTime(record.decidedAt)}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {current === "pending" &&
                            (staff ? (
                              <>
                                <button
                                  className={primaryButton}
                                  disabled={query.isFetching}
                                  onClick={() => setSelected({ record, action: "approve" })}
                                >
                                  Approve<span className="sr-only"> {record.roomCode}</span>
                                </button>
                                <button
                                  className={glassButton}
                                  disabled={query.isFetching}
                                  onClick={() => setSelected({ record, action: "reject" })}
                                >
                                  Reject<span className="sr-only"> {record.roomCode}</span>
                                </button>
                              </>
                            ) : (
                              <button
                                className={glassButton}
                                disabled={query.isFetching}
                                onClick={() => setSelected({ record, action: "withdraw" })}
                              >
                                Withdraw<span className="sr-only"> {record.roomCode}</span>
                              </button>
                            ))}
                          {staff && (
                            <button className={glassButton} onClick={() => setInspect(record)}>
                              Inspect availability
                              <span className="sr-only"> for {record.roomCode}</span>
                            </button>
                          )}
                          {record.reservationId && (
                            <Link
                              className={glassButton}
                              to={
                                staff
                                  ? `/room-management/reservations?reservation=${record.reservationId}`
                                  : `/rooms/reservations?reservation=${record.reservationId}`
                              }
                            >
                              View reservation
                            </Link>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!query.data.items.length && (
                <div className={contentPanel}>
                  <EmptyState
                    compact
                    icon="location"
                    title={
                      validTarget
                        ? "Request not found"
                        : status === "all"
                          ? staff
                            ? "No hall requests yet"
                            : "You haven’t requested a hall yet"
                          : `No ${labels[status].toLowerCase()} requests`
                    }
                    action={
                      !staff && !validTarget && status === "all" ? (
                        <Link className={primaryButton} to="/rooms/halls">
                          Request a hall
                        </Link>
                      ) : undefined
                    }
                  >
                    {validTarget
                      ? "This request is unavailable or you do not have access to it."
                      : status !== "all"
                        ? "Choose another status to see the rest."
                        : staff
                          ? "Requests from advisors and club heads appear here for approval."
                          : "Requests you send for lecture halls appear here with their approval status."}
                  </EmptyState>
                </div>
              )}
              <Pagination
                offset={validTarget ? 0 : offset}
                count={query.data.items.length}
                total={query.data.total}
                limit={10}
                pending={query.isFetching}
                onPage={setOffset}
              />
            </>
          )}
        </>
      )}
      {inspect && !inspection.data && (
        <section className="mt-4">
          <QueryState
            pending={inspection.isPending}
            error={inspection.isError}
            retry={() => inspection.refetch()}
          />
          <button className={glassButton} onClick={() => setInspect(null)}>
            Close inspector
          </button>
        </section>
      )}
      {inspect && inspection.data && (
        <ReviewRoomDialog
          room={inspection.data}
          initialDate={cairoDate(Date.parse(inspect.startsAt))}
          onClose={() => setInspect(null)}
          onDone={() => {
            setInspect(null);
            void query.refetch();
            setNotice("Hall permissions saved. Approval will recheck them.");
          }}
        />
      )}
      {selected && (
        <HallDecisionDialog
          {...selected}
          onClose={() => setSelected(null)}
          onReload={() => {
            setSelected(null);
            void query.refetch();
          }}
          onDone={(record) => {
            setNotice(`${record.roomCode}: ${labels[record.status]}.`);
            setSelected(null);
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
    </div>
  );
}
