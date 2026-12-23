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
| `GET /api/health` | None. `{"status":"ok"}`, or `503` when the database does not answer |
| `GET /api/cron/daily` | `Authorization: Bearer $CRON_SECRET`. Invoices, overdue rent, cleaning, expiries. Safe to repeat |
| `GET /api/cron/reminders` | Same secret. Call it hourly. Safe to repeat |
| `POST /api/webhooks/stripe` | Stripe signature |
| `GET`, `POST /api/webhooks/whatsapp` | Meta verify token, then `X-Hub-Signature-256` |
| `POST /api/webhooks/whatsapp/twilio` | Twilio signature |
| `POST /api/verification` | `Authorization: Bearer $VERIFICATION_TOKEN`. Takes the report from `npm run verify` |
| `GET /api/files/local` | Signed, expiring address. Only used without S3 |
