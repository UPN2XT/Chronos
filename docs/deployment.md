# Deployment

One container runs the API and serves the built client from the same origin. It needs a
MongoDB **replica set**, because schedule, seat and payment changes use transactions. A
single-node replica set is enough, and every MongoDB Atlas cluster is one.

## Settings

[`.env.production.example`](../.env.production.example) lists every variable. In production
the app checks the required ones at startup and stops with a list of what is missing.

| Variable                       | Notes                                                              |
| ------------------------------ | ------------------------------------------------------------------ |
| `MONGODB_URI`                  | Replica-set or Atlas URI, including the database name              |
| `BETTER_AUTH_SECRET`           | `openssl rand -hex 32`. Changing it signs everyone out             |
| `BETTER_AUTH_URL`,`WEB_ORIGIN` | The public `https://` address. Both are the same for one container |
| `SMTP_*`                       | Password-reset codes, advisor and probation emails                 |
| `TRUST_PROXY_HOPS`             | Reverse proxies in front of the app, usually `1`                   |
| `UNIVERSITY_EMAIL_DOMAIN`      | Staff use this domain and students its `student.` subdomain        |

`TRUST_PROXY_HOPS` matters for sign-in rate limits. Left at `0` behind a proxy, all visitors
share one limit. Set higher than the real number of proxies, a visitor can fake an address.

Stripe, Gemini and Google Calendar are optional. Without keys, those features say they are
unavailable and everything else works.

## On a container host

Render, Railway, Fly.io, Cloud Run and similar hosts can build the [`Dockerfile`](../Dockerfile).

1. Create a MongoDB Atlas cluster and allow the host's outbound addresses.
2. Create a web service from this repository using the Dockerfile.
3. Enter the settings above. The host's `PORT` is respected.
4. Use `/api/ready` as the health check. `/api/health` only shows that the process runs.

Reminder, email-retry and swap-matching workers run inside the process on timers, so choose
a plan that does not sleep when idle.

## On your own server

```sh
cp .env.production.example .env.production   # then edit it
docker compose -f compose.prod.yaml --env-file .env.production up -d --build
```

This starts the app on `127.0.0.1:4000` with a private MongoDB. Put a TLS proxy in front. For
example, a complete Caddyfile:

```text
chronos.example.com {
  reverse_proxy 127.0.0.1:4000
}
```

## First account

There is no sign-up. Create an administrator, coordinators and advisors from the command line:

```sh
docker compose -f compose.prod.yaml exec -e STAFF_PASSWORD='a long password' app \
  node apps/api/dist/cli/create-staff.js administrator admin@your-domain "Full Name"
```

From a checkout, `STAFF_PASSWORD=... pnpm staff:create administrator <email> "Full Name"` does the
same for the database in `apps/api/.env`. Student accounts and profiles come from the
university's own records and have no import yet.

## A public demo

Seed the fictional university into an empty database from your machine:

```sh
MONGODB_URI='<hosted database>' SEED_USER_PASSWORD='<shared password>' pnpm demo:init
```

Set the same `UNIVERSITY_EMAIL_DOMAIN` for the command and the app. The demo's Winter 2026 term
closes on 31 January 2027. Move its deadlines on the Terms page to keep advising and swaps open.
Visitors share the accounts and can change the data, so use a throwaway database, keep Stripe
in test mode, and reseed when needed.

## Operations

- **Shutdown:** `SIGTERM` finishes requests in flight, closes the database and exits within ten
  seconds. Interrupted emails are retried from their outbox on the next start.
- **Scaling:** run one instance. The workers' writes are conditional, but nothing elects a leader,
  so several instances repeat work.
- **Backups:** back up MongoDB. The container keeps no state.
- **Updates:** rebuild and restart. Hashed assets are cached for a year and `index.html` is not
  cached, so visitors get the new version on their next page load.
