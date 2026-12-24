# Academic insights and AI recommendations

Academic insights give Advisors, Coordinators, and Administrators scoped per-term trends,
expandable flagged student groups, automatic group AI summaries, and on-demand student recommendations.
Normal and Advising Students receive one rule-grounded AI recommendation notification per
semester when an academic term starts.

All AI output is **advisory only**: it is labelled as AI-generated with its model and UTC
generation time, cites the underlying metric or record fact, and never modifies academic records,
standings, schedules, or workflows. Academic rules (credit-hour allowances, probation,
prerequisites, offering seasons, and bachelor project eligibility) apply to every recommendation.

## Access and scope rules

Scope is derived strictly from the authenticated session on every HTTP request, assistant tool
call, MCP call, and cache read. Client-supplied filters (`major`, `semester`, `studentType`,
`academicTermId`) narrow a viewer's scope and can never widen it.

| Role                      | Insights page & student recommendations      | Per-semester notification |
| ------------------------- | -------------------------------------------- | ------------------------- |
| Advisor                   | Assigned students only (`assignedAdvisorId`) | —                         |
| Coordinator               | All students (normal and advising)           | —                         |
| Administrator             | Whole university                             | —                         |
| Normal / Advising Student | No access (`403`)                            | Own recommendations only  |

Insights intentionally apply **least privilege** for Advisors: unlike the advising roster (where
Advisors can view all advising students), insights trends, expandable summaries, cached analyses,
and per-student recommendations are restricted to students currently assigned to that Advisor. An
Advisor requesting an unassigned student or another Advisor's student receives `403`.

## HTTP contract

Backend Zod schemas in `apps/api/src/domains/insights/contract.ts` are the source of truth for
`apps/api/openapi.json` and `apps/web/src/shared/api/schema.d.ts` (regenerated via
`pnpm api:generate`).

| Method & path                                                        | Allowed roles                          | Purpose                                                                     |
| -------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------- |
| `GET /api/insights/trends`                                           | Advisor, Coordinator, Administrator    | Scoped per-term trends, filter options, and flagged summary counts          |
| `GET /api/insights/summaries/{summaryId}`                            | Advisor, Coordinator, Administrator    | Expand a flagged summary into the scoped list of matching students          |
| `GET /api/insights/group-analysis`                                   | Advisor, Coordinator, Administrator    | Read cached group AI analysis and freshness metadata for the active filters |
| `POST /api/insights/group-analysis/regenerate`                       | Advisor, Coordinator, Administrator    | Run on-demand group AI analysis from scoped aggregates and refresh cache    |
| `GET /api/insights/students/{studentId}/recommendations`             | Advisor (assigned), Coordinator, Admin | Read rule context, cached student AI recommendation, and semester history   |
| `POST /api/insights/students/{studentId}/recommendations/regenerate` | Advisor (assigned), Coordinator, Admin | Run on-demand rules-first AI recommendation for one scoped student          |
| `GET /api/insights/me/term-recommendations`                          | Normal Student, Advising Student       | Read the signed-in student's latest and historical per-semester guidance    |

Write endpoints (`POST .../regenerate`) enforce the same trusted `Origin` check as other Chronos
mutations. There is no client-accessible endpoint to trigger the per-semester notification batch.

## GPA scale (German 0.7–5.0) and trend metrics

Chronos uses the GPA scale (German 0.7–5.0) where **lower is better** (`A+ = 0.7`, `A = 1.0`, `A- = 1.3`,
`B+ = 1.7`, `B = 2.0`, `B- = 2.3`, `C+ = 2.7`, `C = 3.0`, `C- = 3.3`, `D+ = 3.7`, `D = 4.0`,
`F = 5.0`), and **probation is GPA 3.70 or above**. Charts, axes, and copy reflect this direction
so higher values visually indicate worsening standing.

Trends are computed directly from stored records (never from stored GPA snapshots):

- **Term GPA:** calculated per term from `CourseAttemptResult` records, including `first` and
  `second` makeup outcomes, weighted by catalogue `creditHours`.
- **Academic standing transitions:** counts of students on probation vs good standing per term,
  plus transitions moving onto probation, moving off probation (recovered), and staying on
  probation.
- **Course rates:** per-course and per-term attempt counts, pass rate, fail rate, makeup rate,
  and makeup pass counts.
- **Credit-hour progress:** completed credit hours compared against expected credit hours for the
  student's current semester (`on-track`, `slightly-behind`, `significantly-behind`, `no-data`).
- **Bachelor project eligibility:** gaps across semester 1–6 required courses, failed-course
  limits, and English/RPW completion (`AS 102`, `RPW 401`).
- **Advising overview:** breakdown of `advisingReasons`, average hours spent in each
  `ScheduleWorkflow` status, and current `blockingStep` counts.

Every trends view states the active scope label, terms covered, and student counts. Missing data
is labelled as empty (`null` / no data), never coerced to zero.

### Expandable flagged summaries

Flagged groups (`probation-current`, `moved-onto-probation`, `repeated-course-failures`,
`multiple-failed-courses`, `behind-expected-hours`, `missing-bachelor-sem1-6`,
`missing-bachelor-english-rpw`, `advising-blocked`, `unassigned-advising`) render as concise
counts and expand via `GET /api/insights/summaries/{summaryId}` to show only in-scope students
with readable names and the concrete reason each student was flagged. Selecting any student opens
their `StudentDetailsDrawer`.

## Rules-first AI analysis and zero-PII boundary

### Zero-PII boundary

- **Group analysis (`POST /api/insights/group-analysis/regenerate`):** receives only aggregated
  metrics for the requester's current scope and filters. No student names, student IDs,
  emails, or records outside the requester's scope are sent to the model.
- **Per-student recommendations & per-semester notifications:** receive only an
  `AnonymizedStudentAcademicRecord` for that single student (academic standing, major, semester,
  anonymized term course results, remaining courses, and backend-computed rule constraints).
  Student names, student IDs, emails, and advisor identities are stripped before any model
  call.

### Rules-first grounding

Before invoking the model for a student, the backend deterministically computes
`StudentRulesContext`:

- Target academic term and season;
- Credit-hour allowance (`standardHours`, `allowedHours`, and 0% or 25% probation reduction);
- Eligible next-term courses (filtering out completed courses, enforcing prerequisites, and
  matching the target term's offering season);
- Bachelor project eligibility (`eligible`, `missingCourses`, `failedCourses`, `englishComplete`);
- Current schedule workflow status and blocking step.

The AI may only explain, prioritize, and rank those rule-validated options. Any proposed course
outside the backend-validated eligible set is rejected or filtered out. Every group conclusion
and student next step cites its source metric or record fact, and possible causes are explicitly
flagged as suggestions (`isHypothesis: true`), not facts.

## Cache keys and staleness invalidation

Cached analyses are stored in MongoDB (`apps/api/src/domains/insights/model.ts`):

- `InsightAnalysisCache`: stores `group` and `student` analyses keyed uniquely by
  `(kind, scopeKey)` with `ownerRole`, `ownerUserId`, `studentUserId`, `filters`, `model`,
  `generatedAt` (UTC), `latestRecordAt` (UTC), `sourceFingerprint` (SHA-256), and `payload`.
- `TermStudentRecommendation`: stores one generated per-semester student recommendation per
  `(studentUserId, academicTermId)` with `model`, `generatedAt`, `latestRecordAt`,
  `sourceFingerprint`, `notificationEventId`, `notifiedAt`, `steps`, and `recordsUsed`.

### Scope isolation in cache keys

- Group scope keys:
  - Advisor: `advisor:<advisorUserId>|major=<m>|semester=<s>|studentType=<t>|term=<id>`
  - Coordinator / Administrator: `<role>|major=<m>|semester=<s>|studentType=<t>|term=<id>`
- Per-student scope keys:
  - Advisor: `advisor:<advisorUserId>|student=<studentUserId>`
  - Coordinator / Administrator: `<role>|student=<studentUserId>`

Because Advisor keys include the Advisor's own `userId`, one Advisor can never read another
Advisor's cached analysis.

### Staleness detection

`computeRecordsStalenessSnapshot` hashes and inspects timestamps across:

- `StudentProfile` (semester, standing, GPA, `assignedAdvisorId`, `advisorHistory`,
  `advisingReasons`, `completedCourses`);
- `CourseAttemptResult` (results and `makeups`);
- `AcademicStandingHistory`;
- `AcademicCourseRecord` and `MandatoryCourseRemovalRequest`;
- `ScheduleWorkflow` (including action history) and `StudentSchedule`.

`evaluateCacheStaleness` marks a cached result `isStale: true` whenever `latestRecordAt` exceeds
`generatedAt` or the cached `latestRecordAt`, or when `sourceFingerprint` changes (such as a
student entering or leaving scope). Academic insights uses a fresh cached group summary when
available. It automatically requests a summary for the current selection when the cache is missing
or stale, the selection includes students, and the caller can generate it. If generation fails,
the page displays a Retry action and marks any previous summary as out of date. Conclusions,
recommended actions, model name and UTC generation time are available in the expanded summary.

## Per-semester student recommendation notifications

### Worker schedule, timezone, and catch-up window

Following `startAdvisingDeadlineReminderWorker` in
`apps/api/src/domains/notifications/deadline-reminders.ts`, a periodic backend worker started from
`apps/api/src/server.ts` checks for eligible academic terms:

- **Start trigger:** fires once `startsAt <= now`, with academic term dates interpreted in
  `Africa/Cairo` and stored as UTC instants.
- **Eligible seasons:** `winter` and `spring` by default (see [Open decisions](#open-decisions)).
- **Catch-up cut-off:** if the server was offline when a term began, a subsequent run catches up
  any unsent students **only while `now < advisingDeadline`**. Once `advisingDeadline` passes,
  that term is skipped so students never receive late course advice.
- **Recipient eligibility:** active Normal and Advising Students with at least one recorded
  `CourseAttemptResult` from a completed term. Students with no results are skipped rather than
  receiving generic filler.

### Content, delivery, and resilience

- **Student-facing tone:** 1–3 concrete, rule-grounded next steps written in an encouraging,
  factual tone for the term that just started (eligible courses, probation credit-hour limit,
  missing English/RPW requirements). Never includes risk scores, failure predictions, peer
  comparisons, or staff-only assessment text.
- **Notification publishing:** delivered via `notifications.publish` (`docs/notifications.md`):
  - `type`: `insights.term-recommendation`
  - `eventId`: `insights:term:<studentUserId>:<academicTermId>` (idempotent unique index per
    student and term)
  - `actionUrl`: local path to the most relevant existing page for the top recommendation
  - Respects notification title (`<= 160` chars) and body (`<= 2000` chars) limits.
- **Transactional storage & retry safety:** `TermStudentRecommendation` persistence and
  notification publishing coordinate idempotently. If AI generation fails for one student, the
  error is logged, no notification is sent for that student, the rest of the batch continues, and
  subsequent worker runs retry the student until `advisingDeadline`.
- **Cost controls:** runs in bounded batches with capped concurrency using the fast model
  configuration.

### Manual trigger for demos and tests

Run one cycle for a specific academic term from the CLI (no HTTP endpoint is exposed to clients):

```powershell
pnpm insights:term-recommendations --term <academicTermId>
```

## AI assistant, MCP, and RAG integration

- **Assistant & MCP tools** (registered in `apps/api/src/domains/ai/tools/registry.ts` and
  exposed over `/api/ai/mcp` via `mcp-tools.ts` with identical role and scope enforcement):
  - `get_insights_summary` (Advisor, Coordinator, Administrator): read cached group insights and
    scoped trend summary.
  - `get_student_recommendations` (Advisor for assigned students, Coordinator, Administrator):
    read cached per-student recommendation and semester history.
  - `get_my_term_recommendation` (Normal Student, Advising Student): read the caller's own latest
    per-semester recommendation.
  - Regeneration tool (staff only): creates a pending confirmation action via `pending-actions.ts`;
    the assistant never regenerates silently and students cannot regenerate.
- **Freshness disclosure:** every tool response includes `generatedAt` and `isStale`, and the
  assistant system prompt (`apps/api/src/domains/ai/system-prompt.ts`) requires disclosing both
  and offering confirmed regeneration rather than presenting stale insights as current.
- **Operation catalog & page links:** insights endpoints are mapped with matching role restrictions
  in `operation-catalog.ts`, and `/insights` is registered in `page-links.ts` for staff roles only.
- **RAG knowledge:** user-facing guidance lives in `docs/assistant-feature-guide.md` with
  retrieval synonyms in `apps/api/src/domains/ai/rag/retriever.ts`. Role-filtered retrieval tells
  students only that staff insights exist for staff, never directs students to `/insights`, and
  never indexes student records or demo data.

## Local cohort and verification

`apps/api/src/domains/insights/demo-insights.ts` extends `pnpm demo:init` and `pnpm demo:delete`
using `demoSeedTag` (`chronos-auth-demo-v1`) so all insights demo records are idempotent on rerun
and cleanly removable without affecting unrelated accounts or records. All demo names are fictional
and follow prerequisites, offering seasons, credit-hour allowances, and `XX-XXXX` student
IDs.

### Seeded historical and active terms

- **Historical terms (4 regular terms):** `Winter 2023` (`2023/2024`), `Spring 2024` (`2023/2024`),
  `Winter 2025` (`2025/2026`), and `Spring 2026` (`2025/2026`) — keeping `Winter 2024 → Winter 2025`
  strictly consecutive for the probation demo — with `CourseAttemptResult` records
  including both `first` and `second` makeup attempts, `StudentTermAttendance`, and
  `AcademicStandingHistory`.
- **Current term ready for per-semester demo:** `Winter 2026` (`c31000000000000000000001`),
  already started (`startsAt: 2026-09-19`) with `advisingDeadline: 2027-01-31` still open.

### Scope and notification checks

1. **Seed demo data:** run `pnpm demo:init`.
2. **Scope isolation:** sign in as Dr. Sherif Mansour (`insights-advisor-a@chronos.example`)
   and open `/insights`. Verify only his 4 assigned students appear in counts, course trends, and
   expanded summaries; Habiba El-Shazly (`64-9006`) and Mostafa Hegazy (`64-9004`) are not visible.
   Repeat as Dr. Laila Abdelrahman (`insights-advisor-b@chronos.example`) to confirm disjoint
   results and isolated group analysis cache.
3. **Coordinator / Administrator scope:** sign in as `coordinator@chronos.example` or
   `administrator@chronos.example` to see all students (including unassigned advising students
   and normal students), filter by major/semester/term, and run group and per-student AI analysis.
4. **Per-semester notifications:** run
   `pnpm insights:term-recommendations --term c31000000000000000000001`. Sign in as Seif El-Din
   Nassar (`insights-normal-ontrack@student.chronos.example`) to verify he received his
   `insights.term-recommendation` notice, and verify Malak Abdelaziz (`insights-no-results`) was
   skipped.
5. **Cleanup:** run `pnpm demo:delete`. All insights demo users, profiles, historical results,
   standing histories, workflows, `InsightAnalysisCache` entries, `TermStudentRecommendation` rows,
   `insights.term-recommendation` notifications for demo users, and demo-only historical terms
   (`Winter 2023`, `Spring 2024`) are removed while non-demo records remain intact.
