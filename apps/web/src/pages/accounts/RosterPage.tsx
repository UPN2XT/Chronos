import { useRoster, type RosterFilterParams } from "./queries";
import { StudentDetailsDrawer } from "./components/StudentDetailsDrawer";
import { StudentRosterTable } from "./components/StudentRosterTable";
import { useState, useEffect } from "react";
import { useAccount } from "./session";
import { Link, Navigate } from "react-router";
import { Icon } from "../../shared/ui/Icon";
import {
  glassButton,
  fieldInput,
  inputIcon,
  pageSubtitle,
  pageTitle,
  iconLean,
} from "../../shared/ui/styles";
import { Dialog } from "../../shared/ui/Dialog";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";

export function RosterPage() {
  const account = useAccount();
  const [search, setSearch] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Filter states
  const [studentType, setStudentType] = useState<string>("all");
  const [assignedAdvisor, setAssignedAdvisor] = useState<string>("all");
  const [major, setMajor] = useState<string>("all");
  const [currentSemester, setCurrentSemester] = useState<string>("all");
  const [academicStanding, setAcademicStanding] = useState<string>("all");
  const [workflowStatus, setWorkflowStatus] = useState<string>("all");
  const [blockingStep, setBlockingStep] = useState<string>("all");
  const [accountStatus, setAccountStatus] = useState<string>("all");

  // Keep track of all known options across filtered responses
  const [knownAdvisors, setKnownAdvisors] = useState<Map<string, string>>(new Map());
  const [knownMajors, setKnownMajors] = useState<Set<string>>(new Set(["CS", "DMET", "IET"]));
  const [knownBlockingSteps, setKnownBlockingSteps] = useState<Set<string>>(new Set());

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const canViewRoster =
    account.data?.role === "administrator" ||
    account.data?.role === "coordinator" ||
    account.data?.role === "advisor";

  const filters: RosterFilterParams = {
    search: debouncedSearch || undefined,
    studentType:
      account.data?.role === "advisor"
        ? "advising-student"
        : studentType !== "all"
          ? (studentType as "normal-student" | "advising-student")
          : undefined,
    assignedAdvisor: assignedAdvisor !== "all" ? assignedAdvisor : undefined,
    major: major !== "all" ? major : undefined,
    currentSemester: currentSemester !== "all" ? Number(currentSemester) : undefined,
    academicStanding:
      academicStanding !== "all"
        ? (academicStanding as "good-academic-standing" | "probation")
        : undefined,
    workflowStatus: workflowStatus !== "all" ? workflowStatus : undefined,
    blockingStep: blockingStep !== "all" ? blockingStep : undefined,
    accountStatus: accountStatus !== "all" ? (accountStatus as "active" | "inactive") : undefined,
  };

  const roster = useRoster(filters, canViewRoster);

  useEffect(() => {
    if (!roster.data) return;
    setKnownAdvisors((prev) => {
      const next = new Map(prev);
      for (const s of roster.data!) {
        if (s.assignedAdvisor) {
          next.set(s.assignedAdvisor.id, s.assignedAdvisor.fullName);
        }
      }
      return next;
    });
    setKnownMajors((prev) => {
      const next = new Set(prev);
      for (const s of roster.data!) {
        if (s.major) next.add(s.major);
      }
      return next;
    });
    setKnownBlockingSteps((prev) => {
      const next = new Set(prev);
      for (const s of roster.data!) {
        if (s.schedule.blockingStep) next.add(s.schedule.blockingStep);
      }
      return next;
    });
  }, [roster.data]);

  const activeFilterCount = [
    studentType,
    assignedAdvisor,
    major,
    currentSemester,
    academicStanding,
    workflowStatus,
    blockingStep,
    accountStatus,
  ].filter((value) => value !== "all").length;
  const hasActiveFilters = search.trim() !== "" || activeFilterCount > 0;
  const { page, pagination } = usePagedList(roster.data ?? [], 25, JSON.stringify(filters));

  const clearAllFilters = () => {
    setSearch("");
    setStudentType("all");
    setAssignedAdvisor("all");
    setMajor("all");
    setCurrentSemester("all");
    setAcademicStanding("all");
    setWorkflowStatus("all");
    setBlockingStep("all");
    setAccountStatus("all");
  };

  if (!canViewRoster) {
    return <Navigate to="/" replace />;
  }

  const selectStyle = fieldInput;
  const labelStyle = "text-xs font-medium text-muted";

  return (
    <div className="w-full min-w-0 space-y-4">
      <header className="flex w-full flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={pageTitle}>Students</h1>
          <p className={pageSubtitle}>
            Find a student to see their schedule status and what is blocking it.
          </p>
        </div>
        {(account.data?.role === "advisor" || account.data?.role === "coordinator") && (
          <Link to="/slot-change-requests" className={glassButton}>
            Slot-change requests
            <Icon name="arrow" className={iconLean} />
          </Link>
        )}
      </header>

      <FilterBar
        label="Search and filter students"
        search={
          <div className="group relative flex min-w-0 items-center">
            <span className={`${inputIcon} left-3.5`}>
              <Icon name="search" />
            </span>
            <input
              id="studentFilterInput"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Student ID, name or email"
              aria-label="Search students by ID, name, or email"
              className={`${fieldInput} pr-10 pl-11`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-0 grid size-11 place-items-center rounded-lg text-sm text-muted transition-[color,transform] duration-150 hover:text-ink active:scale-[0.92]"
              >
                ✕
              </button>
            )}
          </div>
        }
        activeCount={activeFilterCount}
        onClear={clearAllFilters}
        status={
          roster.isFetching || search.trim() !== debouncedSearch
            ? "Updating students…"
            : roster.data
              ? `${roster.data.length} ${roster.data.length === 1 ? "student" : "students"}`
              : ""
        }
      >
        {/* 1. Student Type */}
        {account.data?.role !== "advisor" && (
          <div className="flex flex-col gap-1">
            <label htmlFor="filterStudentType" className={labelStyle}>
              Student Type
            </label>
            <select
              id="filterStudentType"
              aria-label="Filter by student type"
              value={studentType}
              onChange={(e) => setStudentType(e.target.value)}
              className={selectStyle}
            >
              <option value="all">All Types</option>
              <option value="normal-student">Normal Student</option>
              <option value="advising-student">Advising Student</option>
            </select>
          </div>
        )}

        {/* 2. Assigned Advisor */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterAssignedAdvisor" className={labelStyle}>
            Advisor
          </label>
          <select
            id="filterAssignedAdvisor"
            aria-label="Filter by assigned advisor"
            value={assignedAdvisor}
            onChange={(e) => setAssignedAdvisor(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Advisors</option>
            <option value="unassigned">Unassigned</option>
            <option value="assigned">Assigned</option>
            {Array.from(knownAdvisors.entries()).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>

        {/* 3. Major */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterMajor" className={labelStyle}>
            Major
          </label>
          <select
            id="filterMajor"
            aria-label="Filter by major"
            value={major}
            onChange={(e) => setMajor(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Majors</option>
            {Array.from(knownMajors).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        {/* 4. Current Semester */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterSemester" className={labelStyle}>
            Semester
          </label>
          <select
            id="filterSemester"
            aria-label="Filter by current semester"
            value={currentSemester}
            onChange={(e) => setCurrentSemester(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Semesters</option>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((sem) => (
              <option key={sem} value={String(sem)}>
                Semester {sem}
              </option>
            ))}
          </select>
        </div>

        {/* 5. Academic Standing */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterAcademicStanding" className={labelStyle}>
            Standing
          </label>
          <select
            id="filterAcademicStanding"
            aria-label="Filter by academic standing"
            value={academicStanding}
            onChange={(e) => setAcademicStanding(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Standings</option>
            <option value="good-academic-standing">Good Standing</option>
            <option value="probation">Academic Probation</option>
          </select>
        </div>

        {/* 6. Workflow Status */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterWorkflowStatus" className={labelStyle}>
            Workflow
          </label>
          <select
            id="filterWorkflowStatus"
            aria-label="Filter by workflow status"
            value={workflowStatus}
            onChange={(e) => setWorkflowStatus(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Stages</option>
            {account.data?.role !== "advisor" && (
              <optgroup label="Normal Student">
                <option value="schedule-assigned">Schedule Assigned</option>
                <option value="swap-request-open">Swap Request Open</option>
                <option value="swap-completed">Swap Completed</option>
                <option value="swap-withdrawn">Swap Withdrawn</option>
                <option value="swap-expired">Swap Expired</option>
              </optgroup>
            )}
            <optgroup label="Advising Student">
              <option value="not-started">Not Started</option>
              <option value="draft">Draft</option>
              <option value="ready-for-student-review">Ready for Review</option>
              <option value="change-request-pending">Change Request Pending</option>
              <option value="pending-approval">Pending Approval</option>
              <option value="awaiting-payment-choice">Awaiting Payment Choice</option>
              <option value="deferred-to-next-installment">Deferred Installment</option>
              <option value="ready-to-process">Ready to Process</option>
              <option value="processed">Processed</option>
              <option value="reopened">Reopened</option>
            </optgroup>
          </select>
        </div>

        {/* 7. Blocking Step */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterBlockingStep" className={labelStyle}>
            Blocking Step
          </label>
          <select
            id="filterBlockingStep"
            aria-label="Filter by blocking step"
            value={blockingStep}
            onChange={(e) => setBlockingStep(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Steps</option>
            <option value="none">No Blocking Step</option>
            <option value="blocked">Has Blocking Step</option>
            {Array.from(knownBlockingSteps).map((step) => (
              <option key={step} value={step}>
                {step}
              </option>
            ))}
          </select>
        </div>

        {/* 8. Account Status */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filterAccountStatus" className={labelStyle}>
            Account Status
          </label>
          <select
            id="filterAccountStatus"
            aria-label="Filter by account status"
            value={accountStatus}
            onChange={(e) => setAccountStatus(e.target.value)}
            className={selectStyle}
          >
            <option value="all">All Accounts</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </FilterBar>

      {roster.isPending && <p className="w-full">Loading students…</p>}
      {roster.isError && (
        <div role="alert" className="bg-red-50 text-red-700 p-4 rounded-xl w-full">
          {roster.error.message}
          <button
            type="button"
            className="ml-3 font-semibold underline"
            onClick={() => roster.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {roster.data && (
        <div className="min-w-0" aria-busy={roster.isFetching}>
          {/* Main Table Panel */}
          <div className="w-full min-w-0 bg-white rounded-xl shadow-sm border border-line">
            {roster.data.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted space-y-3">
                <p>
                  {hasActiveFilters ? (
                    <>No students found matching your search or filter criteria.</>
                  ) : (
                    "No students enrolled."
                  )}
                </p>
                {hasActiveFilters && (
                  <button type="button" onClick={clearAllFilters} className={glassButton}>
                    Clear all filters
                  </button>
                )}
              </div>
            ) : (
              <StudentRosterTable
                students={page}
                selectedStudentId={selectedStudentId}
                onSelect={setSelectedStudentId}
              />
            )}
            <Pagination
              label="Student pages"
              className="border-t border-line px-4 py-3"
              {...pagination}
            />
          </div>
        </div>
      )}
      {selectedStudentId && (
        <Dialog
          labelledBy="drawerStudentName"
          onClose={() => setSelectedStudentId(null)}
          className="max-w-xl"
          placement="drawer"
        >
          <StudentDetailsDrawer
            studentId={selectedStudentId}
            onClose={() => setSelectedStudentId(null)}
            embedded
          />
        </Dialog>
      )}
    </div>
  );
}
