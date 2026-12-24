# Google Calendar

Normal Students and Advising Students can connect Google Calendar from **Registered schedule** (`/schedule`), then choose **Sync schedule**. Sync reads their own current schedule through the existing processed-export service, including release and blocking-validation checks. Drafts and review-ready schedules cannot be synchronized. The Sync button is disabled until the weekly schedule API reports a processed schedule without blocking issues. Disabled idle calendar actions use an unavailable cursor; the wait cursor is reserved for a pending operation. A connected student sees an explanation that ready for student review is not final. The backend independently rechecks this condition and returns a Google Calendar sync message, even if a stale browser enables the button. Schedule processing is unchanged.

## Google Cloud setup

1. Create/select a Google Cloud project and enable **Google Calendar API**.
2. Configure the Google Auth Platform consent screen (branding, support contact, audience, data access). For an External application in Testing, add each manual tester as a test user. Google may require verification before wider publication. Testing-mode refresh-token lifetime is subject to Google's policy; reconnect when Google expires/revokes access.
3. Create an OAuth client of type **Web application**. Register the exact backend redirect URI: `http://localhost:4000/api/calendar/google/callback` locally, or `https://<api-host>/api/calendar/google/callback` for deployment. Configure each environment separately. A frontend URI is not the callback. Use HTTPS for deployed API and web origins.
4. Set the following in the API environment (see [example](../apps/api/.env.example)); restart the API. Keep these values out of source control and browser environment variables.

| Variable                      | Value                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`            | Web OAuth client ID                                                              |
| `GOOGLE_CLIENT_SECRET`        | Web OAuth client secret                                                          |
| `GOOGLE_REDIRECT_URI`         | Exact authorized callback URI                                                    |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Independent random 32-byte key, encoded as 64 hex characters                     |
| `WEB_ORIGIN`                  | Exact frontend origin; callback return destination and mutation-origin allowlist |
| `BETTER_AUTH_URL`             | Actual API origin, also used by existing Chronos authentication                  |

Generate the encryption key locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Store it in the deployment secret manager and back it up separately from MongoDB. Changing it makes existing encrypted tokens unreadable; restore the original key or arrange explicit token removal/reconnection. Missing configuration disables connection controls. Do not use `BETTER_AUTH_SECRET` as this key.

The requested scopes are `openid` and `email` (Google requires `email` or `profile` alongside `openid`; Chronos uses the verified stable `sub` identity and does not persist the email claim) and `https://www.googleapis.com/auth/calendar.app.created` (create secondary calendars and manage events in app-created calendars). Chronos never requests a Google password, stores access/ID tokens, or exposes refresh tokens to the frontend. The official `googleapis` OAuth client exchanges codes on the server and refreshes short-lived access tokens as needed. Refresh tokens and temporary PKCE verifiers use AES-256-GCM with owner-bound authenticated encryption. OAuth state is random, hashed at rest, bound to the initiating account and authenticated Chronos session ID, valid for ten minutes and consumed atomically before exchange. A new attempt replaces the previous attempt. OAuth requires the original authenticated browser session; sign in again and restart Connect if that session expires.

## Synchronization and recovery

- First sync creates a dedicated **Chronos** calendar in `Africa/Cairo` and persists its ID. Subsequent syncs reuse it; reconnecting the same verified Google identity preserves that calendar. Connecting a different Google identity uses a new calendar.
- Each actual scheduled session becomes a weekly recurring event with course code/name, component, group, local start/end, room and instructor when available. First occurrences are on/after the stored teaching-start instant; recurrence stops at the teaching-end instant. No dates or schedule rows are supplied by the browser. Cairo wall times stay stable across DST.
- IDs derive from student, term and slot identity. Existing series are updated, new series inserted, and obsolete Chronos-managed series removed after successful upserts and a schedule-revision recheck. A paginated query selects only events tagged `managedBy=chronos`; unrelated user events are preserved. Sync updates the whole series, including past occurrences; manual edits to managed series may be overwritten. Sync is explicit, not automatic.
- Each student has an atomic database lease shared by connect, callback, sync and disconnect. Contending calls receive 409. A crashed operation's lease expires after ten minutes; it is renewed between provider operations. Provider calendar requests have bounded timeouts.
- On partial failures, some provider changes may already exist. Retry **Sync schedule**: stable event IDs and conflict recovery prevent duplicate series, and already removed events are tolerated. The last-success timestamp changes only after all steps finish. Revoked/expired authorization clears the stored token and asks the student to reconnect. A missing/inaccessible calendar clears its saved ID; the next sync creates a replacement.
- **Disconnect** revokes access at Google and removes the encrypted token and pending authorization state. Existing Google calendars/events remain; the UI says so. Temporary revocation errors retain the token for retry. Google API failures are sanitized and are not logged with OAuth payloads.
- Google calendar creation has no client-supplied idempotency key. If Google creates a calendar but its response or the subsequent database save is lost, a later retry can leave an empty orphan calendar. Remove that empty calendar manually in Google. This boundary does not duplicate event IDs in the persisted destination calendar. No cross-system transaction is claimed. A schedule can also change after the revision recheck; sync again after changes.

## API references

All endpoints require an active Chronos student session. Staff receive 403; unauthenticated/inactive users receive 401. POST requests require a trusted `Origin`. Errors return `{ message }`; callbacks redirect with a fixed success/error marker plus an allowlisted failure reason and no tokens. Contracts are generated from [Zod and route declarations](../apps/api/src/domains/calendar/contract.ts) into [OpenAPI](../apps/api/openapi.json).

| Method | Route                             | Behavior                                                                                                                                                                 |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/calendar/google/status`     | Configuration, connection and last successful sync timestamp; no secrets                                                                                                 |
| POST   | `/api/calendar/google/connect`    | Server-generated authorization URL with offline access, consent, PKCE and state                                                                                          |
| GET    | `/api/calendar/google/callback`   | Validates/consumes state and code, stores encrypted refresh token; 303 to `/schedule?google=connected` or `google=error&reason=<allowlisted-reason>`; see recovery below |
| POST   | `/api/calendar/google/sync`       | Own validated processed schedule only; created/updated/removed counts and UTC success timestamp; 409 for unavailable schedule or contention, 502 for provider failure    |
| POST   | `/api/calendar/google/disconnect` | Revoke and remove credentials; retryable 502 when revocation fails                                                                                                       |

## First-connection error recovery

OAuth state is bound to the verified Chronos session, not the entire browser Cookie header. Cookie ordering, unrelated cookie updates and other applications on localhost therefore do not invalidate authorization. A different Chronos sign-in session, expired state or replay still fails. Attempts started before this correction must be restarted with Connect.

The callback redirects to `/schedule?google=error&reason=<code>` using only a fixed allowlist registered in the generated API schema. Google payloads, tokens, authorization codes and raw errors are never forwarded or logged. The panel removes these callback markers after displaying the result, preserving other query parameters and the hash. Unknown/old error markers use the generic recovery message.

| Failure reason                                  | Recovery                                                                                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-state`, `code-expired`                 | Start Connect again in the signed-in tab; do not reload an old callback.                                                                                                                  |
| `cancelled`                                     | Connect again when ready.                                                                                                                                                                 |
| `missing-permission`                            | On Google's first consent screen, explicitly select the permission to create/manage Chronos calendars, then continue. Basic Google identity consent alone does not grant Calendar access. |
| `offline-access`                                | Approve offline consent again. If repeated, remove the existing Chronos grant in Google Account settings and reconnect.                                                                   |
| `configuration`                                 | Administrator checks client ID/secret and exact registered redirect URI.                                                                                                                  |
| `identity-verification`, `provider-unavailable` | Retry; administrator checks server connectivity and time settings if it repeats.                                                                                                          |
| `in-progress`                                   | Wait for the other calendar operation, then connect again.                                                                                                                                |
