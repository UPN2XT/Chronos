# Weekly schedules

`/timetable` displays the current academic term's recurring weekly schedule,
with course code/name, lecture/tutorial/lab groups, start/end times, locations,
instructors when recorded, and all seven days including days off. The calendar
uses Saturday-first weeks and `Africa/Cairo` wall times. Its Day list provides
the same assignments in a compact layout. Short sessions can be scrolled or
read in Day list; overlapping staff drafts occupy separate calendar lanes.
Time labels and all day columns share grid rows defined by actual session start
and end times. Each card spans these rows, and short breaks retain enough space
for their labels. The first row starts at the earliest session's exact time.

The student home page includes a Today's schedule card with the same permitted
assignments, ordered by start time for the current day in `Africa/Cairo`.
It shows a day-off state only when an available schedule has no sessions that
day, and preserves unavailable and review-ready states. The date updates every
minute while the page stays open. A Full timetable link opens `/timetable`.
The home card and weekly calendar share their API hook and session-card styles.

Students use `GET /api/schedules/me`. Staff use the role-scoped student picker
at `GET /api/schedules/students` and
`GET /api/schedules/students/{studentId}`. Coordinator/Administrator roster
details link directly to the chosen student's timetable. There are no public
schedule write endpoints in this feature, including for Administrators.

## Access and visibility

| Caller           | Permitted schedules                                                                  |
| ---------------- | ------------------------------------------------------------------------------------ |
| Normal Student   | Own processed standard schedule only                                                 |
| Advising Student | Own completed draft explicitly released for review, and own processed schedule       |
| Advisor          | Any advising student's draft, review-ready or processed schedule                     |
| Coordinator      | All advising schedules; processed normal schedules are accessible through the roster |
| Administrator    | Read-only student schedules                                                          |

Student-to-student requests are rejected before reading the target's records.
The selected term comes from `StudentProfile.currentAcademicTermId`; the service
never silently falls back to a previous term. Missing terms/schedules have
explicit unavailable states. A hidden draft returns `schedule: null`, without
assignments, course names, validation issues, revision or timestamps.

Review/processing evidence must identify the same schedule and revision. An
advising release must be recorded by an Advisor or Coordinator. Returning to
Draft or Reopened revokes student access; intervening request, approval or
payment statuses retain a valid release. Reads recheck required courses,
every component session, consistent component group numbers, published term
offerings and their revisions, slot existence, timetable clashes and capacity.
They also require completed academic-validation evidence for that revision,
with no recorded blocking issues. Advisor and Coordinator draft views recompute
and list current validation issues for missing mandatory courses, missing
component sessions, unmet prerequisites, unpublished offerings, timetable
clashes, capacity and allowed/approved credit-hour limits. Persisted issue lists
from an older revision are not reused as current results. The
`GET /api/schedules/students/{studentId}/validation` endpoint returns the same
draft-only issue list and validity state; it rejects other roles and non-draft
schedules.

## Persistence and domain boundaries

- `AcademicTerm` owns term/teaching dates, university deadlines and timezone.
- `Course` owns curriculum identity, major/semester/season information,
  prerequisites and required weekly session counts.
- `CourseOffering` owns published term offerings and teaching slots. Each slot
  has a stable ID, component, group, session number, day, times, room, instructor,
  maximum capacity and assigned count. Remaining capacity is calculated as
  maximum minus assigned count; it is not a separate mutable value.
- `StandardScheduleTemplate` owns a published group's assignments.
- `StudentSchedule` owns one current timetable per student/term, its revision,
  required courses, offering/slot assignments and academic-validation evidence.
- `ScheduleWorkflow` remains the source of workflow status. Its actions can now
  identify schedule revision and historical actor role without changing old
  profile-status behavior.

Models stay in their owning domains. Schedule reads call public accounts,
terms, courses and offerings services; client types come from the generated
OpenAPI contract. API declarations are in `schedules/calendar-contract.ts`.

This read feature does not implement the separate schedule-building,
review-release, processing, approval/payment or reopening operations. Future
writers must evaluate their academic rules, record validation and authorized
actions for the exact revision, and update assignments/capacity/history in one
transaction. A revision change invalidates previous validation/release evidence.
Offering mutations must preserve or explicitly reconcile referenced schedules.

Coordinator standard-group assignments validate current offerings and eligibility,
reserve and release session seats conditionally, and write revision validation and
workflow evidence in one transaction. A retry of the same validated assignment
returns the existing revision. Template edits are rejected while student schedules
reference the template; reassign those students first.

The API backfills legacy assigned counts from persisted schedules before serving
requests. Each term records the accounting version under its mutation lock, so
the backfill runs once and normal writes preserve counts thereafter. Both draft
and released records consume seats. Catalogue and term writers acquire the global
catalogue lock before the term lock so rename/deletion cannot race newly created
offering or schedule references. Future transcript/completion writers must use
that catalogue coordination when introducing course-code references.

## Demo initialization

Run `pnpm demo:init` with `SEED_USER_PASSWORD` configured. It provides 19 accounts:
two Normal Students, ten Advising Students, five Advisors, one Coordinator and one
Administrator. Existing primary login emails remain compatible. The second Normal
Student (`normal-student-2@student.chronos.example`, student ID `64-10099`) has
a processed Group 2 schedule for whole-schedule swap testing. Additional
advising logins are `advising-student-2@student.chronos.example` through
`advising-student-10@student.chronos.example`; additional advisors use
`advisor-2@chronos.example` through `advisor-5@chronos.example`.

| Advising login suffix | Example schedule                                 |
| --------------------- | ------------------------------------------------ |
| `advising-student`    | Completed, Ready for Student Review              |
| `advising-student-2`  | Processed                                        |
| `advising-student-3`  | Incomplete draft; a required session is missing  |
| `advising-student-4`  | Reopened; hidden from the student                |
| `advising-student-5`  | Not Started; no schedule                         |
| `advising-student-6`  | Complete private draft, not released             |
| `advising-student-7`  | Released schedule with Pending Approval workflow |
| `advising-student-8`  | Revision changed after release; hidden           |
| `advising-student-9`  | Completed, Ready for Student Review              |
| `advising-student-10` | Processed                                        |

Demo times, rooms, instructors and calendar dates are fictional.
