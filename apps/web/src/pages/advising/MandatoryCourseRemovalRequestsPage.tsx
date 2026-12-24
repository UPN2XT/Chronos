import { useEffect, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import { Dialog } from "../../shared/ui/Dialog";
import { FilterBar } from "../../shared/ui/FilterBar";
import { RequestNavigation } from "../requests/components/RequestNavigation";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import { QueryState } from "../../shared/ui/QueryState";
import {
  DetailRow,
  DetailRows,
  PanelBody,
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
  inputIcon,
  pageIntro,
  pageTitle,
  primaryButton,
  pulseDot,
  spinner,
} from "../../shared/ui/styles";
import { formatInstant, humanize } from "../../shared/ui/labels";
import {
  useDecideMandatoryRemovalRequest,
  useMandatoryRemovalAdvisorOptions,
  useMandatoryRemovalRequestDetails,
  useMandatoryRemovalRequests,
  type MandatoryRemovalFilters,
  type MandatoryRemovalRequest,
  type MandatoryRemovalStatus,
} from "./removal-request-queries";

const statusBadge: Record<MandatoryRemovalStatus, string> = {
  pending: badge.warning,
  approved: badge.success,
  rejected: badge.danger,
};

const statusIcon: Record<MandatoryRemovalStatus, "clock" | "check" | "close"> = {
  pending: "clock",
  approved: "check",
  rejected: "close",
};

// Reason codes match the backend's removal eligibility rules.
const reasonLabels: Record<string, string> = {
  "first-makeup": "First-makeup eligibility",
  "second-makeup": "Second-makeup eligibility",
  "credit-hours-deferral": "Deferral after more than 157 completed hours",
  "restricted-course-pair": "Restricted CS, Math or Physics course pair",
};

function reasonLabel(reason: string) {
  return reasonLabels[reason] ?? humanize(reason);
}

function RemovalRequestRow({
  request,
  onSelect,
}: {
  request: MandatoryRemovalRequest;
  onSelect: (requestId: string) => void;
}) {
  const statusText = humanize(request.status);
  return (
    <article className="relative px-4 py-4 transition-colors duration-150 ease-out hover:bg-surface/70 sm:px-5">
      <button
        type="button"
        className="absolute inset-0 z-10 cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        aria-label={`Open removal request for ${request.student.fullName}, ${request.courseCode}, ${statusText}`}
        onClick={() => onSelect(request.id)}
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="min-w-0">
            <p className="text-sm font-semibold break-words text-ink">{request.student.fullName}</p>
            <p className={cellSecondary}>
              Student ID: {request.student.studentId ?? "Not available"}
            </p>
          </div>
          <div className="min-w-0">
            <p className="font-mono text-sm break-words text-ink">{request.courseCode}</p>
            <p className={`${cellSecondary} break-words`}>
              {reasonLabel(request.reason)} · Advisor {request.advisorName ?? "not recorded"}
            </p>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <span className={statusBadge[request.status]}>
            {request.status === "pending" && <span className={pulseDot} />}
            {statusText}
          </span>
          <p className={cellSecondary}>
            <time dateTime={request.submittedAt}>{formatInstant(request.submittedAt)}</time>
          </p>
        </div>
      </div>
    </article>
  );
}

type DecisionMutation = ReturnType<typeof useDecideMandatoryRemovalRequest>;

function RemovalDecisionForm({ decision }: { decision: DecisionMutation }) {
  const [responseNote, setResponseNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);

  function submit(choice: "approved" | "rejected") {
    const note = responseNote.trim();
    if (!note) {
      setNoteError("Enter a response note before you decide.");
      noteField.current?.focus();
      return;
    }
    setNoteError(null);
    decision.mutate({ decision: choice, responseNote: note });
  }

  const pendingChoice = decision.isPending ? decision.variables?.decision : undefined;

  return (
    <PanelSection title="Decision">
      <form
        aria-busy={decision.isPending}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit("approved");
        }}
      >
        <fieldset disabled={decision.isPending} className="space-y-4">
          <div>
            <label htmlFor="removal-response-note" className={detailLabel}>
              Response note
            </label>
            <textarea
              ref={noteField}
              id="removal-response-note"
              className={`${fieldInput} min-h-24 resize-y`}
              value={responseNote}
              aria-required="true"
              aria-invalid={noteError ? true : undefined}
              aria-describedby={
                noteError ? "removal-response-note-error" : "removal-response-note-hint"
              }
              onChange={(event) => {
                setResponseNote(event.target.value);
                if (noteError) setNoteError(null);
              }}
              placeholder="Explain the decision for the record."
            />
            {noteError ? (
              <p id="removal-response-note-error" className="mt-1 text-xs text-rose-700">
                {noteError}
              </p>
            ) : (
              <p id="removal-response-note-hint" className="mt-1 text-xs text-muted">
                Required for both decisions.
              </p>
            )}
          </div>

          <p className="text-xs text-muted">
            An approval removes the course from the mandatory list and any draft schedule. A
            rejection keeps the course mandatory.
          </p>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" className={glassButton} onClick={() => submit("rejected")}>
              {pendingChoice === "rejected" ? (
                <>
                  <span aria-hidden="true" className={spinner} />
                  Rejecting…
                </>
              ) : (
                "Reject request"
              )}
            </button>
            <button type="submit" className={primaryButton}>
              {pendingChoice === "approved" ? (
                <>
                  <span aria-hidden="true" className={spinner} />
                  Approving…
                </>
              ) : (
                "Approve removal"
              )}
            </button>
          </div>
        </fieldset>
      </form>
    </PanelSection>
  );
}

function RemovalRequestDrawer({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const details = useMandatoryRemovalRequestDetails(requestId);
  const decision = useDecideMandatoryRemovalRequest(requestId);
  const successMessage = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (decision.isSuccess) successMessage.current?.focus();
  }, [decision.isSuccess]);

  const request = details.data;
  const decided = request !== undefined && request.status !== "pending";

  return (
    <Dialog labelledBy="removal-request-title" onClose={onClose} placement="drawer">
      <PanelHeader
        titleId="removal-request-title"
        context="Mandatory-course removal request"
        title={request ? request.courseCode : "Removal request"}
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
        closeLabel="Close removal request"
      />
      <PanelBody>
        {!request && (
          <div className="pt-5">
            <QueryState
              pending={details.isPending}
              error={details.isError}
              retry={() => details.refetch()}
              variant="compact"
              pendingMessage="Loading removal request…"
              errorMessage={details.error?.message ?? "Could not load this removal request."}
            />
          </div>
        )}

        {request && (
          <div className="motion-safe:animate-rise">
            <PanelSection label="Request summary">
              <span className={statusBadge[request.status]}>
                <Icon name={statusIcon[request.status]} className="size-3.5 shrink-0" />
                {humanize(request.status)}
              </span>
              <div className="mt-4">
                <DetailRows>
                  <DetailRow label="Student">{request.student.fullName}</DetailRow>
                  <DetailRow label="Student ID" className="tabular-nums">
                    {request.student.studentId ?? "Not available"}
                  </DetailRow>
                  <DetailRow label="Course" className="font-mono">
                    {request.courseCode}
                  </DetailRow>
                  <DetailRow label="Reason">{reasonLabel(request.reason)}</DetailRow>
                  <DetailRow label="Advisor">
                    {request.advisorName ?? "Not recorded"}
                    {request.advisorEmail && (
                      <span className="block text-xs text-muted">{request.advisorEmail}</span>
                    )}
                  </DetailRow>
                  <DetailRow label="Submitted">
                    <time dateTime={request.submittedAt} className="tabular-nums">
                      {formatInstant(request.submittedAt)}
                    </time>
                  </DetailRow>
                  {request.decidedAt && (
                    <DetailRow label="Decided">
                      <time dateTime={request.decidedAt} className="tabular-nums">
                        {formatInstant(request.decidedAt)}
                      </time>
                    </DetailRow>
                  )}
                </DetailRows>
              </div>
            </PanelSection>

            {decided && (
              <PanelSection title="Response note">
                <p className="border-l-2 border-line pl-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-ink">
                  {request.responseNote || "No response note was recorded."}
                </p>
              </PanelSection>
            )}

            {decision.isSuccess && (
              <p
                ref={successMessage}
                tabIndex={-1}
                role="status"
                className="border-t border-line pt-5 text-sm font-semibold text-secondary focus:outline-none"
              >
                {decision.data.status === "approved"
                  ? "Request approved. The course is removed from the mandatory list."
                  : "Request rejected. The course stays mandatory."}
              </p>
            )}

            {decision.isError && (
              <p role="alert" className="border-t border-line pt-5 text-sm text-rose-700">
                {decision.error.message}
              </p>
            )}

            {!decided && !decision.isSuccess && <RemovalDecisionForm decision={decision} />}
          </div>
        )}
      </PanelBody>
    </Dialog>
  );
}

export function MandatoryCourseRemovalRequestsPage() {
  const account = useAccount();
  const isCoordinator = account.data?.role === "coordinator";

  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  // The queue starts with requests that still need a decision.
  const [status, setStatus] = useState<MandatoryRemovalStatus | "">("pending");
  const [advisorUserId, setAdvisorUserId] = useState("");
  const [submittedFrom, setSubmittedFrom] = useState("");
  const [submittedTo, setSubmittedTo] = useState("");

  // The open request lives in the `request` query parameter so notification links can open it.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedRequestId = searchParams.get("request") || null;

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(searchText.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [searchText]);

  const advisors = useMandatoryRemovalAdvisorOptions(isCoordinator);
  const filters: MandatoryRemovalFilters = {
    ...(search ? { q: search } : {}),
    ...(status ? { status } : {}),
    ...(advisorUserId ? { advisorUserId } : {}),
    ...(submittedFrom ? { submittedFrom } : {}),
    ...(submittedTo ? { submittedTo } : {}),
  };
  const requests = useMandatoryRemovalRequests(isCoordinator, filters);
  const hasCustomFilters = Boolean(
    search || advisorUserId || submittedFrom || submittedTo || status !== "pending",
  );

  const { page, pagination } = usePagedList(requests.data ?? [], 20, JSON.stringify(filters));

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

  function clearFilters() {
    setSearchText("");
    setSearch("");
    setStatus("pending");
    setAdvisorUserId("");
    setSubmittedFrom("");
    setSubmittedTo("");
  }

  if (account.isPending) {
    return (
      <p role="status" className="text-sm text-muted">
        Checking your access…
      </p>
    );
  }
  if (!isCoordinator) return <Navigate to="/" replace />;

  const count = requests.data?.length ?? 0;

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5">
      <header className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Course-removal requests</h1>
          <p className="mt-2 text-sm text-muted">
            Approve or reject Advisors&apos; requests to remove a course from a student&apos;s
            mandatory list.
          </p>
        </div>
      </header>
      <RequestNavigation />

      <FilterBar
        label="Search and filter removal requests"
        search={
          <div>
            <label className="sr-only" htmlFor="removal-search">
              Search student ID, student name, course code, or Advisor
            </label>
            <div className="group relative flex items-center">
              <Icon name="search" className={`size-4 ${inputIcon}`} />
              <input
                id="removal-search"
                className={`${fieldInput} pl-9`}
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Student, course code or Advisor"
              />
            </div>
          </div>
        }
        activeCount={
          [status !== "pending", advisorUserId, submittedFrom, submittedTo].filter(Boolean).length
        }
        onClear={clearFilters}
        status={
          requests.data
            ? `${count} ${count === 1 ? "request" : "requests"} shown`
            : "Loading removal requests…"
        }
      >
        <div>
          <label className={detailLabel} htmlFor="removal-status">
            Request status
          </label>
          <select
            id="removal-status"
            className={fieldInput}
            value={status}
            onChange={(event) => setStatus(event.target.value as MandatoryRemovalStatus | "")}
          >
            <option value="pending">Pending requests</option>
            <option value="approved">Approved requests</option>
            <option value="rejected">Rejected requests</option>
            <option value="">All statuses</option>
          </select>
        </div>
        <div>
          <label className={detailLabel} htmlFor="removal-advisor">
            Advisor
          </label>
          <select
            id="removal-advisor"
            className={fieldInput}
            value={advisorUserId}
            onChange={(event) => setAdvisorUserId(event.target.value)}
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
            <p role="alert" className="mt-2 text-xs text-rose-700">
              {advisors.error.message}
            </p>
          )}
        </div>
        <div>
          <label className={detailLabel} htmlFor="removal-submitted-from">
            Submitted from
          </label>
          <input
            id="removal-submitted-from"
            className={fieldInput}
            type="date"
            value={submittedFrom}
            max={submittedTo || undefined}
            onChange={(event) => setSubmittedFrom(event.target.value)}
          />
        </div>
        <div>
          <label className={detailLabel} htmlFor="removal-submitted-to">
            Submitted through
          </label>
          <input
            id="removal-submitted-to"
            className={fieldInput}
            type="date"
            value={submittedTo}
            min={submittedFrom || undefined}
            onChange={(event) => setSubmittedTo(event.target.value)}
          />
        </div>
      </FilterBar>

      <QueryState
        pending={requests.isPending}
        error={requests.isError}
        retry={() => requests.refetch()}
        pendingMessage="Loading removal requests…"
        errorMessage={requests.error?.message ?? "Could not load removal requests."}
      />

      {requests.data && requests.data.length === 0 && (
        <section className={`${glassPanel} p-6`} aria-live="polite">
          <h2 className="text-sm font-semibold text-ink">
            {hasCustomFilters ? "No matching requests" : "No pending removal requests"}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {hasCustomFilters
              ? "No removal requests match these search and filter options. Clear filters to return to the pending queue."
              : "No mandatory-course removal requests are waiting for a decision."}
          </p>
        </section>
      )}

      {requests.data && requests.data.length > 0 && (
        <section
          className={`${glassPanel} overflow-hidden`}
          aria-label="Mandatory-course removal request list"
        >
          <div className="divide-y divide-line/70">
            {page.map((request) => (
              <RemovalRequestRow
                key={request.id}
                request={request}
                onSelect={setSelectedRequestId}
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
        <RemovalRequestDrawer
          requestId={selectedRequestId}
          onClose={() => setSelectedRequestId(null)}
        />
      )}
    </div>
  );
}
