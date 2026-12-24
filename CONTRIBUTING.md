# Contributing

Bug reports and pull requests are welcome.

1. Set up the project with the [README](README.md#run-it-locally).
2. Branch from `main` as `feat/…`, `fix/…`, `docs/…`, `refactor/…` or `chore/…`.
3. Run `pnpm check` before opening a pull request. Set `MONGODB_TEST_URI` if you touched
   database code, otherwise the integration tests are skipped.

## Conventions

- Code is grouped by business area, with the same name in `apps/api/src/domains/<area>/` and
  `apps/web/src/pages/<area>/`. See [architecture](docs/architecture.md).
- Role checks and academic rules run on the server. Changes to several records (seats,
  schedules, money) use a transaction or a conditional write.
- Zod schemas and route declarations are the API contract. After changing one, run
  `pnpm api:generate`. Never edit `openapi.json` or `schema.d.ts` by hand.
- Store timestamps in UTC. Interpret deadlines and weekly slots in `Africa/Cairo`.
- Style with Tailwind utilities and the shared pieces in `apps/web/src/shared/ui/`:
  `FilterBar` for list filters, `usePagedList` with `Pagination` for long lists, `SectionTabs`
  for sibling pages. [Motion and table rules](docs/ui-motion.md) apply everywhere.
- A new page needs an entry in `app/page-help.ts` that says what it is for and how to use it.
- Check new screens at 320, 390, 768 and 1440 px, with the keyboard and with reduced motion.
- Use fictional data in tests and screenshots, and never commit secrets.
