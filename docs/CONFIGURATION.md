# Configuration

Copy [.env.example](../.env.example) to `.env` locally, or set the variables in your host. Never commit real values. Use different secrets for each environment.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Always | PostgreSQL. Use the pooled string on Neon |
| `DATABASE_URL_UNPOOLED` | For migrations on Neon | The direct string |
| `APP_URL` | Always | Public address, used in links and emails |
| `APP_SECRET` | Always | 32+ random bytes. Signs codes and file addresses. Changing it cancels open codes |
| `CRON_SECRET` | Always | Protects the scheduled jobs |
| `APP_ENV` | Recommended | `staging` or `production`, shown in System verification |
| `APP_COMMIT` | Outside Vercel | The deployed version |
| `ALLOW_SANDBOX` | Staging only | Allows simulated providers. Never set it on production |
| `TRUSTED_PROXY_COUNT` | Outside Vercel | Proxies in front of the app, default 1 |
| `VERIFICATION_TOKEN` | Optional | 32+ characters. Lets CI post test results |
| `EMAIL_FROM` with `RESEND_API_KEY`, or the four `MS365_*` | **Production** | Without email nobody gets links, codes or invitations |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET` | **Production on Vercel** | File storage |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Optional | Online payments. Manual payments work without them |
| `WHATSAPP_PROVIDER`, `WHATSAPP_META_*` or `TWILIO_*` | Optional | WhatsApp. Sending also has to be switched on in Settings |
| `ACCOUNTING_PROVIDER`, `XERO_*` | Optional | Accounting |
| `AUTOMATION_WEBHOOK_*`, `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` | Optional | See [INTEGRATIONS.md](INTEGRATIONS.md) |
| `BACKUP_TARGET`, `BACKUP_KEEP_DAYS`, `FILES_SOURCE` | For backups | See [BACKUP.md](BACKUP.md) |

Set in the app by an admin instead: organisation name, currency, time zone, rent due day, how long links and agreements stay valid, landlord signature, application form fields, reminders, WhatsApp test mode.
