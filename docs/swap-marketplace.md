# Smart Schedule Swap Marketplace

Extends whole-schedule swaps with automatic mutual matching, three-student circular
exchanges, participant confirmations and atomic execution.

## Scope

- Normal Students only (Advising Students are excluded).
- Whole-schedule exchanges only (no individual lecture/tutorial/lab trades).
- Direct two-student cycles and three-student circular cycles.
- Explicit confirmation from every participant before schedules change.
- Read-only Coordinator oversight.
- Coexists with manual completion.

Do not expand to four-person cycles, individual lecture/tutorial/lab trades,
Advising Students or mandatory staff approval. No LLM is required.

## Matching algorithm and fairness

Eligible Open `SwapRequest` rows are graph nodes. A directed edge `A → B`
exists when A desires B’s current eligible group.

Candidates are partitioned by `academicTermId|major|semester|sortedCourseCodes`.
Destination-group indexing avoids comparing unrelated groups.

Open requests are ordered by `createdAt` then request id for fairness. Matching
uses destination-group indexing across the **entire** eligible partition (term +
major + semester + exact course set). Request-list position cannot permanently
exclude a compatible direct or three-student cycle.

Complexity per partition of `n` requests (sparse university groups): edge build
is proportional to desires × group size; direct cycles follow desire edges;
circular search walks successor pairs. Dense complete-desire graphs are
expensive (up to cubic in `n`) but uncommon when group counts stay small.
Matching is greedy and **not** globally optimal.

Proposal policy (greedy, not globally optimal):

1. Enumerate and deterministically order every valid candidate cycle in the
   partition.
2. Prefer valid direct cycles over three-student cycles.
3. Within the same type, prefer the cycle whose oldest Open request is earliest
   (`createdAt` FIFO).
4. Tie-break by lexicographically smallest canonical candidate key (sorted
   request IDs).
5. Check suppression, then attempt transactional reservation.
6. Mark participants unavailable only after a successful reservation. Suppressed,
   invalid or raced candidates do not discard overlapping alternatives.

Self-matches, open chains and duplicate cycle rotations are rejected.

Automatic rematching is enqueued (coalesced per term, retried on failure) after
preference submission, decline, expiry, withdrawal, manual swap completion,
marketplace execution, match invalidation and reservation release. A manual
student refresh remains available but is not required to discover alternatives.
Student scans are limited to the caller’s active academic term and rate-limited.

## Match lifecycle

Statuses: `AwaitingConfirmation` → `Executed` | `Declined` | `Expired` |
`Invalidated`.

- Default lifetime: 24 hours, capped by the term’s whole-schedule swap deadline.
- Reservations (`SwapMatchReservation`, unique `requestId`) prevent one Open
  preference from joining multiple active matches.
- Decline/expiry suppress the exact `candidateKey + preferenceFingerprint` for
  24 hours so the same unchanged cycle is not immediately re-proposed.
  Obsolete suppression rows are cleaned after `suppressedUntil`.
- Withdrawal, manual swap completion, deadline passage, stale revisions,
  inactive accounts/enrollments and ineligible schedules invalidate active
  matches.
- After decline/expiry, the underlying request stays Open when still eligible.
- Final confirmation and schedule exchange commit in one transaction. A recovery
  pass retries fully confirmed matches that never reached `Executed`.

## Capacity integrity

A valid circular (or direct) whole-schedule exchange is a closed permutation of
complete published templates. Every participant leaves one template and enters
another, so slot `assignedStudentCount` is unchanged. Execution copies template
assignments under the offering-term lock and does **not** perform sequential seat
increments that could transiently exceed capacity on full groups. Live offering
revisions, slot references, completeness, timetable conflicts and capacity
bounds are revalidated immediately before execution.

### `StudentProfile.studyGroup`

Authoritative group membership is `StudentSchedule.groupNumber` (with
`standardTemplateId` / `assignments`). `StudentProfile.studyGroup` is display
metadata used by staff roster and student-details views; both manual
completion and marketplace execution synchronize it to the new group inside the
same transaction.

## API

| Method | Path                                             | Role                         |
| ------ | ------------------------------------------------ | ---------------------------- |
| GET    | `/api/requests/marketplace/matches/mine`         | Normal Student               |
| GET    | `/api/requests/marketplace/matches/{id}`         | Participating Normal Student |
| POST   | `/api/requests/marketplace/matches/{id}/confirm` | Participating Normal Student |
| POST   | `/api/requests/marketplace/matches/{id}/decline` | Participating Normal Student |
| POST   | `/api/requests/marketplace/scan`                 | Normal Student (own term)    |
| GET    | `/api/requests/marketplace/oversight`            | Coordinator (read-only)      |

Confirm and decline bodies must be empty (`{}` or omitted). Oversight supports
strict query validation and server-side pagination (`page`, `pageSize`) with
term/status/type/date filters. Foreign match access returns 404 without
disclosing participants.

## UI

- Students: `/requests` → **Smart Schedule Swap Marketplace** (destination
  timetable preview, confirmation progress polling across sessions).
- Coordinators: read-only oversight on `/requests` with real term labels,
  independent term filter options and pagination. No force-execute.

## Notifications and activity

Participants receive in-app notifications for proposed, declined, expired,
invalidated and executed matches. Event IDs are stable per recipient.
Successful exchanges append `swap-completed` workflow actions with
`actorUserId: system:marketplace` and a reason that names the marketplace
match, exchange type and previous → new group. Related `SwapRequest` rows
complete with `completionSource: "marketplace"`.

## Demonstration setup (verified)

Use an isolated non-production database. Never point these commands at a shared
production Chronos database.

### 1. Start infrastructure

```powershell
# From the repository root
docker compose up -d mongo mailpit
```

Verify the replica set is writable:

```powershell
docker compose exec mongo mongosh --quiet --eval "db.hello().isWritablePrimary"
# Expect: true
```

### 2. Isolated database and environment

```powershell
# Disposable demo database — not the default "chronos" DB if you want isolation
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/chronos_marketplace_demo?replicaSet=rs0&directConnection=true"
$env:SEED_USER_PASSWORD = Read-Host "Choose a local demo password (8-128 characters)"
$env:CHRONOS_DEMO_MARKETPLACE_FIXTURES = "true"
$env:CHRONOS_DEMO_SWAP_FIXTURES = "true"
```

Required API variables otherwise follow `apps/api/.env.example` (Better Auth secret,
app URLs, optional SMTP for Mailpit).

### 3. Provision demo accounts and marketplace fixtures

```powershell
corepack pnpm demo:init
```

`demo:init` creates tagged demo users (including Layla / Youssef / Nour), assigns
processed schedules on groups 1–3, submits circular Open preferences, fills
groups 1–3 to capacity (`assignedStudentCount === maximumCapacity` for those
slots) and runs an automatic marketplace scan.

### 4. Start API and web

```powershell
# Terminal A
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/chronos_marketplace_demo?replicaSet=rs0&directConnection=true"
corepack pnpm --filter @chronos/api dev

# Terminal B
corepack pnpm --filter @chronos/web dev
```

Open `http://localhost:5173`.

### 5. Demo accounts (fictional)

See the the demo accounts in the README for the exact logins and group moves. Use Dr. Karim Mostafa for coordinator oversight.

Password: the `SEED_USER_PASSWORD` value chosen above.

#### Local multi-session sign-in

Authentication rate limiting stays enabled (`20` requests / `60` seconds per client IP).
On a direct local API (no reverse proxy) Chronos sets the rate-limit IP from the TCP peer
address. Every browser context on the same machine therefore shares one bucket — that is
expected, not a reason to raise limits or trust `X-Forwarded-For`.

For multi-account demos and Playwright suites:

1. Sign in accounts **sequentially**, not in a tight parallel burst.
2. If a sign-in returns HTTP 429, wait about **11–60 seconds** and retry that account only.
3. Reuse an already authenticated browser context instead of logging in again when possible.

### 6. Three-student circular walkthrough (full groups)

| Student         | Starting group | Desires |
| --------------- | -------------- | ------- |
| Layla Farouk    | 1              | 2       |
| Youssef Mansour | 2              | 3       |
| Nour El-Din     | 3              | 1       |

1. Sign in as Layla → `/requests`. Confirm the proposed circular match. Note the
   destination weekly timetable preview (course, type, group, day, times, room,
   days off). Schedule group must still be 1.
2. Sign in as Youssef in a separate browser/profile. Confirm. Layla’s open
   marketplace card should refresh confirmation progress without a manual reload.
3. Sign in as Nour. Confirm. All three schedules exchange atomically to the
   desired groups; each revision increments once; slot capacities remain full and
   unchanged; requests complete with marketplace attribution.
4. Sign in as the Coordinator → `/requests` marketplace oversight. Filter by term
   / status / type; paginate if needed.

### 7. Direct exchange walkthrough (optional)

When swap fixtures are enabled, Omar (1→2) and Mina (2→1) receive a mutual
match. Confirm both; schedules swap; capacities stay consistent.

### 8. Expected results

- No schedule change until every participant confirms.
- Anonymous participant labels only (no peer identities).
- Notifications for propose / confirm progress / execute.
- Workflow activity reason identifies the marketplace match id.
- Profile `studyGroup` matches the new schedule group after execution.
- Decline, withdraw or expiry releases reservations and allows alternative matches
  without requiring a manual scan (refresh may still be used).

### 9. Safe cleanup

```powershell
# Stop API/web first
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/chronos_marketplace_demo?replicaSet=rs0&directConnection=true"
$env:CHRONOS_DEMO_MARKETPLACE_FIXTURES = "true"
$env:CHRONOS_DEMO_SWAP_FIXTURES = "true"
corepack pnpm demo:delete

# Optional: drop the disposable database entirely
docker compose exec mongo mongosh --quiet --eval 'db.getSiblingDB("chronos_marketplace_demo").dropDatabase()'
Remove-Item Env:MONGODB_URI, Env:SEED_USER_PASSWORD, Env:CHRONOS_DEMO_MARKETPLACE_FIXTURES, Env:CHRONOS_DEMO_SWAP_FIXTURES -ErrorAction SilentlyContinue
```

## Testing notes

### Local `pnpm` on Windows

This workspace is managed with Corepack. On some Windows shells the bare `pnpm`
shim is not on `PATH` (especially nested `pnpm` invocations from scripts), so
prefer the Corepack entrypoint:

```powershell
corepack enable
corepack pnpm --version
corepack pnpm check
corepack pnpm --filter @chronos/api exec vitest run src/domains/requests/match-marketplace.integration.test.ts --maxWorkers=1 --hookTimeout=60000
```

Do not change shared root scripts just to work around a local PATH gap; use
`corepack pnpm …` (or add the Corepack pnpm shim to your user PATH) instead.

### Integration tests

Real marketplace integration tests require a replica-set `MONGODB_TEST_URI` and an
isolated disposable database name (see
`match-marketplace.integration.test.ts`). Never point destructive tests at the
normal Chronos database.

```powershell
$env:MONGODB_TEST_URI = "mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true"
corepack pnpm --filter @chronos/api exec vitest run src/domains/requests/match-marketplace.integration.test.ts --maxWorkers=1 --hookTimeout=60000
```
