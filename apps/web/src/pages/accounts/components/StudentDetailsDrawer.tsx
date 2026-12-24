import {
  useAdvisorOptions,
  useAssignAdvisor,
  useSetAccountStatus,
  useStudentDetails,
} from "../queries";
import { useAdvisingStudentDetails, useMandatoryCourseCandidates } from "../../advising/queries";
import { badge, fieldInput, glassButton, iconLean, spinner } from "../../../shared/ui/styles";
import { humanize, formatInstant } from "../../../shared/ui/labels";
import { CreditHourAllowance } from "./CreditHourAllowance";
import { Link } from "react-router";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { rememberPlace, rememberStudent } from "../../../shared/recent-students";

import { useAccount } from "../session";
import { notify } from "../../../shared/ui/messages";
import { StudentPreferencesCard } from "../../advising/components/StudentPreferencesCard";
import { StudentRecommendationsSection } from "../../insights/components/StudentRecommendationsSection";
import { canRequestExtraCreditHours, ExtraCreditHoursForm } from "./ExtraCreditHoursForm";
import { Icon } from "../../../shared/ui/Icon";
import { CountUp } from "../../../shared/ui/CountUp";
import {
  DetailRow,
  DetailRows,
  PanelBody,
  PanelHeader,
  PanelSection,
} from "../../../shared/ui/SidePanel";

type IconName = ComponentProps<typeof Icon>["name"];

export function enrollmentStatusLabel(status: "active" | "inactive" | null) {
  return status ?? "Not recorded";
}

type Standing = "good-academic-standing" | "probation" | null;

const standingStyles = {
  probation: { label: "Academic probation", badge: badge.warning, dot: "bg-amber-600" },
  "good-academic-standing": {
    label: "Good standing",
    badge: badge.success,
    dot: "bg-emerald-600",
  },
  none: { label: "Standing not recorded", badge: badge.neutral, dot: "bg-muted" },
};

function standingStyle(standing: Standing) {
  return standingStyles[standing ?? "none"];
}

function standingText(standing: Standing, gpa: number | null) {
  const suffix = gpa != null ? ` (GPA ${gpa.toFixed(2)})` : "";
  if (standing === "probation") return `Academic Probation${suffix}`;
  if (standing === "good-academic-standing") return `Good Academic Standing${suffix}`;
  return `Not recorded${suffix}`;
}

const navRow =
  "group -mx-2 flex min-h-12 min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-sm font-semibold text-ink transition-[background-color,color,transform] duration-150 ease-out hover:bg-wash focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:scale-[0.99] active:duration-75 motion-reduce:transition-none motion-reduce:active:scale-100";

function NavRow({ to, icon, children }: { to: string; icon: IconName; children: ReactNode }) {
  return (
    <li>
      <Link to={to} className={navRow}>
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-wash text-secondary transition-colors duration-150 ease-out group-hover:bg-white group-hover:text-accent [&_svg]:size-4"
        >
          <Icon name={icon} />
        </span>
        <span className="min-w-0 flex-1">{children}</span>
        <Icon
          name="arrow"
          className={`${iconLean} size-4 text-muted group-hover:text-accent motion-reduce:transition-none`}
        />
      </Link>
    </li>
  );
}

const errorNote =
  "rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 motion-safe:animate-rise";

export function StudentDetailsDrawer({
  studentId,
  onClose,
  embedded = false,
}: {
  studentId: string;
  onClose: () => void;
  embedded?: boolean;
}) {
  const account = useAccount();
  const role = account.data?.role;
  const isAdvisor = role == "advisor";
  const accountDetails = useStudentDetails(isAdvisor ? null : studentId);
  const advisingDetails = useAdvisingStudentDetails(isAdvisor ? studentId : null);
  const details = isAdvisor ? advisingDetails : accountDetails;
  const statusMutation = useSetAccountStatus();
  const canAssignAdvisor =
    role === "coordinator" && details.data?.studentType === "advising-student";
  const advisors = useAdvisorOptions(canAssignAdvisor);
  const assignMutation = useAssignAdvisor();
  const [selectedAdvisorId, setSelectedAdvisorId] = useState("");
  const student = details.data;
  const canManageStatus = role === "administrator";
  const isActive = student?.accountStatus === "active";
  const isAdvisingStudent = student?.studentType === "advising-student";
  const isAdvisingStaff = role === "advisor" || role === "coordinator";
  const canViewMandatoryCandidates = isAdvisingStaff && isAdvisingStudent;
  const mandatoryCandidates = useMandatoryCourseCandidates(
    canViewMandatoryCandidates ? studentId : null,
    Boolean(canViewMandatoryCandidates),
  );

  useEffect(() => setSelectedAdvisorId(""), [studentId]);

  const viewerId = account.data?.id;
  useEffect(() => {
    if (!viewerId || !student) return;
    rememberStudent(viewerId, {
      id: student.id,
      fullName: student.fullName,
      studentId: student.studentId ?? null,
      studentType: student.studentType,
    });
    rememberPlace(viewerId, {
      path: window.location.pathname,
      kind: "details",
      studentUserId: student.id,
    });
  }, [viewerId, student]);

  const assignAdvisor = () => {
    if (!student || !selectedAdvisorId) return;
    assignMutation.mutate(
      { studentId: student.id, advisorId: selectedAdvisorId },
      {
        onSuccess: () => {
          setSelectedAdvisorId("");
          notify.success(`Advisor assignment updated for ${student.fullName}.`);
        },
        onError: (error) => notify.error(error.message),
      },
    );
  };

  const standing = student ? standingStyle(student.academicStanding) : null;
  const studentQuery = student ? encodeURIComponent(student.id) : "";

  return (
    <div
      id="drawerPanel"
      aria-busy={
        details.isPending ||
        (canAssignAdvisor && advisors.isPending) ||
        (canViewMandatoryCandidates && mandatoryCandidates.isPending)
      }
      className={`relative flex w-full min-w-0 flex-col wrap-anywhere ${
        embedded
          ? "min-h-0 flex-1"
          : "max-h-[calc(100svh-2rem)] overflow-hidden rounded-xl border border-line bg-white shadow-glass"
      }`}
    >
      <PanelHeader
        titleId="drawerStudentName"
        live
        context="Student"
        title={student?.fullName ?? (details.isPending ? "Loading student…" : "Student details")}
        meta={
          student ? (
            <span id="drawerStudentId" className="tabular-nums">
              Student ID: {student.studentId || "Unassigned"} · {student.major || "Undeclared"}
              {student.currentSemester ? ` · Semester ${student.currentSemester}` : ""}
            </span>
          ) : details.isPending ? (
            <span id="drawerStudentId">Retrieving profile…</span>
          ) : null
        }
        {...(embedded ? {} : { onClose })}
      />
      <PanelBody>
        {details.isPending && (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-16 text-sm font-medium text-muted"
          >
            <span aria-hidden="true" className={spinner} />
            Loading student details…
          </p>
        )}

        {details.isError && (
          <p role="alert" className={`${errorNote} mt-5`}>
            {details.error.message}
          </p>
        )}

        {student && standing && (
          <div key={student.id} className="motion-safe:animate-rise">
            {/* Summary: the three facts staff check first. */}
            <section
              aria-label="Summary"
              className="mt-5 mb-5 overflow-hidden rounded-xl border border-line bg-surface/60"
            >
              <div className="flex flex-wrap items-end justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-muted">Cumulative GPA</div>
                  <div className="mt-0.5 text-3xl leading-none font-semibold tracking-tight text-ink tabular-nums">
                    {student.gpa != null ? (
                      <CountUp value={student.gpa} format={(value) => value.toFixed(2)} />
                    ) : (
                      <span className="text-xl text-muted">Not recorded</span>
                    )}
                  </div>
                </div>
                <span className={standing.badge}>
                  <Icon
                    name={student.academicStanding === "good-academic-standing" ? "check" : "bell"}
                    className="size-3.5"
                  />
                  {standing.label}
                </span>
              </div>
              <dl className="grid grid-cols-1 border-t border-line text-sm min-[380px]:grid-cols-2">
                <div className="min-w-0 px-4 py-3">
                  <dt className="text-xs font-medium text-muted">Workflow stage</dt>
                  <dd className="mt-1 flex items-center gap-2 font-semibold text-ink">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />
                    {humanize(student.schedule.status)}
                  </dd>
                  {student.schedule.blockingStep && (
                    <dd className="mt-0.5 text-xs text-muted">
                      Waiting on {student.schedule.blockingStep}
                    </dd>
                  )}
                </div>
                <div className="min-w-0 border-t border-line px-4 py-3 min-[380px]:border-t-0 min-[380px]:border-l">
                  <dt className="text-xs font-medium text-muted">Account</dt>
                  <dd
                    className={`mt-1 flex items-center gap-2 font-semibold ${isActive ? "text-emerald-800" : "text-red-800"}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${isActive ? "bg-emerald-600" : "bg-red-700"}`}
                    />
                    {isActive ? "Active" : "Inactive"}
                  </dd>
                  <dd className="mt-0.5 text-xs text-muted">
                    {isActive ? "Can sign in" : "Cannot sign in"}
                  </dd>
                </div>
              </dl>
            </section>

            <PanelSection title="Go to">
              <ul className="space-y-0.5">
                <NavRow to={`/timetable?student=${studentQuery}`} icon="calendar">
                  Weekly timetable
                </NavRow>
                {isAdvisingStudent && isAdvisingStaff && (
                  <>
                    <NavRow to={`/transcript?student=${studentQuery}`} icon="file">
                      Transcript
                    </NavRow>
                    <NavRow to={`/academic-history?student=${studentQuery}`} icon="book">
                      Academic history
                    </NavRow>
                    <NavRow to={`/graduation-plan?student=${studentQuery}`} icon="layers">
                      Graduation plan
                    </NavRow>
                  </>
                )}
                {isAdvisingStudent && (role === "coordinator" || role === "administrator") && (
                  <NavRow to={`/schedule-history?studentUserId=${studentQuery}`} icon="clock">
                    Schedule activity history
                  </NavRow>
                )}
              </ul>
            </PanelSection>

            <PanelSection title="Student record">
              <DetailRows>
                <DetailRow label="Email">{student.email}</DetailRow>
                <DetailRow label="Student type">{humanize(student.studentType)}</DetailRow>
                <DetailRow label="Academic standing" id="drawerTriggerReason">
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${standing.dot}`}
                    />
                    {standingText(student.academicStanding, student.gpa)}
                  </span>
                </DetailRow>
                <DetailRow label="Faculty">{student.faculty || "Not assigned"}</DetailRow>
                <DetailRow label="Assigned advisor" id="drawerAdvisor">
                  {student.assignedAdvisor ? (
                    <>
                      {student.assignedAdvisor.fullName}
                      <span className="block font-normal text-muted">
                        {student.assignedAdvisor.email}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">Unassigned</span>
                  )}
                </DetailRow>
                <DetailRow label="Workflow stage" id="drawerStatusBadge">
                  {humanize(student.schedule.status)}
                </DetailRow>
                <DetailRow label="Blocking step">
                  {student.schedule.blockingStep || "None"}
                </DetailRow>
                <DetailRow label="Study group">{student.studyGroup || "Not assigned"}</DetailRow>
                <DetailRow label="Enrollment status">
                  {student.enrollmentStatus
                    ? humanize(student.enrollmentStatus)
                    : enrollmentStatusLabel(null)}
                </DetailRow>
                <DetailRow label="Last schedule update" className="tabular-nums">
                  {student.schedule.updatedAt ? formatInstant(student.schedule.updatedAt) : "Never"}
                </DetailRow>
              </DetailRows>
            </PanelSection>

            {student.advisingReasons.length > 0 && (
              <PanelSection title="Advising triggers">
                <ul className="space-y-2 text-sm text-ink">
                  {student.advisingReasons.map((reason, index) => (
                    <li key={index} className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-amber-600"
                      />
                      <span className="min-w-0">{reason}</span>
                    </li>
                  ))}
                </ul>
              </PanelSection>
            )}

            {canViewMandatoryCandidates && (
              <PanelSection
                title="Mandatory course candidates"
                description="Failed and unattended courses that remain mandatory unless removed."
                aside={
                  mandatoryCandidates.data && (
                    <span className={`${badge.neutral} tabular-nums`}>
                      {mandatoryCandidates.data.candidates.length}
                    </span>
                  )
                }
              >
                {mandatoryCandidates.isPending ? (
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <span aria-hidden="true" className={spinner} />
                    Loading candidates…
                  </p>
                ) : mandatoryCandidates.isError ? (
                  <p role="alert" className={errorNote}>
                    {mandatoryCandidates.error.message}
                  </p>
                ) : mandatoryCandidates.data?.candidates.length ? (
                  <ul className="divide-y divide-line border-y border-line">
                    {mandatoryCandidates.data.candidates.map((course) => (
                      <li key={course.courseCode} className="py-3">
                        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-ink">
                              {course.courseCode}
                            </div>
                            <div className="text-sm text-muted">
                              {course.courseName ?? "Catalogue details unavailable"}
                            </div>
                          </div>
                          {course.creditHours != null && (
                            <span className="text-sm font-medium text-ink tabular-nums">
                              {course.creditHours} hrs
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {course.sourceStatuses.map((status) => (
                            <span
                              key={status}
                              className={status === "failed" ? badge.danger : badge.warning}
                            >
                              {humanize(status)}
                            </span>
                          ))}
                          {course.latestGrade && (
                            <span className={`${badge.neutral} tabular-nums`}>
                              Grade {course.latestGrade}
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <Icon name="check" className="size-4 text-emerald-700" />
                    No failed or unattended courses are currently mandatory candidates.
                  </p>
                )}
              </PanelSection>
            )}

            <PanelSection title="Credit hour allowance">
              <CreditHourAllowance allowance={student.creditHourAllowance} />
            </PanelSection>

            {canRequestExtraCreditHours(role, student.studentType) && (
              <ExtraCreditHoursForm studentId={studentId} />
            )}

            <StudentRecommendationsSection
              studentId={student.id}
              role={role}
              viewerId={viewerId}
              assignedAdvisorId={student.assignedAdvisor?.id ?? null}
            />

            {canViewMandatoryCandidates && (
              <StudentPreferencesCard studentId={studentId} embedded />
            )}

            {canAssignAdvisor && (
              <PanelSection
                title="Advisor assignment"
                description="Choose an active advisor for this advising student."
              >
                {advisors.isPending ? (
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <span aria-hidden="true" className={spinner} />
                    Loading advisors…
                  </p>
                ) : advisors.isError ? (
                  <p role="alert" className={errorNote}>
                    {advisors.error.message}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <label
                      htmlFor="advisorAssignment"
                      className="block text-sm font-medium text-ink"
                    >
                      Assign or reassign advisor
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <select
                        id="advisorAssignment"
                        value={selectedAdvisorId}
                        onChange={(event) => setSelectedAdvisorId(event.target.value)}
                        disabled={assignMutation.isPending || advisors.data.length === 0}
                        className={`${fieldInput} sm:flex-1`}
                      >
                        <option value="">
                          {advisors.data.length === 0
                            ? "No active advisors available"
                            : "Select an advisor"}
                        </option>
                        {advisors.data.map((advisor) => (
                          <option key={advisor.id} value={advisor.id}>
                            {advisor.fullName} · {advisor.email}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className={`${glassButton} shrink-0`}
                        onClick={assignAdvisor}
                        disabled={
                          !selectedAdvisorId ||
                          selectedAdvisorId === student.assignedAdvisor?.id ||
                          assignMutation.isPending ||
                          advisors.data.length === 0
                        }
                      >
                        {assignMutation.isPending && (
                          <span aria-hidden="true" className={spinner} />
                        )}
                        {assignMutation.isPending
                          ? "Saving…"
                          : student.assignedAdvisor
                            ? "Reassign advisor"
                            : "Assign advisor"}
                      </button>
                    </div>
                  </div>
                )}
                {assignMutation.isError && (
                  <p role="alert" className={`${errorNote} mt-3`}>
                    {assignMutation.error.message}
                  </p>
                )}
              </PanelSection>
            )}

            {canManageStatus && (
              <PanelSection
                title="Account access"
                description={
                  isActive ? "Active accounts can sign in." : "Inactive accounts cannot sign in."
                }
                aside={
                  <span className={isActive ? badge.success : badge.danger}>
                    {isActive ? "Active" : "Inactive"}
                  </span>
                }
              >
                <button
                  type="button"
                  onClick={() => statusMutation.mutate({ id: student.id, active: !isActive })}
                  disabled={statusMutation.isPending}
                  className={`${glassButton} w-full sm:w-auto`}
                >
                  {statusMutation.isPending && <span aria-hidden="true" className={spinner} />}
                  {statusMutation.isPending
                    ? "Saving…"
                    : isActive
                      ? "Deactivate account"
                      : "Activate account"}
                </button>
                {statusMutation.isError && (
                  <p role="alert" className={`${errorNote} mt-3`}>
                    {statusMutation.error.message}
                  </p>
                )}
              </PanelSection>
            )}
          </div>
        )}
      </PanelBody>
    </div>
  );
}
