# Environment variables

Copy [.env.example](../.env.example) to `.env` locally, or set the variables in your host. **Never commit real values, and never paste them into an issue, a chat or a document.** Use different values for development, staging and production. `npm run config:check` lists what is missing or unsafe without printing any value, and Settings → System health shows the same on the running site.

## The application (set in the host, for example Vercel → Project → Settings → Environment Variables, marked Sensitive)

| Variable | Needed | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Always | PostgreSQL. Use the pooled string on Neon |
| `DATABASE_URL_UNPOOLED` | For migrations on Neon | The direct string |
| `APP_URL` | Always | The https address people use. Used in links and emails |
| `APP_SECRET` | Always | 32+ random bytes (`openssl rand -hex 32`). Signs codes and file addresses. Changing it cancels open codes |
| `CRON_SECRET` | Always | Protects the scheduled jobs and the detailed health check |
| `APP_ENV` | Staging and production | `staging` or `production`. Only `production` is required to have backups and complete settings to report healthy |
| `APP_COMMIT` | Outside Vercel | The deployed version |
| `ALLOW_SANDBOX` | Development and staging only | Allows simulated payments. **Never set it on production** |
| `TRUSTED_PROXY_COUNT` | Outside Vercel | Proxies in front of the app, default 1 |
| `VERIFICATION_TOKEN` | Production | 32+ characters. Lets CI and the nightly backup report results |
| `EMAIL_FROM` with `RESEND_API_KEY`, or the four `MS365_*` | Production | Without email nobody gets links, codes or invitations |
| `RESEND_WEBHOOK_SECRET` | With Resend | Delivery and bounce reports |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET` | Production on Vercel | File storage. Use an `eu-` region |
| `CLAMAV_HOST`, `CLAMAV_PORT` | Optional | Virus scanner for uploads (port 3310). When set, uploads are refused if it cannot be reached |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | For card payments | Both are needed. Card payment also has to be switched on in Settings |
| `STRIPE_LIVE_APPROVED` | For live cards | `true` only after the account owner has approved taking real money |
| `WHATSAPP_PROVIDER`, `WHATSAPP_META_*` or `TWILIO_*` | For WhatsApp | Sending also has to be switched on in Settings |
| `WHATSAPP_META_API_VERSION` | Optional | Graph API version such as `v25.0`. Meta retires old versions |
| `ACCOUNTING_PROVIDER`, `XERO_*` | Optional | Accounting |
| `AUTOMATION_WEBHOOK_*`, `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` | Optional | See [INTEGRATIONS.md](INTEGRATIONS.md) |

## The nightly backup (GitHub → repository → Settings → Secrets and variables → Actions)

`PRODUCTION_DATABASE_URL`, `PRODUCTION_FILES`, `BACKUP_TARGET`, `BACKUP_ENCRYPTION_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, and for the result to appear in the app `VERIFICATION_URL` and `VERIFICATION_TOKEN`. See [BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md).

## Set in the app by an admin

Organisation name, currency, time zone, rent due day, how long links and agreements stay valid, landlord signature, **card payment on or off**, application form fields, reminders, WhatsApp test mode, retention periods, privacy notice and imprint.
