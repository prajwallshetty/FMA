# Development checklist

Status against the brief. "Sandbox" means working through a labelled simulated adapter.

## Phases

- [x] 1. Architecture and planning
- [x] 2. Project foundation
- [x] 3. Users, roles, dashboards, protected routes
- [x] 4. Students, properties, rooms, landlords, allocation
- [x] 5. Rent, invoices, payments, financial reports (Stripe in sandbox)
- [x] 6. Cleaning and maintenance
- [x] 7. Documents, contracts, integrations (all in sandbox)
- [x] 8. Notifications, scheduled jobs, analytics, reports
- [x] 9. Security review and testing, excluding load testing and an independent penetration test
- [ ] 10. Deployment: configuration and runbook written; **nothing deployed**

## Definition of done

| Criterion | Status |
| --- | --- |
| All five roles can authenticate | Done, browser tested |
| Role-specific dashboards work | Done, browser tested |
| Permissions enforced server-side | Done, integration tested |
| Students submit and track applications | Done, browser tested |
| Staff manage students and properties | Done |
| Rooms and beds allocated without overbooking | Done, enforced by the database and stress tested |
| Landlords view only their own information | Done, integration and browser tested |
| Rent and invoices generated | Done, idempotency tested |
| Payments recorded and verified | Sandbox, plus manual payments |
| Cleaning tasks assigned and completed | Done, browser tested at phone width |
| Maintenance submitted and resolved | Done, browser tested |
| Documents uploaded and securely accessed | Done, on local storage; S3 not exercised |
| Contracts generated and signed | Sandbox |
| Notifications through configured providers | In-app done; email and WhatsApp sandbox |
| Reports show database information | Done |
| Integrations working or documented as sandbox | Sandbox; see [INTEGRATIONS.md](INTEGRATIONS.md) |
| Automated tests pass | Done |
| Security checks pass | Self-review and dependency audit done; no independent test |
| Responsive | Done, spot-checked at phone and desktop widths |
| Deployable | Production build passes; deployment itself not attempted |

## Access and Neon (2026-11-03)

- [x] Public sign-up removed; every account is created by invitation
- [x] Invitations: hashed single-use tokens, expiry setting, resend, revoke, delivery failures shown, duplicates blocked
- [x] Single password sign-in for every role; the former Admin Access Code step was removed
- [x] User Management: invitations, suspend, reactivate, revoke sessions, roles, property assignment
- [x] Neon: schema migrated (structure identical to local), app verified over the pooler
- [ ] Neon: data transfer, waiting on the decision about which local records move
- [ ] Neon: first admin, run `bootstrap` (you enter the password)
- [ ] Email provider credentials, so invitations reach people

## Messaging and reminders (2026-12-05)

- [x] Student register and profile with eight sections and a secure access link
- [x] WhatsApp layer with provider adapters, test mode, delivery tracking, failed-message handling and an audit record per message
- [x] Reminder rules for rent, cleaning, heater and electricity, check-in, check-out, agreements and documents, each editable by an admin
- [x] Student cleaning schedule with missed-turn alerts to managers
- [x] Notification centre: history, upcoming, manual send, templates, retry
- [ ] A WhatsApp Business account, approved templates and credentials, then switch test mode off
- [ ] Call `/api/cron/reminders` every hour (see MESSAGING.md); the daily job alone sends at most once a day

## Known gaps

- Live providers are unverified. WhatsApp also needs approved templates, and DATEV output is simplified.
- Multi-tenancy is designed for, not built.
- CSV and PDF export exist on reports, not on every table.
- No load or performance testing has been run.
- Reports load rows into memory, which suits the expected scale but not very large portfolios.
- Rental agreement PDFs are English-only placeholders.
- The interface is English-only.
