# Deployment

Audience: the engineer deploying and operating the system. **Nothing has been deployed yet.** These steps have not been run on real infrastructure.

## Production architecture (EU)

```
Browser ──https──> Vercel edge (TLS, CDN) ──> Next.js functions, Frankfurt (fra1)
                                                 ├── Neon PostgreSQL 18, Frankfurt (pooled)
                                                 ├── Private S3 bucket, eu-central-1
                                                 ├── Email · WhatsApp · Stripe · accounting
                                                 └── Vercel Cron: daily jobs, reminders
GitHub Actions, nightly ──> encrypted copy in a second EU bucket ──> restore drill
```

| Layer | Choice | Notes |
| --- | --- | --- |
| App, CDN, TLS | Vercel, region `fra1` (`vercel.json`) | HTTPS and HSTS. The visitor's address comes from the platform |
| Database | Neon PostgreSQL 18, **Frankfurt** | App uses the pooled URL, migrations the direct URL. `btree_gist` is used. **The existing Neon project is in Singapore: create a new one in Frankfurt before any real data** |
| Files | Private S3 bucket in an EU region | One per environment |
| Scheduling | Vercel Cron | Daily jobs 04:00 UTC, reminders 08:00 UTC |

| Environment | Database and bucket | Providers | Settings |
| --- | --- | --- | --- |
| Development | Local, `npm run db:dev` | Sandbox | |
| Staging | Its own | Test keys (Stripe test mode, WhatsApp test mode) | `APP_ENV=staging`, `ALLOW_SANDBOX=true` only for unconnected providers |
| Production | Its own | Live | `APP_ENV=production`, no `ALLOW_SANDBOX` |

Errors show a plain page with a retry; details go to the log only. Vercel drains requests on a new release; `next start` on your own server finishes open requests when it is told to stop.

## First deployment

1. Create the database, S3 bucket and Vercel project.
2. Set the variables from [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) per environment, then `npm run config:check`. Generate `APP_SECRET` and `CRON_SECRET` with `openssl rand -hex 32`. Use different values for each environment.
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
- Keep the functions and the database in the same region: Frankfurt.
- Neon pauses idle computes; the first request after a pause takes longer.
- The test suite refuses any non-local database, because it empties tables.

`prisma/seed.ts` creates demo data and refuses to run against a non-local database. Never use it on staging or production.

## Secrets

- Keep credentials in git-ignored files (`.env`, `.env.neon`, both readable only by you) and in Vercel's environment settings. Mark them **Sensitive** in Vercel, so they cannot be read back from the dashboard.
- `npm run check:secrets` runs in CI and, once enabled, before every commit.
- If a credential is ever exposed, for example pasted into a chat or a ticket, reset it at the provider and update it here and in Vercel. Neon's IP Allow, on plans that offer it, limits which addresses can connect at all.

## Releases

`Development → Staging → Production`. Nothing goes to production that has not passed on staging.

1. CI passes on the commit: types, lint, secret scan, audit, build, unit, integration, browser, phone, accessibility and performance tests (`npm run verify`).
2. **Rehearse the migrations on a copy.** Restore last night's production backup into a scratch database ([BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md)) and run `npm run db:migrate` against it. For the first release also open the app against that copy and compare a few students, balances and deposits.
3. Deploy to staging. Run `npm run smoke -- https://staging-address`, press **Run deployment checks** in Settings → System verification, and do the list below.
4. Back up production and check that the restore drill passed.
5. Apply the migrations with `npm run db:migrate`. This is a separate step and never part of a build. Read [DATABASE.md](DATABASE.md) first. Get approval for anything that removes data.
6. Promote the build. Run `npm run smoke` and the deployment checks again, on production.
7. If something is wrong, follow [ROLLBACK.md](ROLLBACK.md).

## Staging acceptance

- An admin and a manager sign in and see the right dashboard and properties.
- A student applies, gets approved, gets a room, signs, and the landlord signs.
- Record a part payment and the rest. Download both receipts and the signed agreement.
- Finish a cleaning turn on a real phone with a camera photo, and verify it.
- Report, assign and resolve a maintenance request with photos.
- Check a student in and out, and settle the deposit.
- With Stripe in test mode: the checks in [INTEGRATIONS.md](INTEGRATIONS.md#stripe).
- Decline an agreement, reissue it, and switch landlord signing off once.
- Call `/api/cron/daily` with the secret and look at the jobs in Settings → Integrations.

Record each result in System verification.

## Backups and recovery

See [BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md). Set it up before the first real record goes in.

## Monitoring

- Settings → System health shows service checks, backups, failed jobs, emails, WhatsApp messages and webhooks, payment and storage state, recent server errors and unsafe settings.
- Point an uptime monitor at `/api/health` with `Authorization: Bearer <CRON_SECRET>`. It answers `503` when a check fails; in production that includes a missing or old backup and incomplete settings.
- Admins are told in the app and by email when a daily job fails or stops, and when backups or storage fail. These run from the hourly job, so with a once-a-day cron they arrive up to a day late.
- Logs are structured JSON with secrets redacted. Add a log drain to your alerting tool and alert on `"level":"error"`. No third-party error-tracking service is connected.

See [PRODUCTION_RUNBOOK.md](PRODUCTION_RUNBOOK.md).

## Operating limits

- Uploads are capped at 4 MB by Vercel's request size limit.
- One process answers about 25 pages a second on a 2.3 GHz core. Behind your own server, run one process for each core; nothing is kept in memory between requests.
- Each server instance opens up to 10 database connections. Serverless scale-out needs a pooler.
- Sign-in limits use the visitor's address. Vercel provides it. Anywhere else, run the app behind a proxy that adds to `X-Forwarded-For`, and set `TRUSTED_PROXY_COUNT` if there is more than one.
- The per-account limit also means someone can lock an account out for 15 minutes by guessing wrongly on purpose.
- Vercel's Hobby plan only runs daily crons, which this schedule respects, and limits function duration. Use Pro for production.

## Before go-live

These are not engineering tasks and block real use:

- Legal review of the rental agreement template. It is placeholder text.
- Everything listed in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
- GDPR: everything under "Still needed" in [PRIVACY_AND_GDPR.md](PRIVACY_AND_GDPR.md#still-needed-before-real-data).
- An independent penetration test. The security review here was performed by the same author as the code.
