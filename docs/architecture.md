# Code organization

Chronos groups API code by business domain and client code by page area. Use the
same area name on both sides when they support the same workflow. A domain may
serve several pages, and a page may read from more than one domain.

```text
apps/
  api/src/
    app.ts                    Express setup and domain route mounting
    server.ts                 Process startup, workers and graceful shutdown
    openapi.ts                Collects each domain's OpenAPI declarations
    domains/
      system/                 Health and readiness endpoints
      <area>/
        routes.ts             HTTP handlers and authorization boundary
        contract.ts           Zod schemas and OpenAPI declarations
        service.ts            Domain rules and transaction orchestration, if needed
        model.ts              Mongoose persistence, if needed
  web/src/
    main.tsx                  Browser bootstrap and app-wide providers
    app/                      Router and app-level composition
    pages/
      home/                   Role-aware dashboard
      <area>/
        <Area>Page.tsx        Route-level screen
        components/           Components used by this page area
        queries.ts            Server data hooks, if needed
    shared/
      api/                    OpenAPI-generated types and typed HTTP client
      ui/                     Components reused across page areas, when needed
```

Only create files and folders a feature needs. `routes.ts` and `contract.ts`
are the minimum for an API endpoint. Add services, models, repositories, page
components, and stores as their responsibilities become real. Place tests beside
the code they verify.

## Boundaries

- An API route parses input, checks the caller, invokes a domain service, and
  maps the result to HTTP. Domain services own academic rules, state transitions,
  and transactions. Persistence stays behind the owning domain.
- A domain may call another domain's exported service or public contract. It
  should not reach into another domain's Mongoose models or private helpers.
  Public coordination modules may accept a `ClientSession` so reference checks,
  identity eligibility, and seat changes share the caller's transaction. Acquire
  the catalogue mutation lock before an offering term lock; keep persistence
  queries inside the domain that owns the records.
- `src/openapi.ts` registers each domain contract. `pnpm api:generate` derives
  the OpenAPI document and client types. Client pages use the typed client in
  `shared/api`; they do not define duplicate request or response types.
- The web router lives in `app`. A page area owns its screens, local components,
  queries, and page-specific Zustand store when one is needed. Move code to
  `shared` only when more than one page area uses it. Avoid importing another
  page area's internal components or hooks.
- Better Auth integration belongs in API infrastructure; Chronos profile and
  role behavior belongs to its business domain. Providers, error handling, and
  database connection code stay outside individual domain folders.

## Planned matching areas

The areas are:

| API domain      | Client page area | Ownership                                                     |
| --------------- | ---------------- | ------------------------------------------------------------- |
| `accounts`      | `accounts`       | User profiles and account administration                      |
| `terms`         | `terms`          | Academic terms and deadlines                                  |
| `courses`       | `courses`        | Course catalogue and curriculum                               |
| `offerings`     | `offerings`      | Term offerings and teaching slots                             |
| `schedules`     | `schedules`      | Standard and advising schedules                               |
| `advising`      | `advising`       | Advisor assignment and advising workflow                      |
| `requests`      | `requests`       | Swap, slot-change, marketplace matches, and approval requests |
| `finance`       | `finance`        | Extra hours, wallet, payments, and refunds                    |
| `graduation`    | `graduation`     | Plans and exit exams                                          |
| `clubs`         | `clubs`          | Club records, student club-head assignment and access context |
| `notifications` | `notifications`  | In-app and email notifications                                |

External calendar and payment providers belong behind integration adapters.
Page folders remain organized around user navigation; role-specific pages can
live within the relevant area without duplicating the underlying API domain.

## Client styling

Use Tailwind CSS 4 utilities in client components. The Vite plugin is configured
in `apps/web/vite.config.ts`; `apps/web/src/style.css` imports Tailwind, declares
shared theme values and defines app-wide base styles. Repeated utility groups
used across page areas live in `shared/ui/styles.ts`. Keep class names complete
and statically discoverable, including conditional states, so the compiler can
generate them.

Custom CSS is limited to font declarations, base styles and animations that
utilities cannot express directly. Application entry HTML, CSS and font assets
remain required source files.
