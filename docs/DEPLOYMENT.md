# Deployment

Audience: the engineer deploying and operating the system. **Nothing has been deployed yet.** These steps have not been run on real infrastructure.

## Infrastructure

| Layer | Choice | Notes |
| --- | --- | --- |
| App, CDN, TLS | Vercel | Separate staging and production projects or environments |
| Database | Neon PostgreSQL 18 | App uses the pooled URL, migrations the direct URL. `btree_gist` is available on Neon |
| Files | Private S3 bucket | One per environment |
| Scheduling | Vercel Cron | `vercel.json`, daily at 04:00 UTC |

## First deployment

1. Create the database, S3 bucket and Vercel project.
2. Set the variables from [.env.example](../.env.example) per environment. Generate `APP_SECRET` and `CRON_SECRET` with `openssl rand -hex 32`. Use different values for each environment.
3. On staging only, set `ALLOW_SANDBOX=true` if a provider is not connected yet. Never set this on production.
4. Apply migrations from a trusted machine or a manual CI job, using that environment's direct URL: `set -a; . ./.env.neon; set +a; npm run db:migrate`.
5. Create roles and the first admin: `set -a; . ./.env.neon; set +a; BOOTSTRAP_ADMIN_EMAIL=you@company.com npm run bootstrap`. It asks for the password without echoing it. Add `-- --invite` to print a one-time, 24-hour setup link instead, so the admin chooses the password in the browser.
6. Confirm the structure matches a known-good database: `npx tsx scripts/schema-compare.ts .env .env.neon` (read-only).
7. Deploy, then confirm `GET /api/health` returns `{"status":"ok"}`.
8. Register webhooks as described in [INTEGRATIONS.md](INTEGRATIONS.md).

## Neon

- Use one Neon branch per environment (development, staging, production), each with its own credentials. Vercel Preview deployments must never use the production branch.
- In Vercel, set `DATABASE_URL` to the **pooled** string. `DATABASE_URL_UNPOOLED` is only needed where migrations run.
- Keep `sslmode=require&channel_binding=require` from Neon's strings. The app enforces full certificate verification and SCRAM channel binding.
- Run Vercel functions in the region nearest the Neon branch. The current database is in `ap-southeast-1` (Singapore), so use Vercel's `sin1`.
- Neon pauses idle computes; the first request after a pause takes longer.
- The test suite refuses any non-local database, because it empties tables.

`prisma/seed.ts` creates demo data and refuses to run against a non-local database. Never use it on staging or production.

## Secrets

- Keep credentials in git-ignored files (`.env`, `.env.neon`, both readable only by you) and in Vercel's environment settings. Mark them **Sensitive** in Vercel, so they cannot be read back from the dashboard.
- `npm run check:secrets` runs in CI and, once enabled, before every commit.
- If a credential is ever exposed, for example pasted into a chat or a ticket, reset it at the provider and update it here and in Vercel. Neon's IP Allow, on plans that offer it, limits which addresses can connect at all.

## Releases

1. CI must pass: types, lint, unit and integration tests, audit, build, end-to-end tests.
2. Deploy to staging, run the acceptance list below.
3. Back up production.
4. Apply migrations with `npm run db:migrate`. This is deliberately a separate, explicit step: it is not part of the Vercel build, because preview builds could otherwise migrate a shared database. Review any destructive migration and get approval before running it.
5. Promote the build.

## Staging acceptance

- Each of the five roles signs in and sees the right dashboard.
- Complete the student journey from registration to a paid invoice.
- Complete a cleaning task on a real phone and upload a camera photo.
- Resolve a maintenance request with a completion photo.
- Confirm one failed payment and one replayed webhook leave balances correct.
- Download a receipt, a signed contract, and CSV and PDF reports.
- Trigger `/api/cron/daily` with the secret and confirm the jobs in Settings → Integrations.

## Backups and recovery

- Primary: enable the provider's point-in-time recovery with at least 14 days of retention.
- Secondary: [.github/workflows/backup.yml](../.github/workflows/backup.yml) runs a nightly `pg_dump` to S3 when its secrets are set. Use a separate bucket with versioning.
- Files: enable S3 versioning.
- Restore: `pg_restore --clean --no-owner --dbname "$TARGET_URL" sams-<timestamp>.dump`. Rehearse this on a scratch database before go-live and on a regular schedule. Neither the workflow nor a restore has been exercised yet.

## Monitoring

- `/api/health` checks database connectivity. Point an uptime monitor at it.
- Logs are structured JSON with secrets redacted. `src/instrumentation.ts` logs unhandled errors. Add a Vercel log drain to your alerting tool. No error-tracking service is connected, to avoid choosing a vendor for you.
- Alert on: `"level":"error"`, `Overpayment needs manual refund`, failed `JobRun` rows and `FAILED` webhook events.

## Operating limits

- Uploads are capped at 4 MB by Vercel's request size limit.
- Each server instance opens up to 10 database connections. Serverless scale-out needs a pooler.
- The login rate limit keys on `x-forwarded-for`. Vercel sets this header itself. Behind any other proxy, make sure the proxy overwrites it, or the per-IP limit can be bypassed. The per-account limit still applies.
- The per-account limit also means someone can lock an account out for 15 minutes by guessing wrongly on purpose.
- Vercel's Hobby plan only runs daily crons, which this schedule respects, and limits function duration. Use Pro for production.

## Before go-live

These are not engineering tasks and block real use:

- Legal review of the rental agreement template. It is placeholder text.
- Decisions on the open questions in [ARCHITECTURE.md](ARCHITECTURE.md#10-missing-requirements-and-assumptions).
- GDPR: privacy notice, data-processing agreements, retention and erasure policy. Student identity documents are special care data.
- An independent penetration test. The security review here was performed by the same author as the code.
