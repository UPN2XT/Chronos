# Chronos feature guide for the assistant

Chronos AI retrieves this guide to answer questions about Chronos features. Each section says who can use a feature, the rules
Chronos enforces and which assistant tools reach it. The backend checks every
role and rule again. Times are in `Africa/Cairo`. Every assistant action that
changes data waits for the user to press **Confirm** in the message box.

## Confirming assistant actions

The assistant runs read-only lookups straight away. Before it books, cancels,
submits, approves or changes anything, it shows "Confirm this action?" with a
plain description in the message box. Nothing changes until the user presses
**Confirm**. **Cancel**, or typing a new message, discards the proposal. A
proposal expires after ten minutes and can be confirmed once. The result comes
from Chronos itself: if a rule, limit or clash blocks the action, the reply
gives Chronos's reason. Marking one of your own notifications as read is the
only change that runs without a prompt.

## Room search and booking

Active normal students, advising students and advisors can search ordinary
rooms and book them instantly on the **Reserve a room** page (`/rooms`).
Search by Cairo date, duration, attendance and required facilities such as
Projector or Whiteboard. Results list each room's free intervals within its
opening hours. A search does not hold a room; booking rechecks availability.

Default booking limits: 30-minute increments, at most two hours per booking,
up to fourteen days ahead and three upcoming bookings per person. Staff can
change these limits. Bookings cannot be in the past, overnight, outside
opening hours or overlap another of your bookings in a different room. An
activity ending at 13:00 does not clash with one starting at 13:00. Published
teaching slots, confirmed reservations and staff closures make a room
unavailable. Draft offerings do not. Lecture halls never appear in this
search; they need an approved hall request.

Booking a room does not enroll a student in a course. Other students cannot
see your booking's purpose or organizer.

Assistant tools: `find_available_rooms` (date, durationMinutes, attendance,
facilities), then `reserve_room` with the chosen roomId, roomCode, startsAt,
endsAt, purpose and attendance. Booking limits come from
`GET /api/rooms/booking-policy` and facility choices from
`GET /api/rooms/facilities` through `execute_chronos_operation`.

## My reservations and cancellation

The **My reservations** page (`/rooms/reservations`) shows your own upcoming
and past bookings in a list with each booking's date, time and status. Use the
status filter to see upcoming reservations or History. You can cancel your
own future reservations, optionally with a reason. A reservation that has
started cannot be cancelled. Cancelling frees the interval for others.
Booking and cancellation notices appear in Notifications. Completed status
is derived from the end time.

Assistant tools: `list_my_room_reservations` (view upcoming, history or all,
with optional dateFrom and dateTo), then `cancel_my_room_reservation` with
the reservationId. Include roomCode, startsAt and endsAt so the confirmation
names the booking.

## Lecture-hall requests

Lecture halls need staff approval. Advisors and students with an active club
head assignment can search hall availability and submit a hall request on
the **Request a hall** page (`/rooms/halls`). A request is pending, not a
booking. Pending requests do not hold space and expire at the requested
start time. Pending hall requests and confirmed bookings share the same
upcoming-booking limit. The organizer can withdraw a future pending request
from **My hall requests** (`/rooms/hall-requests`). After approval, the
confirmed booking appears in My reservations and is cancelled from there.

Coordinators and administrators review the queue on **Hall requests**
(`/room-management/hall-requests`). Approval re-runs every availability and
policy check and creates a confirmed booking. Rejection needs a reason. A
competing request can no longer be approved once its slot is taken.

Request statuses: pending, approved, rejected, withdrawn and expired.

Assistant tools: `list_hall_requests` (status filter) for organizers and
staff. Through `execute_chronos_operation`: search halls with
`GET /api/rooms/hall-requests/availability`, submit with
`POST /api/rooms/hall-requests` (roomId, startsAt, endsAt, purpose,
attendance, a new requestKey UUID, optional eventId), withdraw with
`POST /api/rooms/hall-requests/{requestId}/withdraw` (revision), and decide
as staff with `POST /api/rooms/hall-requests/{requestId}/decision`
(revision, decision approve or reject, and a reason when rejecting).

## Student clubs and club heads

Administrators create student clubs and assign or remove one club head per
club on the **Clubs** page (`/clubs`), identified by student ID such as
58-1234. A student with an active enrollment who heads a club can request
lecture halls like an advisor. Without a club-head assignment, a student
cannot see the hall request pages.

Assistant tools: students use `get_my_club`. Administrators use
`execute_chronos_operation` with `GET /api/clubs`, `POST /api/clubs` (name,
description), `PUT /api/clubs/{clubId}/head` (studentId) and
`DELETE /api/clubs/{clubId}/head`.

## Advisor events

Active advisors can create events with a title and description in the
**Events** drawer from any **Room booking** tab. In **Request a hall**, advisors
can attach an eligible event and submit the request for staff approval. Each
event shows its hall booking status: not-requested, pending, confirmed,
rejected, withdrawn, cancelled, expired or completed. An event can have only
one active request or reservation at a time. After a booking completes, the
event can request another slot. Advisors see and edit only their own events.

Assistant tools: `list_my_events`. Through `execute_chronos_operation`:
`POST /api/events` (title, description), `GET /api/events/{eventId}`,
`PATCH /api/events/{eventId}`, and a hall request with the event's eventId.

## Staff reservation oversight and closures

Coordinators and administrators see every reservation, with organizer and
purpose, on **Room reservations** (`/room-management/reservations`). They
can cancel an individual future reservation with a required reason.

On **Room closures** (`/room-management/closures`), staff close a room for a
dated interval with a reason. A closure automatically cancels overlapping
future reservations and notifies each organizer with the closure reason, all
in one transaction. If a reservation in that interval has already started,
the whole closure is rejected. Removing a closure needs a reason and does not
reinstate cancelled bookings. Staff do not get personal booking through
these screens.

Assistant tools: `list_room_reservations` (status, roomId, dateFrom,
dateTo). Through `execute_chronos_operation`:
`POST /api/rooms/staff/reservations/{reservationId}/cancel` (reason),
`GET /api/rooms/staff/blocks`, `POST /api/rooms/staff/blocks` (roomId,
startsAt, endsAt, reason) and `POST /api/rooms/staff/blocks/{blockId}/remove`
(reason). Staff can inspect a room's free time with
`GET /api/rooms/{roomId}/calculated-availability` and its weekly teaching
gaps with `GET /api/rooms/{roomId}/weekly-availability`. Room catalogue
setup and booking permissions stay on the **Rooms** page
(`/room-management`).

## Smart schedule swap marketplace

Normal students (not advising students) with an open whole-schedule swap
request can be matched automatically with other students: a direct
two-student exchange or a three-student circle. Only whole schedules are
exchanged, never single lectures, tutorials or labs. Every participant must
confirm a proposed match before schedules change. A match lasts 24 hours,
capped by the term's swap deadline. Declined or expired matches leave the
request open, and the same unchanged match is not proposed again for 24
hours. Execution keeps group capacity unchanged. Coordinators have read-only
oversight.

Assistant tools: through `execute_chronos_operation`, students read
`GET /api/requests/marketplace/matches/mine` and
`GET /api/requests/marketplace/matches/{id}`, and coordinators read
`GET /api/requests/marketplace/oversight`. Confirming, declining and scanning
for matches happen on the **Swaps** page (`/requests`), not in chat.

## Automatic advising timetable builder

Advisors and coordinators working on an open advising draft can preview a
complete week from the selected courses and apply the recommended groups.
The builder keeps existing groups where possible and compares the student's
saved preferences in priority order. Clashes, prerequisites, mandatory
courses, credit limits and capacity stay blocking. The preview changes
nothing. Applying rechecks everything in one transaction. Students see the
draft only after staff release it.

The builder runs in the advising editor, opened from **Advising students** (`/advising`),
not in chat.

## Mandatory-course removal requests

Failed and unattended courses are mandatory unless a removal is approved.
An advisor can request removal of a mandatory course for an assigned
advising student, with a reason. The Coordinator views pending
requests, searches by student ID, course code or advisor name or
email, filters by advisor, status and submission date,
opens a request and approves or rejects it with a response note
. Approval removes the course from the mandatory list and from any
unprocessed draft schedule. Rejection keeps it mandatory. Coordinators use
the **Mandatory-course removal requests** page
(`/mandatory-course-removal-requests`).

Assistant tools: coordinators use `list_pending_mandatory_course_removals`.
Through `execute_chronos_operation`: advisors submit with
`POST /api/advising/students/{id}/mandatory-course-removal-requests`, and
coordinators use `GET /api/advising/mandatory-course-removal-requests`,
`GET /api/advising/mandatory-course-removal-requests/{requestId}` and
`PATCH /api/advising/mandatory-course-removal-requests/{requestId}/decision`.

## Extra-hours reversal requests

An approved extra-hours request cannot be withdrawn; it uses the
cancellation or refund flow. The requesting advisor can ask the
Coordinator to reverse an approved request that is paid or deferred to the
next installment. The Coordinator or Administrator then reverses it
or declines the advisor's request. A paid amount is refunded to the student's
wallet once. An unpaid deferred charge is removed from the next installment
without crediting the wallet. Both revoke the extra hours and unapplied
schedule additions and keep the reversal history.

Assistant tools: through `execute_chronos_operation`, advisors use
`POST /api/finance/extra-hours/{id}/request-reversal`. Coordinators and
administrators use
`POST /api/finance/extra-hours/financial-records/{requestId}/reversal` and
`POST /api/finance/extra-hours/financial-records/{requestId}/reversal-request/decline`.

## Academic insights and recommendations

Academic insights help authorized staff follow multi-term academic trends and
request AI-assisted summaries, and give students a once-per-term advisory
notification. Access follows least privilege and is enforced by Chronos on
every request:

- **Advisors** see only their assigned students (`assignedAdvisorId`). This is
  stricter than the general advising roster; an advisor cannot view trends,
  flagged lists, cached analyses or recommendations for unassigned students.
- **Coordinators** see all students, both normal and advising.
- **Administrators** see the whole university.
- **Normal students and advising students** cannot open the **Academic
  insights** page (`/insights`) or read any staff group analysis or staff
  per-student recommendations. Students can read only their own per-semester
  recommendation notifications.

Filters by major, semester, student type or academic term narrow the viewer's
scope and never widen it.

On the **Academic insights** page (`/insights`), staff view per-term trends
calculated from recorded academic results and workflow records:

- **Term GPA trends:** weighted by catalogue credit hours from recorded course
  and makeup attempts. On the German scale a lower GPA is better, and academic
  probation starts at GPA 3.70 or above.
- **Academic standing transitions:** how many students moved onto probation,
  stayed on probation or recovered to good academic standing each term.
- **Course outcomes:** pass, fail and makeup rates per course and term.
- **Credit-hour progress:** completed credit hours compared against expected
  hours for each student's semester.
- **Bachelor project eligibility gaps:** students missing semester 1–6 courses
  or incomplete English and RPW requirements.
- **Advising overview:** breakdown of advising reasons, time spent in each
  workflow status and current blocking steps.
- **Expandable summaries:** flagged groups (such as students on probation,
  with repeated course failures, behind on expected hours or blocked in
  advising) expand to readable student names and flag reasons within the
  viewer's scope, and open each student's details panel.

Staff can request on-demand AI analyses:

- **Group analysis** on the **Academic insights** page (`/insights`) analyzes
  aggregated metrics only (never student names, student IDs or emails), cites
  the metric behind each conclusion and labels possible causes as suggestions.
- **Per-student recommendations** on a student's details panel are grounded in
  Chronos academic rules first (eligible courses, prerequisites, offering
  seasons, credit-hour allowance, bachelor eligibility and workflow status)
  and also show the student's per-semester notification history.
- **Regenerating:** staff can regenerate a cached group analysis or
  per-student recommendation on demand. Regenerating replaces the cached entry
  for that scope. When requested in chat, regenerating always asks for
  confirmation first. Students cannot regenerate analyses.

**Per-semester student notifications:** active normal students and advising
students who have recorded results from at least one completed term receive
one advisory recommendation notification at the start of each Winter and
Spring term (`Africa/Cairo` time, before the term's advising deadline). Each
notification gives 1–3 concrete, rule-grounded next steps (such as eligible
courses, missing English or RPW requirements, or probation hour limits) in an
encouraging, factual tone. It never includes risk scores, failure predictions,
comparisons with other students or staff-only assessment notes. Students with
no recorded results are skipped.

**Out of date (stale) cached insights:** every cached group analysis,
per-student recommendation and per-semester recommendation records its UTC
generation time, AI model and latest source record date. If underlying grades,
makeups, academic standing, current semester, advisor assignment or workflow
status change after generation, the cached insight is marked **Out of date**
until staff regenerate it.

**Advisory only:** all AI insights and recommendations are labelled as
AI-generated with their model and generation time. They are advisory only and
never change academic records, standings, schedules or workflows.

Assistant tools: staff (advisors, coordinators and administrators) use
`get_insights_summary` (scoped trends and cached group analysis),
`get_student_recommendations` (scoped student rule context, cached
recommendation and semester history) and `regenerate_insights_analysis`
(requires confirmation). Staff can also expand a flagged summary through
`execute_chronos_operation` using `GET /api/insights/summaries/{summaryId}`.
Students (normal and advising) use `get_my_term_recommendation` to read only
their own per-semester recommendations.

## Connecting an external AI agent

Signed-in users can connect their own MCP-capable AI agent to Chronos on the
**Connect an AI agent** page (`/ai-agents`). The agent uses the user's own
session and sees the same role-limited, read-only tools. It does not need a
Gemini key on the Chronos server.
