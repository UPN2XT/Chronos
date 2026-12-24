import { useState, useMemo, useEffect, useRef, type FormEvent } from "react";
import { Link } from "react-router";
import { useAccount } from "../accounts/session";
import {
  useEligibleSwapRequests,
  useMySwapRequests,
  useSwapDestinations,
  useSubmitSwapRequest,
  useWithdrawSwapRequest,
  type EligibleSwapRequestView,
  type MySwapRequestView,
} from "../../shared/api/requests";
import { useCompleteSwapRequest } from "../../shared/api/swap-completion";
import { useScheduleStudents } from "../../shared/api/schedules";
import { QueryState } from "../../shared/ui/QueryState";
import { Icon } from "../../shared/ui/Icon";
import { ConfirmDialog } from "../../shared/ui/Dialog";
import {
  badge,
  cellSecondary,
  glassButton,
  fieldInput,
  primaryButton,
  glassPanel,
  pageIntro,
  pageSubtitle,
  pageTitle,
  iconLeanBack,
  iconTurn,
  pulseDot,
  spinner,
} from "../../shared/ui/styles";
import { DestinationGroupCard } from "./components/DestinationGroupCard";
import { NormalStudentPicker } from "./components/NormalStudentPicker";
import { MarketplaceSection } from "./components/MarketplaceSection";
import { CoordinatorMarketplaceSection } from "./components/CoordinatorMarketplaceSection";
import { formatInstant } from "../../shared/ui/labels";
import { calendarDays } from "../schedules/calendar";

const requestStatusBadge: Record<MySwapRequestView["status"], string> = {
  Open: badge.warning,
  Completed: badge.success,
  Withdrawn: badge.neutral,
  Expired: badge.danger,
};

function groupRoute(current: { groupNumber: string }, desired: { groupNumber: string }[]) {
  return `Group ${current.groupNumber} → ${desired.map((group) => `Group ${group.groupNumber}`).join(", ")}`;
}

type DisplayGroupDetails = MySwapRequestView["currentGroup"] & {
  assignments?: EligibleSwapRequestView["currentGroup"]["assignments"];
};

function SwapRequestGroupDetails({ title, group }: { title: string; group: DisplayGroupDetails }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-muted">{title}</p>
          <h3 className="mt-1 text-sm font-semibold text-ink">Group {group.groupNumber}</h3>
          <p className="mt-0.5 text-xs text-muted">
            {group.major ?? "Major unavailable"} · Semester {group.semester ?? "—"} ·{" "}
            {group.sessions.length} weekly sessions
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {group.courseCodes.map((code) => (
          <span key={code} className="text-sm font-semibold text-ink">
            {code}
          </span>
        ))}
        {group.courseCodes.length === 0 && (
          <span className="text-xs text-muted">Course details unavailable.</span>
        )}
      </div>

      {group.assignments && group.assignments.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-ink">Assigned slots</p>
          <ul className="mt-1 space-y-1 text-xs text-muted">
            {group.assignments.map((assignment) => (
              <li key={assignment.courseCode}>
                <span className="font-semibold text-ink">{assignment.courseCode}:</span>{" "}
                {assignment.slotIds.length > 0 ? assignment.slotIds.join(", ") : "No slot IDs"}
              </li>
            ))}
          </ul>
        </div>
      )}

      {group.sessions.length > 0 && (
        <details className="mt-3">
          <summary className="group inline-flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-secondary transition-colors duration-150 hover:text-accent [&::-webkit-details-marker]:hidden">
            View weekly schedule
            <Icon name="chevronRight" className={`size-3.5 ${iconTurn}`} />
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs text-muted motion-safe:animate-fade-in">
            {group.sessions.map((session) => (
              <li key={`${session.id}-${session.day}-${session.startTime}`}>
                {calendarDays.find((day) => day.day === session.day)?.name ?? "Day"} ·{" "}
                {session.startTime}–{session.endTime} · {session.courseName} · {session.room}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function EligibleSwapRequestCard({
  request,
  onCompleted,
}: {
  request: EligibleSwapRequestView;
  onCompleted: (newGroupNumber: string) => void;
}) {
  const completeSwapRequest = useCompleteSwapRequest((result) =>
    onCompleted(result.newGroupNumber),
  );

  return (
    <article className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">Anonymous Student</h3>
          <p className={cellSecondary}>
            {groupRoute(request.currentGroup, request.desiredGroups)} · submitted{" "}
            {formatInstant(request.submittedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className={requestStatusBadge[request.status]}>
            {request.status === "Open" && <span className={pulseDot} />}
            {request.status}
          </span>
          <button
            type="button"
            className={primaryButton}
            disabled={completeSwapRequest.isPending}
            onClick={() => {
              completeSwapRequest.reset();
              completeSwapRequest.mutate(request.id);
            }}
          >
            {completeSwapRequest.isPending && completeSwapRequest.variables === request.id ? (
              <>
                <span aria-hidden="true" className={spinner} />
                Completing swap…
              </>
            ) : (
              "Complete Swap"
            )}
          </button>
        </div>
      </div>
      {completeSwapRequest.isError && completeSwapRequest.variables === request.id && (
        <p className="mt-3 text-sm text-rose-700 motion-safe:animate-fade-in" role="alert">
          {completeSwapRequest.error.message}
        </p>
      )}
      <details className="mt-3">
        <summary className="group inline-flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-secondary transition-colors duration-150 hover:text-accent [&::-webkit-details-marker]:hidden">
          View group details
          <Icon name="chevronRight" className={`size-3.5 ${iconTurn}`} />
        </summary>
        <div className="mt-3 grid gap-6 motion-safe:animate-fade-in lg:grid-cols-2">
          <SwapRequestGroupDetails title="Current group" group={request.currentGroup} />
          {request.desiredGroups.map((group) => (
            <SwapRequestGroupDetails
              key={`${request.id}-${group.groupNumber}`}
              title="Desired group option"
              group={group}
            />
          ))}
        </div>
      </details>
    </article>
  );
}

export function RequestsPage() {
  const account = useAccount();
  const role = account.data?.role ?? "";
  const isNormalStudent = role === "normal-student";
  const isStaff = role === "coordinator" || role === "administrator";
  const isAdvisingStudent = role === "advising-student";
  const eligibleSwapRequestsQuery = useEligibleSwapRequests(isNormalStudent);
  const mySwapRequestsQuery = useMySwapRequests(isNormalStudent);
  const withdrawSwapRequest = useWithdrawSwapRequest();
  const [withdrawTarget, setWithdrawTarget] = useState<MySwapRequestView | null>(null);
  const [withdrawNotice, setWithdrawNotice] = useState("");
  const [swapCompletionNotice, setSwapCompletionNotice] = useState("");

  const [selectedStudentId, setSelectedStudentId] = useState<string>("");
  const [studentSearch, setStudentSearch] = useState("");
  const [pendingFocus, setPendingFocus] = useState<"switcher" | "search" | null>(null);
  const studentSelectRef = useRef<HTMLSelectElement>(null);
  const studentSearchRef = useRef<HTMLInputElement>(null);

  // The picker and the switcher replace each other, so keep focus on the control that
  // took over instead of letting it fall back to the page body.
  function selectStudent(id: string, focusTarget: "switcher" | "search") {
    setSelectedStudentId(id);
    setPendingFocus(id ? focusTarget : "search");
  }

  useEffect(() => {
    if (!pendingFocus) return;
    if (pendingFocus === "switcher") studentSelectRef.current?.focus();
    else studentSearchRef.current?.focus();
    setPendingFocus(null);
  }, [pendingFocus, selectedStudentId]);

  const studentsQuery = useScheduleStudents(isStaff);
  const normalStudents = useMemo(() => {
    return (studentsQuery.data ?? []).filter((s) => s.studentType === "normal-student");
  }, [studentsQuery.data]);

  const targetStudentId = isStaff ? selectedStudentId || null : null;
  const swapDestinationsQuery = useSwapDestinations(
    targetStudentId,
    isNormalStudent || (isStaff && Boolean(targetStudentId)),
  );

  const data = swapDestinationsQuery.data;
  const destinationGroups = useMemo(() => data?.destinationGroups ?? [], [data?.destinationGroups]);
  const [selectedGroupNumbers, setSelectedGroupNumbers] = useState<string[]>([]);
  const [requestNotice, setRequestNotice] = useState("");
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const submitSwapRequest = useSubmitSwapRequest();

  useEffect(() => {
    const eligibleNumbers = new Set(destinationGroups.map((group) => group.groupNumber));
    setSelectedGroupNumbers((current) =>
      current.filter((groupNumber) => eligibleNumbers.has(groupNumber)),
    );
  }, [data?.student.id, destinationGroups]);

  // Deadline formatting in Africa/Cairo
  const formattedDeadline = useMemo(() => {
    if (!data?.term?.swapDeadline) return null;
    return formatInstant(data.term.swapDeadline);
  }, [data?.term?.swapDeadline]);

  const isWindowOpen = useMemo(() => {
    if (!data?.term?.swapDeadline) return true;
    return new Date() <= new Date(data.term.swapDeadline);
  }, [data?.term?.swapDeadline]);

  function toggleDesiredGroup(groupNumber: string, selected: boolean) {
    setRequestNotice("");
    submitSwapRequest.reset();
    setSelectedGroupNumbers((current) =>
      selected
        ? current.includes(groupNumber)
          ? current
          : [...current, groupNumber]
        : current.filter((currentGroup) => currentGroup !== groupNumber),
    );
  }

  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isNormalStudent || !isWindowOpen || selectedGroupNumbers.length === 0) return;

    setRequestNotice("");
    submitSwapRequest.mutate(
      { desiredGroups: selectedGroupNumbers },
      {
        onSuccess: (request) => {
          setRequestSubmitted(true);
          setRequestNotice(
            `Swap request submitted for group${request.desiredGroups.length === 1 ? "" : "s"} ${request.desiredGroups.join(", ")}.`,
          );
        },
      },
    );
  }

  return (
    <div className={`mx-auto w-full max-w-[1280px] space-y-6`}>
      {/* Page Intro */}
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Whole-schedule swap</h1>
          <p className={pageSubtitle}>
            {isNormalStudent
              ? "Trade your whole weekly schedule with a student in another group. Pick a group, submit a request, and the swap completes when someone accepts."
              : "See which standard groups a normal student could move to, and follow proposed exchanges."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/timetable" className={glassButton}>
            <Icon name="calendar" />
            Timetable
          </Link>
          {isNormalStudent && (
            <a href="#smart-matches" className={glassButton}>
              <Icon name="swap" />
              Smart matches
            </a>
          )}
        </div>
      </div>

      {/* Advising student notice */}
      {isAdvisingStudent && (
        <section aria-label="Advising student notice" className={`${glassPanel} p-6`}>
          <div className="flex items-start gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-ink">
                Whole-schedule swap is for Normal Students
              </h2>
              <p className="text-sm text-muted">
                Advising students receive tailored schedules created through advisor review and
                slot-change petitions rather than standard cohort swapping.
              </p>
              <div className="pt-3">
                <Link to="/timetable" className={glassButton}>
                  View Your Advising Timetable
                </Link>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Staff: browse normal students, then switch between them */}
      {isStaff && (studentsQuery.isPending || studentsQuery.isError) && (
        <QueryState
          pending={studentsQuery.isPending}
          error={studentsQuery.isError}
          retry={() => studentsQuery.refetch()}
          pendingMessage="Loading normal students…"
          errorMessage="We couldn’t load the normal students."
        />
      )}

      {isStaff && studentsQuery.data && !selectedStudentId && (
        <NormalStudentPicker
          students={normalStudents}
          search={studentSearch}
          onSearchChange={setStudentSearch}
          onSelect={(id) => selectStudent(id, "switcher")}
          searchRef={studentSearchRef}
        />
      )}

      {isStaff && studentsQuery.data && selectedStudentId && (
        <section
          aria-label="Selected normal student"
          className={`${glassPanel} flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:p-5`}
        >
          <div className="min-w-0 flex-1">
            <label htmlFor="normal-student-selector" className="mb-1.5 block text-xs font-semibold">
              Normal student
            </label>
            <select
              ref={studentSelectRef}
              id="normal-student-selector"
              className={`${fieldInput} sm:max-w-xl`}
              value={selectedStudentId}
              onChange={(e) => selectStudent(e.target.value, "switcher")}
            >
              <option value="">Choose a normal student...</option>
              {normalStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} · {s.studentId ?? "No ID"}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className={glassButton} onClick={() => selectStudent("", "search")}>
            <Icon name="chevronLeft" className={`size-4 ${iconLeanBack}`} />
            All normal students
          </button>
        </section>
      )}

      {/* Loading / Error states for swap query */}
      {(isNormalStudent || (isStaff && Boolean(targetStudentId))) && (
        <>
          <QueryState
            pending={swapDestinationsQuery.isPending}
            error={swapDestinationsQuery.isError}
            retry={() => swapDestinationsQuery.refetch()}
          />

          {swapDestinationsQuery.isError && (
            <div role="alert" className={`${glassPanel} p-6 text-sm text-muted`}>
              {swapDestinationsQuery.error.message}
            </div>
          )}

          {data && (
            <div
              key={data.student.id}
              className="grid gap-6 motion-safe:animate-fade-in xl:grid-cols-[18rem_minmax(0,1fr)] xl:items-start"
            >
              {/* Current schedule beside the destinations */}
              <aside
                aria-label="Current Student Schedule Summary"
                className={`${glassPanel} grid gap-5 p-5 sm:grid-cols-2 xl:grid-cols-1`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-muted">Current group</p>
                  <p className="mt-1 text-xl font-semibold text-ink">
                    {data.student.currentGroupNumber
                      ? `Group ${data.student.currentGroupNumber}`
                      : "Not assigned to a group"}
                  </p>
                  <p className="mt-1 text-sm break-words text-muted">
                    {data.student.fullName} · {data.student.studentId ?? "ID pending"}
                  </p>

                  <h2 className="mt-4 text-xs font-semibold text-muted">
                    Registered subjects ({data.student.registeredCourseCodes.length})
                  </h2>
                  {data.student.registeredCourseCodes.length > 0 ? (
                    <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                      {data.student.registeredCourseCodes.map((code) => (
                        <li key={code} className="text-sm font-semibold text-ink">
                          {code}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-sm text-muted">No registered subjects.</p>
                  )}
                </div>

                {data.term && (
                  <div className="min-w-0 border-t border-line pt-5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5 xl:border-t xl:border-l-0 xl:pt-5 xl:pl-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-ink">Swap window</h2>
                      <span className={isWindowOpen ? badge.success : badge.danger}>
                        {isWindowOpen && <span className={pulseDot} />}
                        {isWindowOpen ? "Window Active" : "Window Closed"}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-muted">
                      Swapping deadline: {formattedDeadline} (Cairo Time)
                    </p>
                    <p className="mt-3 text-xs font-semibold text-muted">Term</p>
                    <p className="mt-0.5 text-sm font-semibold text-ink">
                      {data.term.name} · {data.term.academicYear}
                    </p>
                  </div>
                )}
              </aside>

              <form onSubmit={submitRequest} className="min-w-0">
                {/* Destination Groups List */}
                <section aria-label="Eligible Destination Groups" className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-1">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-ink">Eligible destination groups</h2>
                      <p className="text-xs text-muted">
                        Standard schedule groups for {data.term?.name ?? "this term"} whose
                        registered subjects match {isNormalStudent ? "yours" : "this student’s"}{" "}
                        exactly.
                      </p>
                    </div>
                    <span className="text-sm font-semibold text-muted">
                      {destinationGroups.length}{" "}
                      {destinationGroups.length === 1 ? "group" : "groups"} available
                    </span>
                  </div>

                  {destinationGroups.length === 0 ? (
                    <div
                      className={`${glassPanel} flex flex-col items-center justify-center p-8 text-center sm:p-10`}
                    >
                      <h3 className="text-sm font-bold text-ink">
                        No Eligible Destination Groups Found
                      </h3>
                      <p className="mt-1 max-w-md text-xs text-muted">
                        There are currently no other published standard schedule groups in{" "}
                        {data.term?.name ?? "this term"} with the exact same set of registered
                        courses ({data.student.registeredCourseCodes.join(", ")}).
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {destinationGroups.map((group) => (
                        <DestinationGroupCard
                          key={group.templateId}
                          group={group}
                          selected={selectedGroupNumbers.includes(group.groupNumber)}
                          {...(isNormalStudent
                            ? {
                                onSelectionChange: (selected: boolean) =>
                                  toggleDesiredGroup(group.groupNumber, selected),
                              }
                            : {})}
                          selectionDisabled={
                            !isWindowOpen || submitSwapRequest.isPending || requestSubmitted
                          }
                        />
                      ))}
                    </div>
                  )}
                </section>

                {isNormalStudent && data.term && (
                  <div
                    className={`${glassPanel} mt-5 flex flex-wrap items-center justify-between gap-4 p-5`}
                  >
                    <div>
                      <h2 className="text-sm font-bold text-ink">
                        Submit a whole-schedule swap request
                      </h2>
                      <p className="mt-1 text-xs text-muted">
                        Select one or more eligible destination groups. Your current group and
                        processed schedule are attached automatically.
                      </p>
                      <p
                        key={selectedGroupNumbers.length}
                        className="mt-2 text-xs font-semibold text-muted motion-safe:animate-badge-pop"
                      >
                        {selectedGroupNumbers.length} destination group
                        {selectedGroupNumbers.length === 1 ? "" : "s"} selected
                      </p>
                    </div>
                    <button
                      className={primaryButton}
                      disabled={
                        !isWindowOpen ||
                        selectedGroupNumbers.length === 0 ||
                        submitSwapRequest.isPending ||
                        requestSubmitted
                      }
                      type="submit"
                    >
                      {submitSwapRequest.isPending ? (
                        <>
                          <span aria-hidden="true" className={spinner} />
                          Submitting…
                        </>
                      ) : requestSubmitted ? (
                        "Request submitted"
                      ) : (
                        "Submit swap request"
                      )}
                    </button>
                    {!isWindowOpen && (
                      <p className="w-full text-sm font-medium text-rose-700" role="status">
                        The whole-schedule swap deadline has passed.
                      </p>
                    )}
                    {requestNotice && (
                      <p
                        className="w-full text-sm font-medium text-emerald-700 motion-safe:animate-fade-in"
                        role="status"
                      >
                        {requestNotice}
                      </p>
                    )}
                    {submitSwapRequest.isError && (
                      <p className="w-full text-sm font-medium text-rose-700" role="alert">
                        {submitSwapRequest.error.message}
                      </p>
                    )}
                  </div>
                )}
              </form>
            </div>
          )}
        </>
      )}

      {isNormalStudent && (
        <div id="smart-matches" className="scroll-mt-24">
          <MarketplaceSection />
        </div>
      )}

      {isNormalStudent && (
        <section
          aria-labelledby="eligible-swap-requests-heading"
          className={`${glassPanel} space-y-4 p-5 sm:p-6`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="eligible-swap-requests-heading" className="text-base font-bold text-ink">
                Available Swap Requests
              </h2>
              <p className="mt-1 text-xs text-muted">
                Open requests for your current group from students with the same processed course
                set and academic term. Requester identities are hidden.
              </p>
            </div>
            <span className="text-sm font-semibold text-muted">
              {eligibleSwapRequestsQuery.data?.length ?? 0} available
            </span>
          </div>

          <QueryState
            pending={eligibleSwapRequestsQuery.isPending}
            error={eligibleSwapRequestsQuery.isError}
            retry={() => eligibleSwapRequestsQuery.refetch()}
          />
          {eligibleSwapRequestsQuery.isError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              {eligibleSwapRequestsQuery.error.message}
            </div>
          )}
          {eligibleSwapRequestsQuery.data?.length === 0 && (
            <div className="py-5 text-sm text-muted">
              <h3 className="text-sm font-semibold text-ink">No available swap requests</h3>
              <p className="mt-1 text-xs text-muted">
                Eligible open requests will appear here without the requester’s personal details.
              </p>
            </div>
          )}
          {eligibleSwapRequestsQuery.data && eligibleSwapRequestsQuery.data.length > 0 && (
            <div className="divide-y divide-line/70">
              {eligibleSwapRequestsQuery.data.map((request) => (
                <EligibleSwapRequestCard
                  key={request.id}
                  request={request}
                  onCompleted={(newGroupNumber) =>
                    setSwapCompletionNotice(
                      `Swap complete. Your processed schedule is now Group ${newGroupNumber}.`,
                    )
                  }
                />
              ))}
            </div>
          )}
          {swapCompletionNotice && (
            <p
              role="status"
              className="text-sm font-medium text-accent motion-safe:animate-fade-in"
            >
              {swapCompletionNotice}
            </p>
          )}
        </section>
      )}

      {isNormalStudent && (
        <section
          aria-labelledby="my-swap-requests-heading"
          className={`${glassPanel} space-y-4 p-5 sm:p-6`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="my-swap-requests-heading" className="text-base font-bold text-ink">
                My Swap Requests
              </h2>
              <p className="mt-1 text-xs text-muted">
                Review submitted requests, group schedules, and their latest status.
              </p>
            </div>
            <span className="text-sm font-semibold text-muted">
              {mySwapRequestsQuery.data?.length ?? 0} requests
            </span>
          </div>

          <QueryState
            pending={mySwapRequestsQuery.isPending}
            error={mySwapRequestsQuery.isError}
            retry={() => mySwapRequestsQuery.refetch()}
          />
          {mySwapRequestsQuery.isError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              {mySwapRequestsQuery.error.message}
            </div>
          )}
          {mySwapRequestsQuery.data?.length === 0 && (
            <div className="py-5 text-sm text-muted">
              <h3 className="text-sm font-semibold text-ink">No swap requests yet</h3>
              <p className="mt-1 text-xs text-muted">
                Requests you submit will appear here with their group details and status.
              </p>
            </div>
          )}
          {mySwapRequestsQuery.data && mySwapRequestsQuery.data.length > 0 && (
            <div className="divide-y divide-line/70">
              {mySwapRequestsQuery.data.map((request) => (
                <article key={request.id} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-ink">
                        {groupRoute(request.currentGroup, request.desiredGroups)}
                      </h3>
                      <p className={cellSecondary}>
                        Swap request · {formatInstant(request.submittedAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={requestStatusBadge[request.status]}>
                        {request.status === "Open" && <span className={pulseDot} />}
                        {request.status}
                      </span>
                      {request.status === "Open" && (
                        <button
                          type="button"
                          className={`${glassButton} text-rose-800`}
                          disabled={withdrawSwapRequest.isPending}
                          aria-label={`Withdraw swap request submitted ${formatInstant(request.submittedAt)}`}
                          onClick={() => {
                            withdrawSwapRequest.reset();
                            setWithdrawNotice("");
                            setWithdrawTarget(request);
                          }}
                        >
                          {withdrawSwapRequest.isPending &&
                          withdrawSwapRequest.variables === request.id ? (
                            <>
                              <span aria-hidden="true" className={spinner} />
                              Withdrawing…
                            </>
                          ) : (
                            "Withdraw"
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {request.status === "Open" &&
                    withdrawSwapRequest.isError &&
                    withdrawSwapRequest.variables === request.id && (
                      <p
                        className="mt-3 text-sm text-rose-700 motion-safe:animate-fade-in"
                        role="alert"
                      >
                        {withdrawSwapRequest.error.message}
                      </p>
                    )}

                  <details className="mt-3">
                    <summary className="group inline-flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-secondary transition-colors duration-150 hover:text-accent [&::-webkit-details-marker]:hidden">
                      View group details
                      <Icon name="chevronRight" className={`size-3.5 ${iconTurn}`} />
                    </summary>
                    <div className="mt-3 grid gap-6 motion-safe:animate-fade-in lg:grid-cols-2">
                      <SwapRequestGroupDetails title="Current group" group={request.currentGroup} />
                      {request.desiredGroups.map((group) => (
                        <SwapRequestGroupDetails
                          key={`${request.id}-${group.groupNumber}`}
                          title="Requested group"
                          group={group}
                        />
                      ))}
                    </div>
                  </details>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {role === "coordinator" && <CoordinatorMarketplaceSection />}
      {withdrawNotice && (
        <p role="status" className="mt-4 text-sm text-accent">
          {withdrawNotice}
        </p>
      )}
      {withdrawTarget && (
        <ConfirmDialog
          title="Withdraw swap request?"
          description={
            <>
              <p>
                Withdraw the request submitted {formatInstant(withdrawTarget.submittedAt)} for{" "}
                {withdrawTarget.desiredGroups
                  .map((group) => `group ${group.groupNumber}`)
                  .join(", ")}
                ? This request cannot be reopened.
              </p>
              {withdrawSwapRequest.isError && (
                <p role="alert" className="mt-3 text-red-800">
                  {withdrawSwapRequest.error.message}
                </p>
              )}
            </>
          }
          confirmLabel="Withdraw request"
          danger
          pending={withdrawSwapRequest.isPending}
          onCancel={() => setWithdrawTarget(null)}
          onConfirm={() =>
            withdrawSwapRequest.mutate(withdrawTarget.id, {
              onSuccess: () => {
                setWithdrawTarget(null);
                setWithdrawNotice("Swap request withdrawn.");
              },
            })
          }
        />
      )}
    </div>
  );
}
