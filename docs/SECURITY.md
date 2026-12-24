# Security

## Protections and their tests

| Area | How it works |
| --- | --- |
| Passwords | Argon2id. One message for every failed sign-in |
| Sessions | Random token in an HttpOnly, SameSite, Secure cookie; only its hash is stored. 7 days, extended with use. Ends on sign-out, password change and suspension |
| Private links | 32 random bytes, stored as a hash, 90 days by default, can be withdrawn at any time. Portal pages are not cached, not indexed and send no referrer |
| One-time codes | Six digits, 15 minutes, five tries, for one purpose, stored as a keyed hash |
| Permissions | Checked in every service on the server, plus a property filter on every query |
| Files | Private storage, checked by content and size, images rebuilt without camera and location data, PDFs with scripts or attachments refused, optional virus scanner that fails closed, short-lived signed addresses issued only after a permission check |
| Admin pages | Each admin page checks the role itself, not only the layout around it |
| Payments | Only a signed provider report records money. Live keys need a separate approval |
| Backups | Encrypted before they leave the runner |
| Input | Validated with a schema on the server. CSV exports neutralise formulas |
| Limits | Failed sign-ins: 30 per address and 10 per account in 15 minutes. Also reset, codes, invitations, public form and uploads |
| Browser | Content policy with a nonce for each request, no framing, HSTS over HTTPS |
| Webhooks and jobs | Signature or secret, compared in constant time, safe to repeat |
| Audit log | Who did what and when, including sign-ins, failed tries, permission changes, links, file downloads and what students do in their portal. Secrets are masked in logs, and private links are never logged |
| Monitoring | Admins are told when a daily job, backup or file storage fails. Settings → System health; `/api/health` gives details to a monitor with the secret |
| Dependencies and secrets | `npm audit` and a secret scan in CI |

Tests: `security.spec`, `authorization.test`, `sessions.test`, `auth.test`, `esign.test`, `portfolio.test`, `client-ip.test`, `privacy.test`, `platform.test`, `reports-search.test`, `online-payments.test`, `delivery.test`, `operations-health.test`, `online.spec`. Results are in [TEST_RESULTS.md](TEST_RESULTS.md).

## Fixed during the last review

- A signed-in manager could receive the data of admin settings pages (company settings, integration status, job and webhook history) although the screen said "not found". Test: `online.spec`, case in SEC.
- Production without an email or accounting provider recorded messages as sent and records as synced.

## Open points

- **No outside penetration test.** The people who wrote the code also tested it.
- Admins sign in with a password only. Two-factor sign-in was left out because the brief asked for a single step. Use long, unique passwords.
- Guessing wrongly on purpose locks an account for 15 minutes.
- A private link works for whoever has it. Signing and changing details also need the emailed code; viewing does not.
- A virus scanner is supported but none is running. Without it, PDFs are checked for scripts and attachments only, and a PDF the reader cannot take apart is only searched as text.
- The code is in a **public** GitHub repository. It holds no secrets or real data, but anyone can read it. Make it private if you do not want that.

## Privacy

See [PRIVACY_AND_GDPR.md](PRIVACY_AND_GDPR.md).
