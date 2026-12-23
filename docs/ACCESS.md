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
4. **Sensitive actions require 6-digit Email OTP verification** (`PortalVerification`): e-signing agreements, or updating student personal details require entering a 6-digit single-use code sent to the subject's registered email address (5-attempt lockout, 15-minute expiry).
5. Links are valid for 90 days unless an admin changes that in Settings. Archiving a landlord and erasing a person switch their links off.
6. Portal pages and files are not cached or indexed and send no referrer, so the link does not leak to other sites.

## Staff Invitations & Sessions

- **First Admin**: created via `npm run bootstrap` when zero users exist.
- **Managers / Additional Admins**: invited by an Admin under Settings → Users / Managers & Permissions. Only `ADMIN` and `MANAGER` invitations can be created.
- **One sign-in step**: a correct email and password is the whole login for both roles. The former second access code was removed.
- **Sessions**: one random token in an HttpOnly, SameSite=Lax cookie (Secure in production); only its SHA-256 hash is stored. Sessions last 7 days and slide forward with use. Signing out, changing or resetting a password, or suspending a user ends them on the server.
- **Permissions**: 32 of them, in `src/lib/permissions/matrix.ts`. Admins have all. Managers start with everything except users, roles, settings, audit log, refunds and financial reports. An admin can change this for the role or for one manager; it applies on their next request. Every query is also limited to the manager's properties.
- **Limits**: 30 failed sign-ins per address and 10 per account every 15 minutes. Correct ones do not count.
