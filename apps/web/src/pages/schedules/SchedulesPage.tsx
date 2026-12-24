import { AssignDraftCourseSlots } from "./components/AssignDraftCourseSlots";
import { DraftTimetableBuilder } from "./components/DraftTimetableBuilder";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import { rememberStudent } from "../../shared/recent-students";

import { QueryState } from "../../shared/ui/QueryState";
import { ConfirmDialog, Dialog, DialogClose } from "../../shared/ui/Dialog";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  pressable,
  glassPanel,
  pageIntro,
  pageTitle,
  glassButton,
  fieldInput,
  primaryButton,
  spinner,
  iconLean,
  iconLeanBack,
  iconLift,
} from "../../shared/ui/styles";
import { formatInstant } from "../../shared/ui/labels";
import {
  useScheduleStudents,
  useWeeklySchedule,
  scheduleUnavailableMessages,
} from "../../shared/api/schedules";
import { ScheduleSummaryCard } from "./components/ScheduleSummaryCard";
import { WeeklyCalendar } from "./components/WeeklyCalendar";
import {
  ScheduleStudentBrowser,
  ScheduleStudentSwitcher,
} from "./components/ScheduleStudentPicker";
import { ScheduleExportActions } from "./components/ScheduleExportActions";
import { StudentPreferencesCard } from "../advising/components/StudentPreferencesCard";
import {
  useAddAdvisingDraftCourse,
  useAdvisingDraftCourseSlots,
  useCreateAdvisingDraftSchedule,
  useEligibleAdvisingDraftCourses,
  useMarkAdvisingScheduleReady,
  useProcessAdvisingSchedule,
  useReopenAdvisingSchedule,
  useRemoveAdvisingDraftCourse,
  useSaveAdvisingDraftSchedule,
} from "./queries";

const timetableSurface = glassPanel + " min-w-0 divide-y divide-line";
const timetableSection = "min-w-0 px-4 py-4 text-sm sm:px-6 sm:py-5";

export function SchedulesPage() {
  const account = useAccount();
  const own = account.data?.role.endsWith("student") ?? false;
  const staff = Boolean(account.data) && !own;
  const canViewStudentPreferences =
    account.data?.role === "advisor" || account.data?.role === "coordinator";
  const [params, setParams] = useSearchParams();
  const studentId = staff ? params.get("student") : null;
  const students = useScheduleStudents(staff);
  const weekly = useWeeklySchedule(studentId, own);
  const removeCourse = useRemoveAdvisingDraftCourse(studentId);
  const createDraft = useCreateAdvisingDraftSchedule(studentId);
  const saveDraft = useSaveAdvisingDraftSchedule(studentId);
  const markReady = useMarkAdvisingScheduleReady(studentId);
  const processSchedule = useProcessAdvisingSchedule(studentId);
  const reopenSchedule = useReopenAdvisingSchedule(studentId);
  const addCourse = useAddAdvisingDraftCourse(studentId);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [confirmProcess, setConfirmProcess] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [courseToRemove, setCourseToRemove] = useState<{
    courseCode: string;
    courseName: string;
  } | null>(null);
  const [courseToAdd, setCourseToAdd] = useState("");
  const [courseToInspect, setCourseToInspect] = useState("");
  const result = weekly.data;
  const schedule = result?.schedule;
  const selectedStudent =
    staff && studentId ? students.data?.find((s) => s.id === studentId) : null;
  const viewerId = account.data?.id;
  useEffect(() => {
    if (!viewerId || !selectedStudent) return;
    rememberStudent(viewerId, {
      id: selectedStudent.id,
      fullName: selectedStudent.fullName,
      studentId: selectedStudent.studentId ?? null,
      studentType: selectedStudent.studentType,
    });
  }, [viewerId, selectedStudent]);
  const isAdvisingStudent =
    selectedStudent?.studentType === "advising-student" ||
    result?.student.studentType === "advising-student";
  const canEditDraft =
    (account.data?.role === "advisor" || account.data?.role === "coordinator") &&
    isAdvisingStudent &&
    schedule?.kind === "advising" &&
    schedule.stage === "draft" &&
    schedule.courses !== undefined;
  const canCreateDraft =
    (account.data?.role === "advisor" || account.data?.role === "coordinator") &&
    isAdvisingStudent &&
    result?.availability === "no-schedule";
  const canValidateDraft =
    (account.data?.role === "advisor" || account.data?.role === "coordinator") &&
    isAdvisingStudent &&
    schedule?.kind === "advising" &&
    schedule.stage === "draft";
  const canProcessSchedule =
    (account.data?.role === "advisor" || account.data?.role === "coordinator") &&
    isAdvisingStudent &&
    schedule?.kind === "advising" &&
    schedule.stage === "review-ready";
  const canReopenSchedule =
    (account.data?.role === "advisor" || account.data?.role === "coordinator") &&
    isAdvisingStudent &&
    schedule?.kind === "advising" &&
    schedule.stage === "processed";
  const eligibleCourses = useEligibleAdvisingDraftCourses(studentId, canEditDraft);
  const chosenCourseCodes = new Set(schedule?.courses?.map((course) => course.courseCode) ?? []);
  const inspectedCourseCode = chosenCourseCodes.has(courseToInspect) ? courseToInspect : "";
  const courseSlots = useAdvisingDraftCourseSlots(
    studentId,
    inspectedCourseCode,
    schedule?.revision ?? null,
    canEditDraft,
  );

  useEffect(() => {
    setCourseToInspect("");
    setConfirmProcess(false);
    setConfirmReopen(false);
    setReopenReason("");
  }, [studentId]);

  function selectStudent(id: string | null) {
    setParams(id ? { student: id } : {});
  }

  function confirmRemoval() {
    if (!courseToRemove || !schedule) return;
    removeCourse.mutate(
      { courseCode: courseToRemove.courseCode, expectedRevision: schedule.revision },
      {
        onSuccess: () => setCourseToRemove(null),
      },
    );
  }
  return (
    <div className="mx-auto w-full max-w-[1280px] min-w-0">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Timetable</h1>
        </div>
        {account.data?.role === "normal-student" && (
          <Link className={glassButton} to="/requests">
            <Icon name="swap" className={iconLift} />
            Explore whole-schedule swaps
          </Link>
        )}
        {staff && (
          <Link className={glassButton} to={account.data?.role === "advisor" ? "/" : "/roster"}>
            <Icon name="arrow" className={iconLeanBack} />
            {account.data?.role === "advisor" ? "Back to home" : "Back to students"}
          </Link>
        )}
      </div>
      {staff && studentId && (
        <ScheduleStudentSwitcher
          students={students}
          label={account.data?.role === "advisor" ? "Advising student" : "Student"}
          studentId={studentId}
          onChange={selectStudent}
        />
      )}
      {staff && !studentId ? (
        <ScheduleStudentBrowser
          students={students}
          heading={account.data?.role === "advisor" ? "Advising students" : "Students"}
          onSelect={selectStudent}
        />
      ) : (
        <>
          <QueryState
            pending={weekly.isPending}
            error={weekly.isError}
            retry={() => weekly.refetch()}
          />
          {weekly.isError && (
            <p role="alert" className="mb-4 text-sm text-muted">
              {weekly.error.message}
            </p>
          )}
          {(result || (canViewStudentPreferences && studentId && isAdvisingStudent)) && (
            <div className={timetableSurface}>
              {result && <ScheduleSummaryCard result={result} />}
              {canViewStudentPreferences && studentId && isAdvisingStudent && (
                <StudentPreferencesCard studentId={studentId} compact />
              )}
              {result && result.availability !== "available" && (
                <p role="status" className={timetableSection}>
                  {scheduleUnavailableMessages[result.availability]}
                </p>
              )}
              {canCreateDraft && (
                <section className={timetableSection} aria-label="Create draft schedule">
                  <h2 className="text-sm font-semibold text-ink">Create open draft schedule</h2>
                  <p className="mt-1 text-xs text-muted">
                    Create an initial open draft schedule for this advising student. Any submitted
                    scheduling preferences are shown above for reference; preferences are optional
                    and their absence does not block schedule creation.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={glassButton}
                      disabled={createDraft.isPending}
                      onClick={() => createDraft.mutate()}
                    >
                      {createDraft.isPending && <span aria-hidden="true" className={spinner} />}
                      {createDraft.isPending ? "Creating draft schedule…" : "Create draft schedule"}
                    </button>
                    {createDraft.isError && (
                      <p role="alert" className="text-xs text-red-700">
                        {createDraft.error.message}
                      </p>
                    )}
                  </div>
                </section>
              )}
              {schedule && (
                <>
                  {own && schedule.stage === "processed" && (
                    <div className={timetableSection}>
                      <ScheduleExportActions />
                    </div>
                  )}
                  {schedule.stage === "review-ready" && (
                    <p className={`${timetableSection} text-muted`}>
                      This completed schedule is ready for student review and is not yet final.
                      {own && " Download and printing become available after processing."}
                    </p>
                  )}

                  {canEditDraft && (
                    <section className={timetableSection} aria-label="Draft schedule">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-semibold">
                            Draft schedule{" "}
                            {schedule.blockingIssues.length > 0 ? "(incomplete)" : ""}
                          </h2>
                          <p className="mt-1 text-xs text-muted">
                            Save this advising schedule as a draft at any stage to keep your
                            progress and continue editing it later.
                          </p>
                        </div>
                        <button
                          type="button"
                          className={glassButton}
                          disabled={saveDraft.isPending}
                          onClick={() => {
                            setSaveSuccessMessage(null);
                            saveDraft.mutate(
                              { expectedRevision: schedule.revision },
                              {
                                onSuccess: () => {
                                  setSaveSuccessMessage(
                                    "Draft schedule saved. You can continue editing it at any time.",
                                  );
                                },
                              },
                            );
                          }}
                        >
                          {saveDraft.isPending && <span aria-hidden="true" className={spinner} />}
                          {saveDraft.isPending ? "Saving draft…" : "Save as draft"}
                        </button>
                      </div>
                      {studentId && schedule.courses && schedule.courses.length > 0 && (
                        <div className="mt-3">
                          <DraftTimetableBuilder
                            key={studentId}
                            studentId={studentId}
                            revision={schedule.revision}
                            disabled={Boolean(
                              schedule.term.advisingDeadline &&
                              Date.parse(schedule.term.advisingDeadline) < Date.now(),
                            )}
                          />
                        </div>
                      )}
                      {saveSuccessMessage && (
                        <p
                          role="status"
                          className="mt-3 text-xs text-emerald-800 motion-safe:animate-rise"
                        >
                          {saveSuccessMessage}
                        </p>
                      )}
                      {saveDraft.isError && (
                        <p role="alert" className="mt-3 text-xs text-red-700">
                          {saveDraft.error.message}
                        </p>
                      )}
                    </section>
                  )}
                  {canEditDraft && schedule.courses && (
                    <section className={timetableSection} aria-label="Draft courses">
                      <h2 className="text-sm font-semibold">Draft courses</h2>
                      <p className="mt-1 text-xs text-muted">
                        Mandatory courses stay on this draft. A non-mandatory course can be removed.
                      </p>
                      {schedule.creditHourSummary && (
                        <dl
                          className="mt-2 grid grid-cols-2 gap-2 border-y border-line py-2 sm:grid-cols-4"
                          aria-label="Credit hour summary"
                        >
                          <div>
                            <dt className="text-xs text-muted">Selected</dt>
                            <dd className="mt-1 text-sm font-semibold">
                              {schedule.creditHourSummary.selectedHours} hours
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted">Allowed</dt>
                            <dd className="mt-1 text-sm font-semibold">
                              {schedule.creditHourSummary.allowedHours === null
                                ? "Unavailable"
                                : `${schedule.creditHourSummary.allowedHours} hours`}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted">Extra</dt>
                            <dd className="mt-1 text-sm font-semibold">
                              {schedule.creditHourSummary.extraHours} hours
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted">Remaining</dt>
                            <dd className="mt-1 text-sm font-semibold">
                              {schedule.creditHourSummary.remainingHours === null
                                ? "Unavailable"
                                : `${schedule.creditHourSummary.remainingHours} hours`}
                            </dd>
                          </div>
                        </dl>
                      )}
                      {schedule.courses.length === 0 ? (
                        <p className="mt-3 text-sm text-muted">
                          No courses remain on this draft schedule.
                        </p>
                      ) : (
                        <ul className="mt-3">
                          {schedule.courses.map((course) => (
                            <li
                              key={course.courseCode}
                              className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 first:border-t-0"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-semibold">
                                  {course.courseCode}
                                  <span className="font-medium text-muted">
                                    {" "}
                                    · {course.courseName}
                                  </span>
                                </p>
                                <p className="mt-1 text-xs text-muted">
                                  {course.mandatory
                                    ? "Mandatory — cannot be removed"
                                    : "Non-mandatory course"}
                                </p>
                              </div>
                              {course.mandatory ? (
                                <span className={badge.neutral}>Protected</span>
                              ) : (
                                <button
                                  type="button"
                                  className={glassButton}
                                  disabled={removeCourse.isPending}
                                  aria-label={`Remove ${course.courseCode} ${course.courseName}`}
                                  onClick={() =>
                                    setCourseToRemove({
                                      courseCode: course.courseCode,
                                      courseName: course.courseName,
                                    })
                                  }
                                >
                                  Remove
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                  {canEditDraft && schedule && (
                    <section className={timetableSection} aria-label="Add eligible course">
                      <h2 className="text-sm font-semibold">Add an eligible course</h2>
                      <p className="mt-1 text-xs text-muted">
                        Add a published, prerequisite-eligible non-mandatory course to this draft.
                      </p>
                      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1">
                          <label
                            className="mb-1 block text-xs font-semibold"
                            htmlFor="eligible-draft-course"
                          >
                            Eligible course
                          </label>
                          <select
                            id="eligible-draft-course"
                            className={fieldInput}
                            value={courseToAdd}
                            disabled={eligibleCourses.isPending || addCourse.isPending}
                            onChange={(event) => setCourseToAdd(event.target.value)}
                          >
                            <option value="">Select a course</option>
                            {eligibleCourses.data?.map((course) => (
                              <option key={course.code} value={course.code}>
                                {course.code} · {course.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          className={glassButton}
                          disabled={
                            !courseToAdd || addCourse.isPending || eligibleCourses.isPending
                          }
                          onClick={() =>
                            addCourse.mutate(
                              { courseCode: courseToAdd, expectedRevision: schedule.revision },
                              { onSuccess: () => setCourseToAdd("") },
                            )
                          }
                        >
                          {addCourse.isPending && <span aria-hidden="true" className={spinner} />}
                          {addCourse.isPending ? "Adding course…" : "Add course"}
                        </button>
                      </div>
                      {eligibleCourses.isPending && (
                        <p className="mt-2 text-xs text-muted" role="status">
                          Loading eligible courses…
                        </p>
                      )}
                      {eligibleCourses.isError && (
                        <p className="mt-2 text-xs text-red-700" role="alert">
                          {eligibleCourses.error.message}
                        </p>
                      )}
                      {!eligibleCourses.isPending &&
                        !eligibleCourses.isError &&
                        eligibleCourses.data?.length === 0 && (
                          <p className="mt-2 text-xs text-muted">
                            No eligible non-mandatory courses are available to add.
                          </p>
                        )}
                      {addCourse.isError && (
                        <p className="mt-3 text-xs text-red-700" role="alert">
                          {addCourse.error.message}
                        </p>
                      )}
                    </section>
                  )}
                  {canValidateDraft && (
                    <section
                      className={`${timetableSection} ${
                        schedule.blockingIssues.length > 0
                          ? "border-amber-200 bg-amber-50"
                          : "border-emerald-200 bg-emerald-50"
                      }`}
                      aria-label="Schedule validation issues"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2
                          className={`text-sm font-semibold ${
                            schedule.blockingIssues.length > 0
                              ? "text-amber-950"
                              : "text-emerald-950"
                          }`}
                        >
                          {schedule.blockingIssues.length > 0
                            ? "Draft validation issues"
                            : "Draft schedule valid"}
                        </h2>
                        <span
                          className={
                            schedule.blockingIssues.length > 0 ? badge.warning : badge.success
                          }
                        >
                          {schedule.blockingIssues.length > 0
                            ? schedule.blockingIssues.length === 1
                              ? "1 issue requires attention"
                              : `${schedule.blockingIssues.length} issues require attention`
                            : "Valid for review"}
                        </span>
                      </div>
                      <p
                        className={`mt-1 text-xs ${
                          schedule.blockingIssues.length > 0 ? "text-amber-900" : "text-emerald-800"
                        }`}
                      >
                        {schedule.blockingIssues.length > 0
                          ? "Resolve all validation issues across mandatory courses, required slots, prerequisites, offerings, timetable clashes, capacity and credit hours before processing this schedule:"
                          : "All validation checks passed: mandatory courses, required slots, prerequisites, published offerings, timetable clashes, capacity, and credit hours are valid."}
                      </p>
                      {schedule.blockingIssues.length > 0 && (
                        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs text-amber-900">
                          {schedule.blockingIssues.map((issue) => (
                            <li key={issue}>{issue}</li>
                          ))}
                        </ul>
                      )}
                      {schedule.blockingIssues.length === 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            className={glassButton}
                            disabled={markReady.isPending}
                            onClick={() =>
                              markReady.mutate({ expectedRevision: schedule.revision })
                            }
                          >
                            {markReady.isPending && <span aria-hidden="true" className={spinner} />}
                            {markReady.isPending
                              ? "Marking ready for review…"
                              : "Mark Ready for Student Review"}
                          </button>
                          {markReady.isError && (
                            <p role="alert" className="text-xs text-red-700">
                              {markReady.error.message}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                  {canEditDraft && schedule?.courses && (
                    <section className={timetableSection} aria-label="View course slots">
                      <h2 className="text-sm font-semibold">View course slots</h2>
                      <p className="mt-1 text-xs text-muted">
                        Published lecture, tutorial and lab groups for courses on this draft.
                        Viewing slots does not assign a group or reserve a seat.
                      </p>
                      <div className="mt-3 max-w-xl">
                        <label
                          className="mb-1 block text-xs font-semibold"
                          htmlFor="draft-slot-course"
                        >
                          Chosen course
                        </label>
                        <select
                          id="draft-slot-course"
                          className={fieldInput}
                          value={inspectedCourseCode}
                          onChange={(event) => setCourseToInspect(event.target.value)}
                        >
                          <option value="">Select a chosen course</option>
                          {schedule.courses.map((course) => (
                            <option key={course.courseCode} value={course.courseCode}>
                              {course.courseCode} · {course.courseName}
                            </option>
                          ))}
                        </select>
                      </div>
                      {inspectedCourseCode && courseSlots.isFetching && !courseSlots.data && (
                        <p className="mt-3 text-sm text-muted" role="status">
                          Loading published slot groups…
                        </p>
                      )}
                      {inspectedCourseCode && courseSlots.isFetching && courseSlots.data && (
                        <p className="mt-3 text-sm text-muted" role="status">
                          Refreshing slot capacity…
                        </p>
                      )}
                      {inspectedCourseCode && courseSlots.isError && (
                        <div className="mt-3 text-sm" role="alert">
                          <p className="text-red-700">{courseSlots.error.message}</p>
                          <button
                            type="button"
                            className={`${glassButton} mt-2`}
                            onClick={() => void courseSlots.refetch()}
                          >
                            Retry
                          </button>
                        </div>
                      )}
                      {courseSlots.data &&
                        !courseSlots.isError &&
                        courseSlots.data.course.code === inspectedCourseCode && (
                          <div className="mt-4" aria-busy={courseSlots.isFetching}>
                            <p className="mb-2 text-xs text-muted">
                              {courseSlots.data.academicTerm?.name ?? "Selected term"} ·{" "}
                              {courseSlots.data.academicTerm?.academicYear}
                            </p>
                            <button
                              type="button"
                              className={`${pressable} mb-2 min-h-11 text-sm font-medium text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`}
                              disabled={courseSlots.isFetching}
                              onClick={() => void courseSlots.refetch()}
                            >
                              Refresh slot capacity
                            </button>
                            {courseSlots.data.slots.length === 0 ? (
                              <p className="text-sm text-muted">
                                No published slot groups are available.
                              </p>
                            ) : (
                              <ul className="divide-y divide-line border-y border-line">
                                {courseSlots.data.slots.map((slot) => (
                                  <li
                                    key={slot.id}
                                    className="flex flex-col items-start justify-between gap-2 py-3 text-sm sm:flex-row sm:gap-x-5"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-semibold capitalize">
                                        {slot.component} · Group {slot.groupNumber} · Session{" "}
                                        {slot.sessionNumber}
                                      </p>
                                      <p className="mt-1 text-xs text-muted">
                                        {
                                          (
                                            [
                                              "Sunday",
                                              "Monday",
                                              "Tuesday",
                                              "Wednesday",
                                              "Thursday",
                                              "Friday",
                                              "Saturday",
                                            ] as const
                                          )[slot.day]
                                        }
                                        , {slot.startTime}–{slot.endTime} · {slot.room}
                                      </p>
                                      {slot.instructor && (
                                        <p className="mt-1 text-xs text-muted">{slot.instructor}</p>
                                      )}
                                    </div>
                                    <p className="text-xs font-medium text-muted">
                                      {slot.remainingCapacity === 0
                                        ? "Full · 0 seats remaining"
                                        : `${slot.remainingCapacity} of ${slot.maximumCapacity} seats remaining`}
                                    </p>
                                  </li>
                                ))}
                              </ul>
                            )}
                            <AssignDraftCourseSlots
                              key={`${studentId}:${inspectedCourseCode}:${schedule.revision}`}
                              studentId={studentId}
                              revision={schedule.revision}
                              offering={courseSlots.data}
                              assignedSlotIds={schedule.sessions
                                .filter((session) => session.courseCode === inspectedCourseCode)
                                .map((session) =>
                                  session.id.slice(`${inspectedCourseCode}:`.length),
                                )}
                              assigned={schedule.sessions.some(
                                (session) => session.courseCode === inspectedCourseCode,
                              )}
                            />
                          </div>
                        )}
                    </section>
                  )}
                  {canProcessSchedule && (
                    <section className={timetableSection} aria-label="Process advising schedule">
                      <h2 className="text-sm font-semibold">Process advising schedule</h2>
                      <p className="mt-1 text-xs text-muted">
                        Processing finalizes this schedule. Pending slot-change requests and
                        unresolved extra-hours approval or payment choices must be completed first.
                      </p>
                      {schedule.blockingIssues.length > 0 && (
                        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs text-amber-900">
                          {schedule.blockingIssues.map((issue) => (
                            <li key={issue}>{issue}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={glassButton}
                          disabled={processSchedule.isPending || schedule.blockingIssues.length > 0}
                          onClick={() => {
                            processSchedule.reset();
                            setConfirmProcess(true);
                          }}
                        >
                          Process schedule
                          <Icon name="arrow" className={iconLean} />
                        </button>
                        {processSchedule.isError && !confirmProcess && (
                          <p role="alert" className="text-xs text-red-700">
                            {processSchedule.error.message}
                          </p>
                        )}
                      </div>
                    </section>
                  )}
                  {canReopenSchedule && (
                    <section className={timetableSection} aria-label="Reopen advising schedule">
                      <h2 className="text-sm font-semibold">Reopen advising schedule</h2>
                      <p className="mt-1 text-xs text-muted">
                        Reopening returns the schedule to Draft and hides it from the student until
                        it is completed, validated, and marked Ready for Student Review again.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={glassButton}
                          disabled={reopenSchedule.isPending}
                          onClick={() => {
                            reopenSchedule.reset();
                            setReopenReason("");
                            setConfirmReopen(true);
                          }}
                        >
                          Reopen schedule
                        </button>
                        {reopenSchedule.isError && !confirmReopen && (
                          <p role="alert" className="text-xs text-red-700">
                            {reopenSchedule.error.message}
                          </p>
                        )}
                      </div>
                    </section>
                  )}
                  <div className={timetableSection}>
                    <WeeklyCalendar sessions={schedule.sessions} />
                    <p className="mt-3 text-xs text-muted">
                      Read-only schedule · Updated {formatInstant(schedule.updatedAt)}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
      {courseToRemove && (
        <ConfirmDialog
          title={`Remove ${courseToRemove.courseCode}?`}
          description={
            <>
              <p>
                Remove {courseToRemove.courseCode} {courseToRemove.courseName} from this advising
                student's draft schedule. Other courses stay on the draft.
              </p>
              {removeCourse.isError && (
                <p role="alert" className="mt-3 text-sm text-red-800">
                  {removeCourse.error.message}
                </p>
              )}
            </>
          }
          confirmLabel={removeCourse.isPending ? "Removing course…" : "Remove course"}
          danger
          pending={removeCourse.isPending}
          onCancel={() => {
            if (!removeCourse.isPending) setCourseToRemove(null);
          }}
          onConfirm={confirmRemoval}
        />
      )}
      {confirmProcess && canProcessSchedule && schedule && (
        <ConfirmDialog
          title="Process this advising schedule?"
          description={
            <>
              <p>
                Processing finalizes the current schedule revision. The student can view and
                download it afterward, but cannot submit a new pre-processing slot-change request.
              </p>
              <p className="mt-2">
                Any Pending slot-change request or unresolved extra-hours approval or payment choice
                will prevent processing.
              </p>
              {processSchedule.isError && (
                <p role="alert" className="mt-3 text-red-800">
                  {processSchedule.error.message}
                </p>
              )}
            </>
          }
          confirmLabel={processSchedule.isPending ? "Processing schedule…" : "Process schedule"}
          pending={processSchedule.isPending}
          onCancel={() => {
            if (!processSchedule.isPending) {
              processSchedule.reset();
              setConfirmProcess(false);
            }
          }}
          onConfirm={() =>
            processSchedule.mutate(
              { expectedRevision: schedule.revision },
              { onSuccess: () => setConfirmProcess(false) },
            )
          }
        />
      )}
      {confirmReopen && canReopenSchedule && schedule && (
        <Dialog
          labelledBy="reopen-schedule-title"
          onClose={() => {
            if (!reopenSchedule.isPending) {
              reopenSchedule.reset();
              setConfirmReopen(false);
              setReopenReason("");
            }
          }}
          dismissible={!reopenSchedule.isPending}
          className="max-w-lg"
        >
          <h2
            id="reopen-schedule-title"
            tabIndex={-1}
            className="font-editorial text-2xl leading-tight"
          >
            Reopen this advising schedule?
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The student will no longer be able to view or download this schedule. It will return to
            Draft and stay hidden until it is completed, validated, and released for student review
            again.
          </p>
          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              reopenSchedule.mutate(
                { expectedRevision: schedule.revision, reason: reopenReason.trim() },
                {
                  onSuccess: () => {
                    setConfirmReopen(false);
                    setReopenReason("");
                  },
                },
              );
            }}
          >
            <label htmlFor="reopen-schedule-reason" className="block text-sm font-medium">
              Reason <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="reopen-schedule-reason"
              className={`${fieldInput} mt-1 min-h-28 resize-y text-base`}
              value={reopenReason}
              onChange={(event) => setReopenReason(event.target.value)}
              maxLength={500}
              required
              aria-describedby="reopen-schedule-reason-help"
              data-dialog-initial-focus
            />
            <p id="reopen-schedule-reason-help" className="mt-1 text-xs text-muted">
              Explain why the finalized schedule needs changes. Up to 500 characters.
            </p>
            {reopenSchedule.isError && (
              <p role="alert" className="mt-3 text-sm text-red-800">
                {reopenSchedule.error.message}
              </p>
            )}
            <div className="mt-7 flex flex-wrap justify-end gap-3 border-t border-line pt-5">
              <DialogClose className={glassButton} disabled={reopenSchedule.isPending}>
                Cancel
              </DialogClose>
              <button
                type="submit"
                className={primaryButton}
                disabled={
                  reopenSchedule.isPending ||
                  !reopenReason.trim() ||
                  reopenReason.trim().length > 500
                }
              >
                {reopenSchedule.isPending && <span aria-hidden="true" className={spinner} />}
                {reopenSchedule.isPending ? "Reopening schedule…" : "Reopen schedule"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
