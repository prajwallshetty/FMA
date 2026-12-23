# Student Accommodation Management System — Architecture

Audience: engineers building and operating this system, and the product owner reviewing its assumptions.

Contents: [1 System](#1-system-architecture) · [2 ERD](#2-entity-relationship-diagram) · [3 Permissions](#3-role-and-permission-matrix) · [4 Routes](#4-route-structure) · [5 Modules](#5-module-dependency-map) · [6 Integrations](#6-integration-architecture) · [7 Milestones](#7-milestone-plan) · [8 Threat model](#8-security-threat-model) · [9 Trade-offs](#9-architectural-trade-offs) · [10 Open questions](#10-missing-requirements-and-assumptions)

## 1. System architecture

```mermaid
flowchart TB
  subgraph Clients
    A[Admin / Staff back office] --- L[Landlord portal] --- S[Student portal] --- C[Cleaner mobile UI]
  end
  subgraph Vercel["Next.js 16 on Vercel"]
    P[proxy.ts: CSP nonce, cookie gate]
    R[Server Components: read]
    SA[Server Actions: write]
    RH[Route Handlers: webhooks, cron, uploads, downloads, exports]
    SVC["modules/* services: all business rules, take an Actor"]
    AZ["lib/permissions: can() + scope filters"]
    INT["lib/integrations: adapter per provider (live | sandbox)"]
  end
  DB[(PostgreSQL)]
  S3[(S3 / local dev disk)]
  EXT[Stripe, DocuSign, Resend, Twilio, Xero, DATEV, Maps, Zapier/Make, Cleaning API]
  CRON[Vercel Cron]
  Clients --> P --> R & SA & RH
  R & SA & RH --> SVC --> AZ
  SVC --> DB
  SVC --> INT --> EXT
  SVC --> S3
  EXT -- signed webhooks --> RH
  CRON -- CRON_SECRET --> RH
```

Rules that keep this maintainable:

- **One way in.** Pages and actions never query Prisma for domain data directly; they call `modules/<x>/service.ts`, passing an `Actor` resolved server-side from the session. Authorization and scoping live there, so a new caller cannot forget them.
- **Database constraints are the last line of defence.** Overbooking, duplicate invoices and duplicate payments are prevented by Postgres constraints, not by application checks that race.
- **Derived values are computed, not stored.** Available beds and occupancy come from allocations, so they cannot drift.
- **External effects are idempotent.** Webhooks dedupe on `(provider, eventId)`, invoices on `(rentScheduleId, periodStart)`, notifications on `(userId, channel, dedupeKey)`, jobs on `(job, periodKey)`.

## 2. Entity relationship diagram

All 30 required entities exist. Added beyond the brief: `Invitation`, `RolePermission`, `Session`, `AuthToken`, `StaffPropertyAssignment`, `DocumentVersion`, `MaintenanceEvent`, `RateLimitBucket`, `JobRun`. Each is needed by a stated requirement (permissions, sessions, password reset, staff scoping, document versions, maintenance history, shared rate limiting, idempotent jobs).

```mermaid
erDiagram
  User ||--o{ UserRole : has
  Role ||--o{ UserRole : grants
  Role ||--o{ RolePermission : includes
  Permission ||--o{ RolePermission : in
  User ||--o{ Session : owns
  User ||--o{ AuthToken : owns
  User ||--o| Student : "is"
  User ||--o| Landlord : "is"
  User ||--o{ StaffPropertyAssignment : manages
  Landlord ||--o{ Property : owns
  Property ||--o{ StaffPropertyAssignment : "staffed by"
  Property ||--o{ PropertyImage : has
  Property ||--o{ Room : contains
  Room ||--o{ Bed : contains
  Student ||--o{ StudentApplication : submits
  Property ||--o{ StudentApplication : receives
  StudentApplication ||--o{ RoomAllocation : "results in"
  Student ||--o{ RoomAllocation : holds
  Bed ||--o{ RoomAllocation : "allocated by"
  RoomAllocation ||--|| RentalAgreement : "governed by"
  RentalAgreement ||--o{ Contract : "signed through"
  RentalAgreement ||--o| RentSchedule : bills
  RentSchedule ||--o{ Invoice : generates
  Student ||--o{ Invoice : owes
  Invoice ||--o{ PaymentTransaction : attempts
  Invoice ||--o{ Payment : settles
  PaymentTransaction ||--o| Payment : confirms
  Property ||--o{ CleaningTask : needs
  Room ||--o{ CleaningTask : targets
  User ||--o{ CleaningTask : "assigned"
  CleaningTask ||--o{ CleaningChecklist : lists
  CleaningTask ||--o{ CleaningPhoto : evidences
  Property ||--o{ MaintenanceRequest : raises
  MaintenanceRequest ||--o{ MaintenanceAssignment : "assigned to"
  MaintenanceRequest ||--o{ MaintenancePhoto : evidences
  MaintenanceRequest ||--o{ MaintenanceEvent : history
  Document ||--|{ DocumentVersion : versions
  Student ||--o{ Document : about
  Landlord ||--o{ Document : about
  Property ||--o{ Document : about
  Contract ||--o{ Document : about
  User ||--o{ Notification : receives
  User ||--o{ AuditLog : performs
```

Stand-alone tables: `IntegrationConfiguration`, `WebhookEvent`, `SystemSetting`, `RateLimitBucket`, `JobRun`. Column-level detail is in [prisma/schema.prisma](../prisma/schema.prisma).

Constraints Prisma cannot express are hand-written in the first migration:

| Risk | Mechanism |
| --- | --- |
| Double-booking a bed | `EXCLUDE USING gist (bedId WITH =, daterange(startDate, endDate) WITH &&) WHERE status IN ('RESERVED','ACTIVE')`. Writers first queue on an advisory lock, because racing exclusion checks otherwise deadlock until every request times out |
| Student in two beds at once | Same exclusion on `studentId` |
| Negative or over-refunded money | `CHECK` on invoice and payment amounts |
| Duplicate invoice numbers under concurrency | Postgres sequences |

## 3. Role and permission matrix

`●` all records · `◐` scoped to assigned or owned records · `–` none. Stored in `Permission`/`RolePermission`, seeded from [src/lib/permissions/matrix.ts](../src/lib/permissions/matrix.ts), editable by Admin. Scoping is enforced in code and is not editable.

| Capability | Admin | Staff | Landlord | Student | Cleaner |
| --- | --- | --- | --- | --- | --- |
| Dashboard | ● | ◐ assigned properties | ◐ owned properties | ◐ self | ◐ own tasks |
| Users, roles, permissions | ● | – | – | – | – |
| System settings, integrations | ● | – | – | – | – |
| Audit log | ● | – | – | – | – |
| Students: read | ● | ◐ linked to assigned properties | – | ◐ self | – |
| Students: write | ● | ◐ | – | ◐ own profile | – |
| Applications: review | ● | ◐ | – | – | – |
| Applications: create, track | ● | ● | – | ◐ self | – |
| Properties, rooms, beds: read | ● | ◐ | ◐ read-only | listed only | ◐ via tasks |
| Properties, rooms, beds: write | ● | ◐ | – | – | – |
| Landlords: read and write | ● | read (assigned properties) | ◐ self | – | – |
| Allocations | ● | ◐ | occupancy counts only | ◐ self | – |
| Rental agreements | ● | ◐ | ◐ student identity masked | ◐ self | – |
| Contracts: send, cancel | ● | ◐ | – | sign own | – |
| Invoices, payments: read | ● | ◐ | aggregates only | ◐ self | – |
| Record payment manually | ● | ◐ | – | – | – |
| Refund | ● | – | – | – | – |
| Pay online | – | – | – | ◐ self | – |
| Financial reports | ● | ◐ operational, no revenue totals across properties | ◐ owned properties | – | – |
| Cleaning tasks | ● | ◐ | – | – | ◐ assigned |
| Maintenance: create | ● | ◐ | – | ◐ own room | – |
| Maintenance: manage | ● | ◐ | read and progress | track own | – |
| Documents | ● | ◐ | ◐ property and landlord docs | ◐ own | – |
| Notifications | ● | own | own | own | own |

## 4. Route structure

Admin and Staff use the same screens with different data scope, so instead of duplicating every page the back office lives under one dynamic segment, `src/app/(backoffice)/[area]`, where `area` is `admin` or `staff`. URLs remain `/admin/...` and `/staff/...` as briefed; the layout returns 404 unless the session's role matches the area.

```text
/login /invite /admin-access /forgot-password /reset-password     (no public sign-up)

/account  (all roles)   /bo/*  (resolves a shared link to the viewer's area)

/admin|staff/  dashboard  search
               students[/new|/:id]         applications[/:id]
               properties[/new|/:id|/:id/edit]   rooms
               landlords[/new|/:id]        allocations[/new|/:id]
               contracts[/:id]             rent   payments
               cleaning[/new|/:id]         maintenance[/new|/:id]
               documents  reports  notifications
/admin/settings[/users|/invitations|/roles|/integrations|/audit]   (404 for staff)

/landlord/     dashboard properties[/:id] agreements finance maintenance documents notifications
/student/      dashboard profile accommodation[/:id] applications[/new|/:id] agreement
               payments[/:id] maintenance[/new|/:id] documents notifications
/cleaner/      tasks[/:id] history notifications
/sandbox/      checkout/:id  sign/:id     (sandbox adapters only; 404 in live mode)

/api/health  /api/cron/daily  /api/webhooks/{stripe,docusign,cleaning}
/api/documents/:id/download  /api/photos/:kind/:id  /api/payments/:id/receipt
/api/reports/:key  /api/accounting/datev  /api/files/local
```

## 5. Module dependency map

Arrows mean "depends on". There are no cycles: workflow steps that cross modules go through the lower-level module's service.

```mermaid
flowchart LR
  applications --> students & properties & notifications
  allocations --> applications & rooms & contracts
  rooms --> properties
  properties --> landlords
  contracts --> documents & rent & notifications
  rent --> payments & notifications
  payments --> documents & notifications
  cleaning --> properties & notifications
  maintenance --> properties & notifications
  reports --> rent & properties & cleaning & maintenance
  dashboards --> reports
  notifications --> users
  documents --> users
  all["every module"] -.-> lib["lib: auth, permissions, audit, database, storage, integrations"]
```

## 6. Integration architecture

Each integration is an interface in `src/lib/integrations/<name>` with a **live** adapter and a **sandbox** adapter. `getX()` picks live only if every required environment variable is present. The Settings → Integrations page shows the active mode, and every sandbox surface is labelled on screen.

| Provider | Direction | Sandbox behaviour |
| --- | --- | --- |
| Stripe | Checkout session out; signed webhook in | Local labelled checkout page sends an HMAC-signed webhook through the same `/api/webhooks/stripe` pipeline |
| DocuSign | Envelope out; HMAC webhook in; signed PDF fetched | Local labelled signing page; same pipeline; stamps the PDF |
| Resend, Microsoft 365 | Email out | Appended to `.data/sandbox-mail.log` |
| Twilio WhatsApp | Message out | Appended to the sandbox log |
| Xero, DATEV | Invoice and payment export | Xero: records what would sync. DATEV is a CSV export in both modes |
| Google Maps | Embed in browser | Address and a directions link, no embed |
| Cleaning API | Task pushed out; status webhook in | Logs the push |
| Zapier, Make | Signed outbound event webhooks | Logs the event |
| AWS S3 | Presigned GET; server-side PUT | Local `.data/uploads` with HMAC-signed, expiring URLs |

All calls are server-side and use a shared `withRetry` (exponential backoff on network errors, 429 and 5xx), redacting logs, and `WebhookEvent` records for inbound events.

Sandbox adapters fail closed: in a production build they refuse checkouts, envelopes and webhooks unless `ALLOW_SANDBOX=true`.

**Status:** live adapters are written against provider documentation but have not been run against real accounts, because no credentials exist yet. See [INTEGRATIONS.md](INTEGRATIONS.md).

## 7. Milestone plan

Phases follow section 16 of the brief. Progress is tracked in [CHECKLIST.md](CHECKLIST.md); a module is ticked only after its tests pass.

1. Architecture (this document)
2. Foundation: Next.js, Prisma, Postgres, auth
3. Users, roles, dashboards, protected routes
4. Students, properties, rooms, landlords, allocation
5. Rent, invoices, payments, Stripe, financial reports
6. Cleaning, maintenance
7. Documents, contracts, DocuSign, email, WhatsApp, Maps, accounting
8. Notifications, scheduled jobs, analytics, reports
9. Security review, permission, integration and end-to-end tests
10. CI/CD, deployment configuration, staging runbook

## 8. Security threat model

| Threat | Example | Mitigation |
| --- | --- | --- |
| IDOR | Student edits a URL to view another invoice | Every read and write filters through `lib/permissions/scope.ts`; out-of-scope rows return 404 |
| Cross-landlord access | Landlord requests another property | `propertyScope` filters by the session's landlord; covered by isolation tests |
| Privilege escalation | Forged role or owner ID in a form | Role, user and ownership come from the session only; Zod schemas do not accept them |
| Payment fraud | Visiting the success URL without paying | The redirect only displays status; only a verified webhook writes a `Payment` |
| Webhook replay or forgery | Re-sent or fake Stripe event | Signature and timestamp checks; unique `(provider, eventId)`; settlement in a row-locked transaction |
| Double spend or race | Two webhooks at once | `SELECT ... FOR UPDATE` on the invoice; `Payment.transactionId` is unique |
| Overbooking race | Two staff allocate one bed | Advisory lock, then exclusion constraint; the loser gets a clear error |
| Simulated money in production | A missing Stripe key silently selects the sandbox | Sandbox adapters refuse to run in production unless `ALLOW_SANDBOX=true`; set only on staging |
| Credential stuffing | Repeated logins | Postgres-backed rate limit by IP and account; generic error messages; Argon2id |
| Session theft | XSS or stolen cookie | httpOnly, Secure, SameSite=Lax cookie; only a SHA-256 of the token stored; revoked on password change and deactivation |
| CSRF | Cross-site POST | Every state change is a Server Action (Origin checked by Next.js) or a signature-verified webhook; route handlers are otherwise GET only; SameSite cookie |
| XSS | Script in a maintenance description | React escaping, nonce CSP, `nosniff`; user files download as attachments |
| Malicious upload | HTML named `.pdf` | Allowlist, magic-byte sniffing, size limit, random storage keys |
| Document leakage | Guessing a file URL | Authorization runs before any URL is issued; URLs are signed and expire in 5 minutes |
| Secret leakage | Key in logs or the client | Server-only env module, logger redaction; no secrets in `NEXT_PUBLIC_*` |
| Enumeration | "Email not found" | Identical responses on login and forgot-password; no public sign-up |
| Stolen admin password | Attacker knows an admin's password | Sign-in is rate limited per IP and account, passwords are Argon2id hashed, sessions are revocable, and admin actions are audited. Use a long unique password |
| Invitation abuse | Reused, forwarded or guessed links | 256-bit tokens stored as SHA-256; single use with a conditional update; expiry; revocation and resend kill old links; role and account bound at invite time |
| CSV formula injection | `=HYPERLINK(...)` in a name | Exported cells are prefixed when they start with a formula trigger |
| Cron abuse | Public trigger of billing | Bearer `CRON_SECRET`, compared in constant time; jobs are idempotent |

## 9. Architectural trade-offs

- **Single-tenant now, with a path to multi-tenant.** The brief asks for tenant isolation only *if* multi-tenancy is built. A half-enforced `organizationId` is worse than none. Because all access already passes through `scope.ts`, adding tenancy later means an `Organization` table, a column on root entities, and one change to the scope functions plus a Row Level Security policy.
- **Next.js for the whole backend** rather than a separate API. This is simple to deploy, but long-running work is limited by serverless timeouts, so batch jobs are small and resumable. Heavy future work would need a queue.
- **Postgres-backed rate limits and notification outbox** instead of Redis and a queue. Fewer services and transactional with the data; throughput is lower, which is acceptable at this scale.
- **Vercel Cron** instead of a job runner. Jobs are idempotent and catch up, so missed runs are recovered. Vercel Hobby only allows daily crons, which the configured schedule respects.
- **Uploads pass through Server Actions** to validate content, not directly to S3. On Vercel this caps files at about 4 MB. Direct presigned uploads would raise the limit but move validation to a post-upload step.
- **`cacheComponents` is off.** Every screen is per-user and the nonce CSP requires dynamic rendering.
- **Argon2id via `@node-rs/argon2`** because it has prebuilt binaries and no build step.

Accounts, invitations and sessions are described in [ACCESS.md](ACCESS.md).

## 10. Missing requirements and assumptions

The reference image in the brief was not attached, so this design comes from the written specification only. Where the brief is silent, the system avoids inventing business rules. The items below need a decision; those marked *configurable* can be changed in Settings.

| # | Question | Current behaviour |
| --- | --- | --- |
| 1 | Which currency and time zone? | EUR, Europe/Berlin, inferred from DATEV. *Configurable* |
| 2 | Is rent prorated for partial months? | No. A full month is charged for every month the agreement touches |
| 3 | Late fees? | None. Overdue means outstanding after the due date |
| 4 | Security deposits? | Recorded on the agreement; no invoice is generated |
| 5 | Which day is rent due? | 1st of the month. *Configurable* |
| 6 | How long before a contract offer expires? | 14 days. *Configurable* |
| 7 | Are technicians system users? | No; five roles were specified, so a technician is a name and phone number |
| 8 | When may landlords see student identity? | Never. "Explicitly authorized" has no defined mechanism, so it is masked. Landlords therefore see agreement terms, but not the PDF, which names the student |
| 9 | Who pays Stripe fees, and are landlord payouts in scope? | Out of scope. Landlord figures are gross rent collected |
| 10 | Does overdue rent have consequences beyond reminders? | Reminders at 1, 7 and 14 days. No escalation |
| 11 | Must invoice numbers be gapless for German tax rules? | Sequences can leave gaps after a rollback. Check with the accountant |
| 12 | GDPR retention and erasure policy? | Not defined; soft deletion only, so a policy is needed before go-live |
| 13 | Refund policy? | Admin only, full refund of a payment |
| 14 | LiteLog API? | No public specification was available, so a generic HTTP adapter is provided |
| 15 | Which legal text goes in the rental agreement? | A plain placeholder template, editable in Settings. **It needs legal review before use** |
