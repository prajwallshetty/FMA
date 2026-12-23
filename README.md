# Find Me Accommodation — Accommodation Management Platform (FMA V2)

Full-stack student accommodation & landlord management platform built with Next.js 16 (App Router), TypeScript, Tailwind CSS, Prisma 7, and PostgreSQL.

## Core Architecture

- **Two Authenticated Staff Roles Only**: `ADMIN` and `MANAGER` (managed via invite links at `/invite`; a correct email and password is the whole sign-in). Admin configures role defaults and per-manager `ManagerPermissions`.
- **Unique Link Access System (No Student/Landlord Passwords)**:
  - Students access their personal portal at `/student/[token]`
  - Landlords access their portfolio portal at `/landlord/[token]`
  - CSPRNG tokens are stored only as SHA-256 digests (`AccessToken`) with expiry, revocation, regeneration, strict subject isolation, and 6-digit Email OTP verification (`PortalVerification`) for sensitive actions (e-signing contracts, profile updates).
- **Public Student Application (`/apply`)**: Dynamic Admin-configured fields & required toggles, document upload, email deduplication, and full application-to-active workflow.
- **Complete Operations**: Properties/Rooms/Beds (with DB double-booking exclusion constraints), manual & partial rent payments, PDF receipts, security deposit tracking/deductions/refunds, student-assigned recurring & ad-hoc cleaning schedules, maintenance tracking (`REPORTED -> REVIEWED -> IN_PROGRESS -> RESOLVED -> CLOSED`), customizable document templates with internal OTP-verified e-signatures & audit certificate PDFs, and check-in/check-out inspections.

## Local Development

```bash
npm ci
cp .env.example .env
npm run dev          # starts local embedded PostgreSQL, migrates, seeds, and starts Next.js
```

## Verification Commands

```bash
npm run typecheck    # Next typegen + tsc --noEmit
npm run lint         # ESLint
npm test             # Vitest unit & integration suite against embedded PostgreSQL
npm run build        # Production Next.js build
npm run test:e2e     # Playwright browser E2E suite against production build
npm run verify       # Everything above plus phone, accessibility and performance checks (see scripts/verify/run.ts)
```

## Documents

Start with [docs/GATES.md](docs/GATES.md): what is ready, what is not, and why. The full list is in [docs/README.md](docs/README.md).
