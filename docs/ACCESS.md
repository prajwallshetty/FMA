# Accounts, Invitations, and Unique Access Links (FMA V2)

Audience: engineers maintaining authentication & portal access, and the Admin operating the system.

## Two Authenticated Roles Only

- **Admin (`ADMIN`)**: Full system control, manager onboarding/permissions, role permissions, settings, reports, audit logs, and full operations.
- **Manager (`MANAGER`)**: Operations dashboard, assigned properties, rooms/beds, students, applications, agreements, rent/deposits, student cleaning schedules/tasks, maintenance, and check-in/check-out—bounded by role permissions and per-manager overrides (`ManagerPermissions`).
- **There is no public sign-up.** `/register`, `/verify-email`, `/staff/*`, and `/cleaner/*` are removed.
- Students and Landlords **do not have traditional login accounts**. They access their personal dashboards strictly via CSPRNG unique portal links (`/student/[token]` and `/landlord/[token]`).

## Unique Portal Access Links (`/student/[token]` & `/landlord/[token]`)

1. Generated using 32 random bytes (`newToken()`); only the SHA-256 digest (`AccessToken.tokenHash`) is stored in PostgreSQL.
2. Each token is strictly bound to one `subjectType` (`STUDENT` or `LANDLORD`) and one subject record (`studentId` or `landlordId`), enforcing strict data isolation.
3. Admins and permitted Managers can generate, copy (shown once at generation), resend by email, revoke, or regenerate links. Regenerating a link immediately revokes all earlier active links for that subject.
4. **Sensitive actions require 6-digit Email OTP verification** (`PortalVerification`): e-signing agreements, downloading/signing contracts, or updating student personal details require entering a 6-digit single-use code sent to the subject's registered email address (5-attempt lockout, 15-minute expiry).

## Staff Invitations & Sessions

- **First Admin**: created via `npm run bootstrap` when zero users exist.
- **Managers / Additional Admins**: invited by an Admin under Settings → Users / Managers & Permissions. Only `ADMIN` and `MANAGER` invitations can be created.
- **One sign-in step**: a correct email and password is the whole login for both roles. The former second access code was removed.
- **Sessions**: one random token in an HttpOnly, SameSite=Lax cookie (Secure in production); only its SHA-256 hash is stored. Sessions last 7 days and slide forward with use. Signing out, changing or resetting a password, or suspending a user ends them on the server.
- **Limits**: 30 sign-in attempts per IP and 10 per account every 15 minutes.
