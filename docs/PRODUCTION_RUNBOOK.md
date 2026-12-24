# Production runbook

**There is no production system yet.** Fill in the names before go-live.

## Ownership

| Area | Owner | Deputy |
| --- | --- | --- |
| Hosting, domain, DNS | | |
| Database and backups | | |
| Email, WhatsApp | | |
| Payments | | |
| Privacy and breach response | | |

## Routine

| When | Do |
| --- | --- |
| Daily | Read the alerts. Open Settings → System health if anything arrived |
| Weekly | System health: backups, failed jobs, emails, webhooks, server errors. Payment pages that never finished |
| Monthly | Compare payments with the bank and Stripe. Review users and roles. Apply dependency updates through CI |
| Quarterly | Restore a backup into an empty database and time it ([BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md#restore)) |

## When something is wrong

| Sign | First steps |
| --- | --- |
| Site down | Host status page, last release, `GET /api/health`. If it started with a release, [roll back](ROLLBACK.md) |
| Database unhealthy | Database provider status and connection limit. Is the pooled string in use? |
| Backups late or failed | GitHub → Actions → Nightly backup. The log names a missing secret. Run it by hand after the fix. Check the workflow is not switched off |
| Daily jobs stopped | Host's cron log. Call `/api/cron/daily` with `Authorization: Bearer <CRON_SECRET>`, or Settings → Integrations → Run now. Jobs are safe to repeat |
| Emails failing or bouncing | Provider dashboard, domain records, the address on the person's record. Failed rows retry five times |
| WhatsApp failing | Settings → Notification centre → history shows the reason. Token expired, template not approved, or API version retired |
| Card payment made but not shown | Stripe → Developers → Webhooks → resend the event. The daily reconciliation also settles it. Never enter it by hand as well |
| "Card payments that do not match" | Find the session in Stripe. Refund it or record it against the right invoice |
| Storage failing | Bucket, IAM keys, region |
| Server errors | System health gives route and reference; search the host's log for the reference |

## A secret was exposed

Replace it at the provider first, then in the host or GitHub, redeploy, and check the provider's logs for use.

- `APP_SECRET`: replacing it cancels open codes and file addresses.
- `CRON_SECRET`: also update the scheduler and uptime monitor.
- Database password: reset at the provider; update both connection strings and the backup secret.
- `BACKUP_ENCRYPTION_KEY`: new backups use the new key. **Keep the old one** until the last backup made with it has expired, and start a fresh backup prefix.
- A student's or landlord's private link: withdraw it on their record and send a new one.

If personal data may have been seen, follow [the breach steps](PRIVACY_AND_GDPR.md#personal-data-breach).

## Who may approve

Production releases, live card payments, destructive database changes and repository visibility need the owner's approval.
