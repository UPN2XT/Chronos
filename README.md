# Chronos

**University scheduling and academic advising in one place.** Chronos replaces the spreadsheets
and email threads behind student timetables: advisors build individual schedules against real
academic rules, students swap groups and request changes, and coordinators see what is waiting
on whom.

TypeScript end to end: React 19, Express 5 and MongoDB, with a typed API contract, 3,300+
automated tests and a single-container deployment.

![Coordinator home with common tasks, open work and notifications](docs/screenshots/coordinator-home.jpg)

## What it does

| Role                 | Main tasks                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Normal student**   | Follow the weekly timetable, swap the whole schedule with another group, book study rooms, sync to Google Calendar             |
| **Advising student** | Rank scheduling preferences, request slot changes, pay for extra credit hours, view transcripts and the graduation plan        |
| **Advisor**          | Build schedules by hand or automatically, review slot changes, request extra hours and exit exams, plan graduation, run events |
| **Coordinator**      | Decide requests, track blocked students, assign standard templates, oversee swaps, manage rooms and extra-hours finances       |
| **Administrator**    | Set up terms, courses (with CSV import) and offerings, manage accounts, rooms and clubs                                        |

Every page has a **How this page works** panel with its purpose, steps and what its statuses
mean, and <kbd>Ctrl</kbd> <kbd>K</kbd> searches pages and tasks.

## Engineering highlights

- **Swap marketplace.** Finds two- and three-student exchange cycles, reserves them, collects a
  confirmation from everyone, then changes all the schedules in one transaction.
  [Design](docs/swap-marketplace.md)
- **Timetable builder.** Searches published groups for a clash-free week that respects
  prerequisites, credit limits and seats, moves existing groups as little as possible, and names
  the clash when nothing fits. [Design](docs/timetable-builder.md)
- **AI assistant with real permissions.** Answers from retrieved rules and calls the app's own API
  as the signed-in user, so it can never do more than they can. Every change waits for a
  confirmation. Also available to other AI tools over [MCP](docs/ai-mcp.md).
- **Correct under concurrency.** Seats, money and schedules change through transactions,
  revision checks and idempotency keys. Notifications commit with the change that caused them.
- **One contract.** Zod schemas validate requests, produce the OpenAPI document and generate the
  web client's types.

## Screenshots

|                                                                                       |                                                                                                    |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ![Weekly timetable with lectures, tutorials and labs](docs/screenshots/timetable.jpg) | ![Extra-hours request with eligibility checks and itemized cost](docs/screenshots/extra-hours.jpg) |
| ![Student list with filters open](docs/screenshots/students.jpg)                      | ![Pending work with its help panel open](docs/screenshots/page-help.jpg)                           |
| ![Average GPA by term in academic insights](docs/screenshots/insights.jpg)            | ![Course offerings with groups and capacity](docs/screenshots/offerings.jpg)                       |

All people and records are fictional.

## Tech stack

| Layer    | Tools                                                                     |
| -------- | ------------------------------------------------------------------------- |
| Web      | React 19, React Router 8, TanStack Query, Zustand, Tailwind CSS 4, Vite 8 |
| API      | Node.js, Express 5, Zod 4, Better Auth, OpenAPI 3.1                       |
| Data     | MongoDB 8 replica set, Mongoose 9                                         |
| Services | Stripe Checkout, Google Calendar, Gemini, SMTP (all optional except SMTP) |
| Quality  | Vitest, Testing Library, Oxlint, Oxfmt, GitHub Actions, Docker            |

```text
apps/api/src/domains/<area>/   routes → contract → service → model, one folder per business area
apps/web/src/pages/<area>/     the matching screens and their data hooks
apps/web/src/shared/           generated API client and shared UI
apps/api/knowledge/            rules and curriculum the assistant answers from
```

[Architecture](docs/architecture.md) explains the boundaries.

## Run it locally

You need Node.js 22.12 or later (24 recommended), pnpm 11 and Docker.

```sh
pnpm install
cp apps/api/.env.example apps/api/.env   # set BETTER_AUTH_SECRET and SEED_USER_PASSWORD
docker compose up -d                     # MongoDB replica set and Mailpit
pnpm demo:init                           # fictional university data
pnpm dev
```

Open http://localhost:5173 and sign in with the password you chose:

| Role             | Email                                      |
| ---------------- | ------------------------------------------ |
| Normal student   | `normal-student@student.chronos.example`   |
| Advising student | `advising-student@student.chronos.example` |
| Advisor          | `advisor@chronos.example`                  |
| Coordinator      | `coordinator@chronos.example`              |
| Administrator    | `administrator@chronos.example`            |

Password-reset emails arrive in Mailpit at http://localhost:8025. Stripe, Gemini and
[Google Calendar](docs/google-calendar.md) stay off until you add their keys to `apps/api/.env`.

| Command            | Purpose                                        |
| ------------------ | ---------------------------------------------- |
| `pnpm check`       | Formatting, lint, types, tests and both builds |
| `pnpm test:all`    | Tests only                                     |
| `pnpm build`       | Production build                               |
| `pnpm demo:delete` | Remove the demo data                           |

Database tests are skipped unless `MONGODB_TEST_URI` points at a replica set, for example
`mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`. CI always runs them.

## Deploy

The [`Dockerfile`](Dockerfile) builds one image that serves the API and the web client.
[docs/deployment.md](docs/deployment.md) covers container hosts, a self-hosted Compose stack,
the first administrator account and running a public demo.

## Known limits

- Student accounts have no import yet; they come from the demo seed or directly from the database.
- Run one instance. Background workers have no leader election.
- Stripe has only been used in test mode.
- Screen readers and physical phones have not been tested.

## Documentation

[Architecture](docs/architecture.md) · [Authentication](docs/authentication.md) ·
[Schedules](docs/schedules.md) · [Rooms](docs/rooms.md) · [Events](docs/events.md) ·
[Notifications](docs/notifications.md) · [Academic insights](docs/academic-insights.md) ·
[AI assistant](docs/ai-assistant.md) · [Contributing](CONTRIBUTING.md)

## Credits

Chronos began as a team project for the Advanced Computer Lab course at the German University in
Cairo. This edition continues it independently and is not affiliated with the university.

Original team, by Git author name: Omar Ahmed, Omar Sadek, el-kebeer, JoeBumm, KhaledAbdel8,
Youssef Amr, Basel Samer, Yehia Anwer and Silver-Genius.

[Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (SIL OFL 1.1),
[Material Symbols](https://github.com/google/material-design-icons) (Apache 2.0) and
[DejaVu Sans](apps/api/assets/fonts/LICENSE).
