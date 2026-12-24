# Find Me Accommodation (FMA V2) — System Architecture

Audience: engineers maintaining and operating this platform.

## 1. System Architecture

- **Framework**: Next.js 16 App Router (`src/app/`), React 19, Tailwind CSS v4, shadcn/ui, Lucide Icons, `pdf-lib`.
- **Database**: PostgreSQL with Prisma 7 (`prisma/schema.prisma`), including database-level GIST exclusion constraints preventing overlapping bed/student room allocations (`allocation_no_bed_overlap`, `allocation_no_student_overlap`) and atomic PostgreSQL sequences (`invoice_number_seq`, `receipt_number_seq`, `agreement_number_seq`, `contract_number_seq`).
- **Two Authenticated Roles Only (`RoleName = ADMIN | MANAGER`)**:
  - Admins and Managers authenticate via `/login` (Argon2id passwords, HTTP-only session cookies, and per-IP/per-account rate limiting).
  - Back-office routes live under `/[area]/*` (`area = admin | manager`), gated in `src/proxy.ts` and enforced in every server service via `assertCan(actor, permission)` and row-level scope helpers (`src/lib/permissions/scope.ts`).
  - Per-manager overrides (`ManagerPermissions`) combine with role defaults (`RolePermission`) cleanly in `loadActor`.
- **Unique Link Access System (Passwordless Student & Landlord Portals)**:
  - Students (`/student/[token]`) and Landlords (`/landlord/[token]`) do not have password accounts or login credentials.
  - Tokens are 32 CSPRNG bytes (`newToken()`), stored exclusively as SHA-256 hashes (`AccessToken.tokenHash`), scoped to one `AccessSubjectType` and subject ID, and support expiry, revocation, regeneration, and access logging.
  - Sensitive portal actions (contract e-signatures and student profile updates) require single-use 6-digit Email OTP verification (`PortalVerification`).

## 2. Core Modules (`src/modules/`)

- `access/`: CSPRNG access link lifecycle (`generate`, `resend`, `revoke`, `regenerate`), `inspectAccessToken`, and 6-digit OTP verification (`sendPortalVerificationCode`, `verifyAndConsumePortalCode`).
- `applications/`: Public `/apply` submission (dynamic Admin-configured field rules, email deduplication, file upload) + staff review workflow (`SUBMITTED -> UNDER_REVIEW -> APPROVED / REJECTED / ADDITIONAL_INFO_REQUIRED -> ROOM_ALLOCATED -> AGREEMENT_SENT -> SIGNED -> MOVE_IN_READY -> ACTIVE`).
- `properties/`: Property hierarchy (`Property -> Room -> Bed`), rent & deposit metadata, `RoomStatus` (`AVAILABLE`, `RESERVED`, `OCCUPIED`, `MAINTENANCE`, `UNAVAILABLE`), and bed availability checks.
- `landlords/`: Landlord records with bank/payment fields (`bankName`, `bankAccountHolder`, `bankIban`, `bankBic`, `paymentNotes`), assigned properties, and portal access controls.
- `allocations/`: Room allocation with overlap exclusion checks, automatic `RentalAgreement`, `Deposit`, and draft `Contract` creation, and room status synchronization.
- `contracts/` & `documents/`: Reusable `DocumentTemplate` placeholder rendering (`{{student_name}}`, `{{reference}}`, etc.), internal verified e-signatures (`Signature`), FMA company seal + audit certificate PDF page generation (`src/lib/pdf.ts`), and versioned storage.
- `rent/`: Monthly billing schedules, idempotent invoice generation, manual & partial payment recording, PDF receipts, security deposit collection & deductions/refunds, overdue tracking, refunds, and accounting exports.
- `cleaning/`: Student-assigned cleaning via recurring `CleaningSchedule` and `CleaningTask` (`SCHEDULED -> ASSIGNED -> COMPLETED -> VERIFIED / MISSED`), inspection photo uploads, and missed cleaning reasons.
- `maintenance/`: Maintenance workflow (`REPORTED -> REVIEWED -> IN_PROGRESS -> RESOLVED -> CLOSED`), student portal submission with photos, responsibility assignment, resolution photos, and private/public timeline notes.
- `checkin/`: Move-in `CheckIn` (inventory, room condition, deposit/agreement checks, student portal acknowledgement) and move-out `CheckOut` (inspection, damage deduction, cleaning verification, deposit settlement, and automatic `RoomStatus` reset).
- `automation/`: events written with the change they report, rules, and a worker that runs them once each (`engine.ts`). See [DATABASE.md](DATABASE.md).
- `inspections/`, `operations/`: planned room inspections, and read-only figures per property.
- `portal/todo.ts`: the student's open items and calendar, worked out from the records and stored nowhere.
- `privacy/`: export, erasure and retention. `monitoring/`: details for `/api/health`.
- `reports/` & `jobs/`: Clickable Admin dashboard KPIs, Today's Activities queue, CSV/PDF reports (formula-injection protected), and idempotent daily background jobs (`JobRun`).

## 3. Security Controls

- Dynamic CSP headers with per-request nonces, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`.
- All tokens (`Session`, `Invitation`, `AuthToken`, `AccessToken`, `PortalVerification`) stored only as SHA-256 hashes.
- Every uploaded image is rebuilt with `sharp` (`src/lib/uploads.ts`): upright, at most 2,000 px, without metadata. The browser shrinks it first (`src/lib/shrink-photo.ts`).
- Redirects never name a host (`redirectTo` in `src/lib/route.ts`), because behind a proxy the server does not know its public address.
- Magic-byte file validation (`sniffFile`) + HMAC-signed short-lived local/S3 download & photo URLs.
- Strict cross-portal & cross-manager row-level scoping; students and landlords cannot access any other record or admin routes.
