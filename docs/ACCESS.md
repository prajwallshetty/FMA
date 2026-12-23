# Accounts, invitations and admin access

Audience: engineers maintaining sign-in, and the admin who runs the system.

## Who can get in

- **There is no public sign-up.** `/register` and `/verify-email` were removed.
- The **first admin** is created with `npm run bootstrap`, which only works on a database with no users. With `-- --invite` it prints a one-time, 24-hour setup link instead of asking for a password.
- **Everyone else is invited.** Admins can invite any role, including other admins. Staff can invite students only, using Register student. Landlords and cleaners cannot invite anyone.
- **A correct email and password is the whole sign-in**, for admins and managers alike. There is no second code.

## Invitation lifecycle

1. The inviter enters a name, an email and, for admins, a role. In one transaction the system creates:
   - the account, with no password
   - the role
   - the profile: student record, landlord profile, or staff property assignments
   - an `Invitation` row
2. The token is 32 random bytes. Only its SHA-256 is stored, and the link is `/invite?token=...`.
3. The email is sent after the transaction commits. If sending fails, the invitation becomes **Failed** and the error is shown to the admin.
4. Opening the link only *displays* the invitation. Email scanners that prefetch links therefore cannot use it up.
5. Submitting a password accepts it. A conditional update makes the link single-use, even if submitted twice at once. The email and role come from the invitation, never from the form. The person is then signed in and sent to their dashboard.
6. **Resend** issues a new token and expiry, so earlier links stop working. **Revoke** kills the link, deactivates the account and ends its sessions. Resending a revoked invitation reactivates the account.
7. Statuses: Pending, Accepted, Expired, Revoked, Failed. Expired is calculated from the expiry date and also written by the daily job. The expiry period is set in Settings, 7 days by default.

"Forgot password" only works for accounts that have accepted their invitation. Otherwise it would bypass expiry and revocation.

## Sessions

- A sign-in creates one random token in an HttpOnly, SameSite=Lax cookie (Secure in production). Only its SHA-256 hash is stored, so a database leak cannot be replayed.
- Sessions last 7 days and slide forward while the person keeps using the app. Signing out, changing a password, suspending a user or revoking sessions deletes them on the server.
- Sign-in is rate limited per IP and per account. A signed-in visitor who opens `/login` or `/` goes straight to their dashboard.
- Every page, server action and API route re-checks the session and the person's role. The proxy redirect is only a convenience.

## Change record

| Change | Where |
| --- | --- |
| New `Invitation` table and `InvitationStatus` enum | Migration `20261103102755_invitations_and_admin_access` |
| `Session.accessVerifiedAt`, `Session.accessCodeKey` (nullable) | Same migration |
| Existing unused invite tokens copied into `Invitation`, keeping their hashes so old links still work | Same migration, data section |
| `AuthToken` now only used for password reset. `INVITE` and `EMAIL_VERIFICATION` values kept so nothing is dropped | `src/modules/auth/service.ts` |
| Session lifecycle moved into a testable module | `src/lib/auth/resolve.ts`, `src/lib/auth/session.ts` |
| Invitations | `src/modules/invitations`, `/invite`, Settings → Invitations, record pages |
| Revoke sessions; Suspend wording | `src/modules/users`, Settings → Users |
| New variable `DATABASE_URL_UNPOOLED` | `.env.example` |
| Prisma CLI uses the direct URL; the app uses the pooled URL with full TLS verification and channel binding | `prisma.config.ts`, `src/lib/database/client.ts` |

Both migrations are additive. No table, column or row was removed.
