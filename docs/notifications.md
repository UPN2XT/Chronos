# Notifications

All five roles can view their own inbox at `/notifications` and a preview on
the home page. The header shows an unread count. Notifications can be marked read
individually, filtered to unread, and paginated. Read state persists in MongoDB;
the UI refreshes the inbox and count after marking a notification read and polls
while the tab is active.

## HTTP contract

- `GET /api/notifications?filter=all|unread&limit=20&cursor=...`: newest first,
  up to 50 records, an opaque next cursor and the recipient's total unread count.
- `GET /api/notifications/unread-count`: current recipient's unread count.
- `PATCH /api/notifications/{notificationId}/read`: marks an own notification
  read. Repeated/concurrent calls keep its first read timestamp. Writes require
  an Origin matching `WEB_ORIGIN` or the auth URL's origin.

Every query and read update derives the recipient from the active session. A
foreign notification ID returns the same 404 as a nonexistent ID. There is no
client-accessible notification creation endpoint. The OpenAPI document and client
types are generated from the domain's Zod contracts.

## Producer API

Other backend domains call the exported `notifications` service, rather than
importing the notification model or repository:

```ts
import { notifications } from "../notifications/service.js";

// Inside the producer's transaction, after the authorized domain action succeeds:
await notifications.publish(
  {
    eventId: `schedule:${scheduleId}:review:${revision}`,
    recipientUserId: studentUserId,
    type: "schedule.ready-for-review",
    title: "Your schedule is ready for review",
    body: "Your advisor has completed your schedule. You can now review it.",
    occurredAt: new Date().toISOString(),
    actionUrl: "/profile",
    source: { area: "schedules", entityId: scheduleId },
  },
  { session },
);
```

`eventId` identifies one occurrence or version of a domain event, and must remain
stable when retrying that event. MongoDB's unique `(recipientUserId, eventId)`
index makes in-app publishing idempotent. The same event can be delivered to
different recipients. A retry does not overwrite content, delivery order or
read state. Action links must be local application paths; text renders as text.
All timestamps are UTC instants, displayed in `Africa/Cairo`.

The producer owns recipient selection and permissions. Future features must
select only users relevant to the event and their student type, request,
assignment or coordinator responsibilities. The core does not broadcast to a
role or infer recipients from an entity ID. Namespaced event types and source
references accommodate swaps, schedule review/processing/reopening, requests,
financial decisions, graduation decisions and reminders without new inbox models.

`createNotificationPublisher(adapters)` provides the channel-adapter boundary.
`createInAppAdapter()` is the implemented adapter. Additional adapters implement
`channel` and `enqueue(event, { session })`; they must enqueue durable delivery
work and respect the transaction session. A future email adapter should persist
an outbox item and deliver it after commit, with retry and idempotency handling.

When publishing across multiple recipients/channels, the caller must supply a
transaction if atomic delivery is needed. MongoDB operations within a session
run sequentially. Duplicate-key errors in a transaction propagate to its owner
because MongoDB aborts that transaction; the owner must retry the complete domain
transaction. Existing SMTP password recovery remains separate from this adapter.

## Who is notified

Every notice is published in the transaction that makes the change, so a rolled-back
action never sends one and a committed action never loses one. Notices go to the people
responsible for the next step. The person who acted is not notified about their own action.

### Students

| Type                                | Trigger (route)                                                                                                                                                                                 | Recipient                   | Event ID                                                        | Link                  | State         |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------- | --------------------- | ------------- |
| `requests.swap-opened`              | Swap request created (`POST /requests/swap-requests`)                                                                                                                                           | Requester (normal)          | `requests:swap:<id>:opened`                                     | `/requests`           | Implemented   |
| `requests.swap-completed`           | Swap completed (`POST /requests/swap-requests/:id/complete`)                                                                                                                                    | Requester and completer     | `requests:swap:<id>:completed`                                  | `/requests`           | Implemented   |
| `requests.slot-change-decided`      | Slot change approved/rejected (`PATCH /requests/slot-change-requests/:id/review`)                                                                                                               | Requesting advising student | `requests:slot-change:<id>:decided`                             | `/schedule`           | Implemented   |
| `finance.extra-hours-decided`       | Coordinator decision (`POST /finance/extra-hours/:id/decision`)                                                                                                                                 | Request's student           | `finance:extra-hours:<id>:decided`                              | `/wallet`             | Implemented   |
| `finance.payment-succeeded`         | Wallet payment (`POST /finance/extra-hours/:id/pay`) or gateway payment confirmed by Stripe `checkout.session.completed` webhook                                                                | Request's student           | `finance:extra-hours:<id>:paid:<walletTxId or gatewayRef>`      | `/wallet`             | Implemented   |
| `finance.payment-failed`            | Stripe Checkout expired or failed (`checkout.session.expired`, `checkout.session.async_payment_failed` webhooks), or cancelled by the student (`POST /finance/extra-hours/:id/cancel-checkout`) | Request's student           | `finance:extra-hours:<id>:payment-<failed\|cancelled>:<n>`      | `/wallet`             | Implemented   |
| `finance.deferred-charge-created`   | Deferral confirmed (`POST /finance/extra-hours/:id/defer`)                                                                                                                                      | Request's student           | `finance:extra-hours:<id>:deferred`                             | `/wallet`             | Implemented   |
| `graduation.plan-accepted`          | Plan accepted (`POST /graduation/plans/:planId/decision`)                                                                                                                                       | Plan's student              | `graduation:plan:<id>:accepted`                                 | `/my-graduation-plan` | Implemented   |
| `graduation.exit-exam-decided`      | Exit exam approved/rejected (`POST /graduation/students/:id/exit-exam-requests/:id/decision`)                                                                                                   | Request's student           | `graduation:exit-exam:<id>:decided`                             | `/my-graduation-plan` | Implemented   |
| `schedules.ready-for-review`        | Schedule marked Ready for Student Review (`POST /api/schedules/students/:studentId/review-ready`)                                                                                               | Schedule's advising student | `schedules:<scheduleId>:ready-for-review:<revision>`            | `/schedule`           | Implemented — |
| `schedules.processed`               | Schedule processed (`POST /api/schedules/students/:studentId/process`)                                                                                                                          | Schedule's advising student | `schedules:<scheduleId>:processed:<revision>`                   | `/schedule`           | Implemented — |
| `schedules.reopened`                | Schedule reopened with a reason                                                                                                                                                                 | Schedule's advising student | `schedules:<scheduleId>:reopened:<revision>`                    | `/schedule`           | Implemented — |
| `finance.refund-issued`             | Paid amount refunded to the wallet                                                                                                                                                              | Request's student           | `finance:extra-hours:<id>:refunded:<refundTxId>`                | `/wallet`             | Implemented — |
| `finance.deferred-charge-cancelled` | Unpaid deferred charge cancelled                                                                                                                                                                | Request's student           | `finance:extra-hours:<id>:deferred-charge-cancelled:<chargeId>` | `/wallet`             | Implemented — |

### Advisors

| Event                         | Type                             | Recipient                             |
| ----------------------------- | -------------------------------- | ------------------------------------- |
| Advisor assigned to a student | `advising.student-assigned`      | The newly assigned advisor            |
| Slot change submitted         | `requests.slot-change-submitted` | The student's current, active advisor |
| Slot change withdrawn         | `requests.slot-change-withdrawn` | The student's current, active advisor |
| Financial reversal declined   | `finance.reversal-declined`      | The advisor who requested it          |

### Coordinators

Coordinators are not assigned to individual students, so each active coordinator receives
these notices.

| Event                              | Type                                   |
| ---------------------------------- | -------------------------------------- |
| Graduation plan submitted          | `graduation.plan-submitted`            |
| Exit exam requested                | `graduation.exit-exam-requested`       |
| Mandatory-course removal requested | `advising.mandatory-removal-requested` |
| Extra credit hours requested       | `finance.extra-hours-requested`        |
| Financial reversal requested       | `finance.reversal-requested`           |

Builders live beside the workflow that sends them, in each domain's
`student-notifications.ts`, `advisor-notifications.ts` or `coordinator-notifications.ts`.

## Probation warning email

The warning goes to the advising student's university email once, when the second consecutive
regular-semester probation standing is recorded. Summer is skipped when checking
consecutiveness, and an unrecorded regular semester breaks a run. The warning is tied to the
second term of the run, so recording order does not matter. A third or later consecutive
probation term queues nothing. Each term has one outbox row, so retries never duplicate it.
Delivery uses the probation outbox worker. Demo: `accounts/demo-probation.ts`, advising
students Rania Sobhy, Karim Fawzy and Dalia Fathy.

Known limits: a warning already claimed by the worker can still send if its pending row is
deleted in a race, and a warning already marked sent cannot be recalled if an earlier semester
is recorded later.

## Advising deadline reminders

The worker in `notifications/deadline-reminders.ts` runs at start and every 60 seconds. It
reminds each open advising schedule (reopened counts as open) once per deadline value, for
terms whose advising deadline is within the next 24 hours. Recipients are the assigned Advisor
(while membership is active) and every active Coordinator. Type `advising.deadline-reminder`,
event ID `advising-deadline:<scheduleId>:<deadline ISO>`, link `/roster`. There is no email or
SMS channel. Demo: `advising-student-18@student.chronos.example` is assigned to Dr. Nadia
Hassan in the "Summer 2026/2027 advising reminder demo" term, whose advising deadline is seed
time + 12 hours. The reminder appears after the server runs inside that window.
