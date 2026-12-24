# API

Most changes are Next.js server actions: form posts tied to a page, not a public API. They check the session, the permission and the record's property on the server, and validate every field. The addresses below are the only others.

Errors: `401` not signed in, `403` not allowed, `404` not found or not yours, `400` invalid.

## Staff (session cookie)

| Address | Returns | Needs |
| --- | --- | --- |
| `GET /api/documents/{id}/download?version=&inline=1` | Redirect to a short-lived file address | Access to the record |
| `GET /api/payments/{id}/receipt` | Receipt PDF | `rent.read` |
| `GET /api/photos/{kind}/{id}` | Photo | Access to the record. `verification`: admins |
| `GET /api/reports/{key}?from=&to=&property=&format=csv\|pdf` | Report | `reports.read`, financial ones also `reports.financial` |
| `GET /api/students/export` | CSV with the same filters as the list | `students.read` |
| `GET /api/accounting/datev?from=&to=` | Bookings CSV | `settings.manage` |
| `GET /api/privacy/{student\|landlord}/{id}` | Everything held about a person, as JSON | Admin |

Report keys: `occupancy`, `revenue`, `outstanding`, `overdue`, `property-performance`, `property-financials`, `landlord-summary`, `upcoming-vacancies`, `retention`, `registrations`, `applications`, `cleaning`, `cleaning-properties`, `maintenance`, `maintenance-frequency`.

File addresses answer with a redirect that names no host, so they work behind any proxy.

## Portals (private link in the address)

| Address | Returns |
| --- | --- |
| `GET /api/portal/student/{link}/documents/{id}/download` | The student's own document |
| `GET /api/portal/student/{link}/receipts/{id}` | The student's own receipt |
| `GET /api/portal/student/{link}/photos/{kind}/{id}` | A photo from their own records |
| `GET /api/portal/landlord/{link}/documents/{id}/download` | The landlord's own document |
| `GET /api/portal/landlord/{link}/photos/{kind}/{id}` | A photo of their own property |

An expired, revoked or invented link gets `401`. Someone else's record gets `404`.

## Machines

| Address | Protection |
| --- | --- |
| `GET /api/health` | None. `{"status":"ok"}`, or `503` when the database does not answer. With `Authorization: Bearer $CRON_SECRET` it also lists jobs, emails, automations and webhooks, and in production backups and configuration, and answers `503` with `"degraded"` when one of them has a problem |
| `POST /api/webhooks/resend` | Svix signature from Resend, at most five minutes old |
| `GET /pay/return` | None. Where the payment provider sends the browser; it changes nothing |
| `GET /api/cron/daily` | `Authorization: Bearer $CRON_SECRET`. Invoices, overdue rent, cleaning, expiries, ending stays, inspection reminders, payment reconciliation, retention, automations. Safe to repeat |
| `GET /api/cron/reminders` | Same secret. Call it hourly. Reminders, automations that are due, and a check that the daily jobs, backups and file storage still work. Safe to repeat |
| `POST /api/webhooks/stripe` | Stripe signature |
| `GET`, `POST /api/webhooks/whatsapp` | Meta verify token, then `X-Hub-Signature-256` |
| `POST /api/webhooks/whatsapp/twilio` | Twilio signature |
| `POST /api/verification` | `Authorization: Bearer $VERIFICATION_TOKEN`. Takes the report from `npm run verify` |
| `GET /api/files/local` | Signed, expiring address. Only used without S3 |

## Sent by the system

With `AUTOMATION_WEBHOOK_URL` and `AUTOMATION_WEBHOOK_SECRET` set, every event is posted there as `{ id, type, occurredAt, data }`, signed as HMAC-SHA256 hex in `X-Signature`. A delivery that fails is repeated, so use `id` to spot repeats. The event types are the triggers listed under Settings → Automations and in `src/modules/automation/definitions.ts`.
