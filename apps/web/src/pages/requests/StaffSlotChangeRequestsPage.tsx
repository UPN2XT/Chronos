import { StaffSlotChangeReviewDialog } from "./components/StaffSlotChangeReviewDialog";
import { RequestNavigation } from "./components/RequestNavigation";
import { SlotChangeComparison } from "./components/SlotChangeComparison";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import { QueryState } from "../../shared/ui/QueryState";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import { Dialog } from "../../shared/ui/Dialog";
import {
  DetailRow,
  DetailRows,
  PanelBody,
  PanelFooter,
  PanelHeader,
  PanelSection,
} from "../../shared/ui/SidePanel";
import {
  badge,
  cellSecondary,
  detailLabel,
  fieldInput,
  glassButton,
  glassPanel,
  pageIntro,
  pageTitle,
  iconLean,
  inputIcon,
  primaryButton,
  pulseDot,
} from "../../shared/ui/styles";
import { formatInstant, humanize } from "../../shared/ui/labels";
import { calendarDays } from "../schedules/calendar";
import {
  useStaffAdvisorOptions,
  useStaffCourseOptions,
  useStaffSlotChangeRequestDetails,
  useStaffSlotChangeRequests,
  type StaffSlotChangeRequest,
  type StaffSlotChangeRequestDetail,
  type StaffSlotChangeRequestFilters,
} from "./queries";

const statusBadge: Record<StaffSlotChangeRequest["status"], string> = {
  Pending: badge.warning,
  Approved: badge.success,
  Rejected: badge.danger,
  Withdrawn: badge.neutral,
};

type SlotDetails = StaffSlotChangeRequestDetail["currentSlot"];
type SlotCapacity = NonNullable<SlotDetails["capacity"]>;

const statusIcon: Record<
  StaffSlotChangeRequest["status"],
  "clock" | "check" | "close" | "chevronLeft"
> = {
  Pending: "clock",
  Approved: "check",
  Rejected: "close",
  Withdrawn: "chevronLeft",
};

const unresolvedChange: Record<
  Exclude<StaffSlotChangeRequest["status"], "Approved">,
  { title: string; description: string }
> = {
  Pending: {
    title: "Awaiting review",
    description: "A replacement group is chosen when the request is reviewed.",
  },
  Rejected: {
    title: "No replacement assigned",
    description: "The current slot stays in the student's schedule.",
  },
  Withdrawn: {
    title: "No replacement assigned",
    description: "The student withdrew this request before a decision.",
  },
};

function dayName(day: number) {
  return calendarDays.find((entry) => entry.day === day)?.name ?? "Day unavailable";
}

function SlotFacts({
  slot,
}: {
  slot: Pick<
    SlotDetails,
    "day" | "startTime" | "endTime" | "groupNumber" | "room" | "instructor" | "sessionNumber"
  >;
}) {
  return (
    <>
      <p className="text-base leading-snug font-semibold text-ink tabular-nums wrap-anywhere">
        {dayName(slot.day)}, {slot.startTime}–{slot.endTime}
      </p>
      <ul className="mt-2 space-y-1.5 text-sm text-muted">
        <li className="flex min-w-0 items-start gap-2 wrap-anywhere">
          <Icon name="location" className="mt-0.5 size-4 shrink-0 text-secondary" />
          Group {slot.groupNumber} · {slot.room}
        </li>
        <li className="flex min-w-0 items-start gap-2 wrap-anywhere">
          <Icon name="person" className="mt-0.5 size-4 shrink-0 text-secondary" />
          {slot.instructor ?? "Instructor not assigned"}
        </li>
        <li className="flex min-w-0 items-start gap-2 tabular-nums">
          <Icon name="calendar" className="mt-0.5 size-4 shrink-0 text-secondary" />
          Session {slot.sessionNumber}
        </li>
      </ul>
    </>
  );
}

function CapacityMeter({ capacity }: { capacity: SlotCapacity | null }) {
  if (!capacity) {
    return (
      <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
        Capacity details are unavailable for this slot.
      </p>
    );
  }
  const { assignedStudentCount, maximumCapacity, remainingCapacity } = capacity;
  const filled =
    maximumCapacity > 0 ? Math.min(100, (assignedStudentCount / maximumCapacity) * 100) : 100;
  const full = remainingCapacity === 0;
  const nearlyFull = !full && remainingCapacity / Math.max(maximumCapacity, 1) <= 0.15;
  const barColor = full ? "bg-red-700" : nearlyFull ? "bg-amber-600" : "bg-accent";
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span id="slot-capacity-label" className="text-xs font-medium text-muted">
          Seats
        </span>
        {full ? (
          <span className={badge.danger}>Full</span>
        ) : nearlyFull ? (
          <span className={badge.warning}>Almost full</span>
        ) : null}
      </div>
      <div
        role="meter"
        aria-labelledby="slot-capacity-label"
        aria-valuemin={0}
        aria-valuemax={maximumCapacity}
        aria-valuenow={Math.min(assignedStudentCount, maximumCapacity)}
        aria-valuetext={`${assignedStudentCount} of ${maximumCapacity} seats assigned`}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line/70"
      >
        <div
          className={`h-full origin-left rounded-full ${barColor} motion-safe:animate-draw-x`}
          style={{ width: `${filled}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-muted tabular-nums">
        {assignedStudentCount} assigned · {maximumCapacity} capacity · {remainingCapacity} remaining
      </p>
    </div>
  );
}

function SlotChangeVisual({ request }: { request: StaffSlotChangeRequestDetail }) {
  const replacement = request.replacementSlot;
  const pendingChange = request.status === "Approved" ? null : unresolvedChange[request.status];
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch">
      <div className="min-w-0 rounded-lg border border-line bg-surface/70 p-4">
        <p className="mb-2 text-xs font-semibold text-muted">Current slot · at submission</p>
        <SlotFacts slot={request.currentSlot} />
        <CapacityMeter capacity={request.currentSlot.capacity} />
      </div>
      <div aria-hidden="true" className="grid place-items-center">
        <span className="grid size-8 place-items-center rounded-full border border-line bg-white text-accent">
          <Icon name="arrow" className="size-4 rotate-90 sm:rotate-0" />
        </span>
      </div>
      {replacement ? (
        <div className="min-w-0 rounded-lg border border-accent/40 bg-wash p-4">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-secondary">
            <Icon name="check" className="size-4 shrink-0" />
            Approved replacement
          </p>
          <SlotFacts slot={replacement} />
        </div>
      ) : (
        <div className="min-w-0 rounded-lg border border-dashed border-line p-4">
          <p className="mb-2 text-xs font-semibold text-muted">Requested change</p>
          <p className="text-base leading-snug font-semibold text-ink">{pendingChange?.title}</p>
          <p className="mt-1 text-sm text-muted">{pendingChange?.description}</p>
        </div>
      )}
    </div>
  );
}

function NoteBlock({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return (
    <p
      className={`border-l-2 pl-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere ${muted ? "border-line text-muted" : "border-accent/50 text-ink"}`}
    >
      {children}
    </p>
  );
}

function SlotChangeRequestDrawer({
  requestId,
  enabled,
  onClose,
  onReview,
}: {
  requestId: string;
  enabled: boolean;
  onClose: () => void;
  onReview: () => void;
}) {
  const details = useStaffSlotChangeRequestDetails(requestId, enabled);
  const request = details.data;
  const prerequisites = request?.course.prerequisites ?? [];

  return (
    <Dialog labelledBy="staff-slot-change-detail-title" onClose={onClose} placement="drawer">
      <PanelHeader
        titleId="staff-slot-change-detail-title"
        context="Slot-change request"
        title="Request details"
        meta={
          request ? (
            <>
              {request.student.fullName} · Submitted{" "}
              <time dateTime={request.submittedAt} className="tabular-nums">
                {formatInstant(request.submittedAt)}
              </time>
            </>
          ) : undefined
        }
        closeLabel="Close request details"
      />
      <PanelBody>
        {!request && (
          <div className="pt-5">
            <QueryState
              pending={details.isPending}
              error={details.isError}
              retry={() => details.refetch()}
              variant="compact"
              pendingMessage="Loading request details…"
              errorMessage={details.error?.message ?? "Could not load request details."}
            />
          </div>
        )}

        {request && (
          <div className="motion-safe:animate-rise">
            <PanelSection label="Request summary">
              <span className={statusBadge[request.status]}>
                <Icon name={statusIcon[request.status]} className="size-3.5 shrink-0" />
                {request.status}
              </span>
              <h3 className="mt-3 text-lg leading-snug font-semibold tracking-tight text-ink wrap-anywhere">
                {request.course.code} · {request.course.name}
              </h3>
              <div className="mt-4">
                <DetailRows>
                  <DetailRow label="Student ID" className="tabular-nums">
                    {request.student.studentId ?? "Not available"}
                  </DetailRow>
                  <DetailRow label="Component">{humanize(request.componentType)}</DetailRow>
                  <DetailRow label="Course type and credits">
                    {humanize(request.course.courseType)} ·{" "}
                    <span className="tabular-nums">{request.course.creditHours ?? "—"}</span>{" "}
                    credits
                  </DetailRow>
                  <DetailRow label="Faculty">{request.course.faculty}</DetailRow>
                </DetailRows>
              </div>
            </PanelSection>

            <PanelSection title="Slot change">
              <SlotChangeVisual request={request} />
            </PanelSection>

            <PanelSection title="Student preference">
              {request.preferenceNote ? (
                <NoteBlock>{request.preferenceNote}</NoteBlock>
              ) : (
                <NoteBlock muted>No preference note provided.</NoteBlock>
              )}
            </PanelSection>

            {prerequisites.length > 0 && (
              <PanelSection title="Prerequisites">
                <ul className="flex flex-wrap gap-2" aria-label="Prerequisite courses">
                  {prerequisites.map((prerequisite) => (
                    <li
                      key={prerequisite}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 font-mono text-sm font-semibold text-ink"
                    >
                      <Icon name="book" className="size-4 text-secondary" />
                      {prerequisite}
                    </li>
                  ))}
                </ul>
              </PanelSection>
            )}

            {request.responseNote && (
              <PanelSection title="Staff response">
                <NoteBlock>{request.responseNote}</NoteBlock>
              </PanelSection>
            )}

            <SlotChangeComparison key={requestId} requestId={requestId} />
          </div>
        )}
      </PanelBody>
      {request && (
        <PanelFooter>
          {request.alternatives ? (
            <button
              type="button"
              className={`${primaryButton} w-full min-[400px]:w-auto`}
              onClick={onReview}
            >
              Review request
              <Icon name="arrow" className={`size-4 ${iconLean}`} />
            </button>
          ) : (
            <p className="mr-auto text-sm text-muted">
              Approve and reject actions will be available here.
            </p>
          )}
        </PanelFooter>
      )}
    </Dialog>
  );
}

function SlotChangeRequestRow({
  request,
  onSelect,
  onReview,
}: {
  request: StaffSlotChangeRequest;
  onSelect: (requestId: string) => void;
  onReview: (requestId: string) => void;
}) {
  const dayName =
    calendarDays.find((day) => day.day === request.currentSlot.day)?.name ?? "Day unavailable";

  return (
    <article className="relative px-4 py-4 transition-colors duration-150 ease-out hover:bg-surface/70 sm:px-5">
      <button
        type="button"
        className="absolute inset-0 z-10 cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        aria-label={`Open request from ${request.student.fullName}, ${request.course.code}, ${request.status}`}
        onClick={() => onSelect(request.id)}
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold break-words text-ink">
              {request.student.fullName}
            </h2>
            <p className={cellSecondary}>
              Student ID: {request.student.studentId ?? "Not available"}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-sm break-words text-ink">
              {request.course.code} · {request.course.name}
            </p>
            <p className={`${cellSecondary} break-words`}>
              {dayName}, {request.currentSlot.startTime}–{request.currentSlot.endTime} · Group{" "}
              {request.currentSlot.groupNumber} · {request.currentSlot.room}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="text-right">
            <span className={statusBadge[request.status]}>
              {request.status === "Pending" && <span className={pulseDot} />}
              {request.status}
            </span>
            <p className={cellSecondary}>{formatInstant(request.submittedAt)}</p>
          </div>
          <button
            type="button"
            className={`${glassButton} relative z-20`}
            onClick={() => onReview(request.id)}
            aria-label={`Review request from ${request.student.fullName}, ${request.course.code}`}
          >
            Review
            <Icon name="arrow" className={`size-4 ${iconLean}`} />
          </button>
        </div>
      </div>
    </article>
  );
}

export function StaffSlotChangeRequestsPage() {
  const account = useAccount();
  const role = account.data?.role;
  const isAdvisor = role === "advisor";
  const isCoordinator = role === "coordinator";
  const canViewRequests = isAdvisor || isCoordinator;
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StaffSlotChangeRequestFilters["status"] | "">("");
  const [advisor, setAdvisor] = useState("");
  const [course, setCourse] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  // The open request lives in the `request` query parameter so notification links can open it.
  // Only the request ID is stored there; filters stay in component state, as before.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedRequestId = searchParams.get("request") || null;
  const [reviewRequestId, setReviewRequestId] = useState<string | null>(null);
  function setSelectedRequestId(requestId: string | null) {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (requestId) next.set("request", requestId);
        else next.delete("request");
        return next;
      },
      { replace: true },
    );
  }
  const courses = useStaffCourseOptions(canViewRequests);
  const advisors = useStaffAdvisorOptions(isCoordinator);

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(searchText.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [searchText]);

  const filters: StaffSlotChangeRequestFilters = {
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(isCoordinator && advisor ? { advisor } : {}),
    ...(course ? { course } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  };
  const hasActiveFilters = Object.keys(filters).length > 0;
  const requests = useStaffSlotChangeRequests(canViewRequests, filters);

  const { page, pagination } = usePagedList(requests.data ?? [], 20, JSON.stringify(filters));

  function clearFilters() {
    setSearchText("");
    setSearch("");
    setStatus("");
    setAdvisor("");
    setCourse("");
    setStartDate("");
    setEndDate("");
  }

  if (account.isPending) {
    return (
      <p role="status" className="text-sm text-muted">
        Checking your access…
      </p>
    );
  }
  if (account.isError) {
    return (
      <div className={`${glassPanel} p-6`}>
        <p role="alert" className="text-sm text-ink">
          Could not check your account access.
        </p>
        <button type="button" onClick={() => account.refetch()} className={`${glassButton} mt-4`}>
          Retry
        </button>
      </div>
    );
  }
  if (!canViewRequests) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5">
      <header className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Slot-change requests</h1>
          <p className="mt-2 text-sm text-muted">
            {isAdvisor
              ? "Your students asked to move one lecture, tutorial or lab. Review each to approve a replacement group or reject it."
              : "Students asked to move one lecture, tutorial or lab. Review each to approve a replacement group or reject it."}
          </p>
        </div>
      </header>
      {isCoordinator && <RequestNavigation />}

      <FilterBar
        label="Search and filter requests"
        search={
          <div>
            <label className="sr-only" htmlFor="request-search">
              Search student ID, student name, or course code
            </label>
            <div className="group relative flex items-center">
              <Icon name="search" className={`size-4 ${inputIcon}`} />
              <input
                id="request-search"
                className={`${fieldInput} pl-9`}
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Student ID, name or course code"
              />
            </div>
          </div>
        }
        activeCount={[status, advisor, course, startDate, endDate].filter(Boolean).length}
        onClear={clearFilters}
        status={
          requests.data
            ? `${requests.data.length} ${requests.data.length === 1 ? "request" : "requests"}`
            : ""
        }
      >
        <div>
          <label className={detailLabel} htmlFor="request-status">
            Request status
          </label>
          <select
            id="request-status"
            className={fieldInput}
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as StaffSlotChangeRequestFilters["status"] | "")
            }
          >
            <option value="">All statuses</option>
            <option value="Pending">Pending requests</option>
            <option value="Approved">Approved requests</option>
            <option value="Rejected">Rejected requests</option>
            <option value="Withdrawn">Withdrawn requests</option>
          </select>
        </div>
        {isCoordinator && (
          <div>
            <label className={detailLabel} htmlFor="request-advisor">
              Advisor
            </label>
            <select
              id="request-advisor"
              className={fieldInput}
              value={advisor}
              onChange={(event) => setAdvisor(event.target.value)}
              disabled={advisors.isPending || advisors.isError}
            >
              <option value="">{advisors.isPending ? "Loading Advisors…" : "All Advisors"}</option>
              {advisors.data?.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.fullName}
                </option>
              ))}
            </select>
            {advisors.isError && (
              <div className="mt-2 space-y-2" role="alert">
                <p className="text-xs text-rose-700">{advisors.error.message}</p>
                <button
                  type="button"
                  className={glassButton}
                  onClick={() => void advisors.refetch()}
                >
                  Retry loading Advisors
                </button>
              </div>
            )}
          </div>
        )}
        <div>
          <label className={detailLabel} htmlFor="request-course">
            Course
          </label>
          <select
            id="request-course"
            className={fieldInput}
            value={course}
            onChange={(event) => setCourse(event.target.value)}
            disabled={courses.isPending || courses.isError}
          >
            <option value="">{courses.isPending ? "Loading courses…" : "All courses"}</option>
            {courses.data?.map((option) => (
              <option key={option.id} value={option.id}>
                {option.code} · {option.name}
              </option>
            ))}
          </select>
          {courses.isError && (
            <div className="mt-2 space-y-2" role="alert">
              <p className="text-xs text-rose-700">{courses.error.message}</p>
              <button type="button" className={glassButton} onClick={() => void courses.refetch()}>
                Retry loading courses
              </button>
            </div>
          )}
        </div>
        <div>
          <label className={detailLabel} htmlFor="request-start-date">
            Submitted from
          </label>
          <input
            id="request-start-date"
            className={fieldInput}
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>
        <div>
          <label className={detailLabel} htmlFor="request-end-date">
            Submitted through
          </label>
          <input
            id="request-end-date"
            className={fieldInput}
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </div>
      </FilterBar>

      <QueryState
        pending={requests.isPending}
        error={requests.isError}
        retry={() => requests.refetch()}
        pendingMessage="Loading slot-change requests…"
        errorMessage={requests.error?.message ?? "Could not load slot-change requests."}
      />

      {requests.data && requests.data.length === 0 && (
        <section className={`${glassPanel} p-6`} aria-live="polite">
          <h2 className="text-sm font-semibold text-ink">
            {hasActiveFilters ? "No matching requests" : "No slot-change requests"}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {hasActiveFilters
              ? "No requests match these search and filter options. Clear filters to view the full list."
              : isAdvisor
                ? "There are no slot-change requests from your assigned advising students."
                : "No advising-student slot-change requests have been submitted."}
          </p>
        </section>
      )}

      {requests.data && requests.data.length > 0 && (
        <section className={`${glassPanel} overflow-hidden`} aria-label="Slot-change request list">
          <h2 className="sr-only">Requests</h2>
          <div aria-busy={requests.isFetching} className="divide-y divide-line/70">
            {page.map((request) => (
              <SlotChangeRequestRow
                key={request.id}
                request={request}
                onSelect={setSelectedRequestId}
                onReview={setReviewRequestId}
              />
            ))}
          </div>
          <Pagination
            label="Request pages"
            className="border-t border-line px-4 py-3"
            {...pagination}
          />
        </section>
      )}

      {selectedRequestId && (
        <SlotChangeRequestDrawer
          requestId={selectedRequestId}
          enabled={canViewRequests}
          onClose={() => setSelectedRequestId(null)}
          onReview={() => {
            setReviewRequestId(selectedRequestId);
            setSelectedRequestId(null);
          }}
        />
      )}
      {reviewRequestId && (
        <StaffSlotChangeReviewDialog
          key={reviewRequestId}
          requestId={reviewRequestId}
          onClose={() => setReviewRequestId(null)}
        />
      )}
    </div>
  );
}
