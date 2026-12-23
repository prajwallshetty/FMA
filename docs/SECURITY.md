# Security

## Protections and their tests

| Area | How it works |
| --- | --- |
| Passwords | Argon2id. One message for every failed sign-in |
| Sessions | Random token in an HttpOnly, SameSite, Secure cookie; only its hash is stored. 7 days, extended with use. Ends on sign-out, password change and suspension |
| Private links | 32 random bytes, stored as a hash, 90 days by default, can be withdrawn at any time. Portal pages are not cached, not indexed and send no referrer |
| One-time codes | Six digits, 15 minutes, five tries, for one purpose, stored as a keyed hash |
| Permissions | Checked in every service on the server, plus a property filter on every query |
| Files | Private storage, checked by content and size, images rebuilt without camera and location data, short-lived signed addresses issued only after a permission check |
| Input | Validated with a schema on the server. CSV exports neutralise formulas |
| Limits | Failed sign-ins: 30 per address and 10 per account in 15 minutes. Also reset, codes, invitations, public form and uploads |
| Browser | Content policy with a nonce for each request, no framing, HSTS over HTTPS |
| Webhooks and jobs | Signature or secret, compared in constant time, safe to repeat |
| Audit log | Who did what and when, including sign-ins, failed tries, permission changes, links, file downloads and what students do in their portal. Secrets are masked in logs, and private links are never logged |
| Monitoring | Admins are told when a daily job fails or stops. `/api/health` gives details to a monitor with the secret |
| Dependencies and secrets | `npm audit` and a secret scan in CI |

Tests: `security.spec`, `authorization.test`, `sessions.test`, `auth.test`, `esign.test`, `portfolio.test`, `client-ip.test`, `privacy.test`, `platform.test`, `reports-search.test`. Results are in [TEST_RESULTS.md](TEST_RESULTS.md).

## Open points

- **No outside penetration test.** The people who wrote the code also tested it.
- Admins sign in with a password only. Two-factor sign-in was left out because the brief asked for a single step. Use long, unique passwords.
- Guessing wrongly on purpose locks an account for 15 minutes.
- A private link works for whoever has it. Signing and changing details also need the emailed code; viewing does not.
- No virus scan for uploads. Only images and PDFs are accepted. Images are rebuilt, PDFs are stored as sent.
- The code is in a **public** GitHub repository. It holds no secrets or real data, but anyone can read it. Make it private if you do not want that.

## GDPR

| Point | State |
| --- | --- |
| Access and portability | Built: "Download all data" on the student's edit page and the landlord's page |
| Erasure | Built: refused while a tenancy or money is open. Removes identity, contact, notes, messages, ID files and links. Keeps invoices, payments and signed agreements |
| Consent for WhatsApp | Recorded with a date. STOP withdraws it |
| Retention periods | Built, and **off until you decide**: Settings → How long personal data is kept. Separate periods for applicants, former residents, messages and internet addresses. Agree them with your lawyer |
| Processing agreements | **You sign them** with the host, database, storage, email and WhatsApp providers. Choose EU regions if your data must stay there. The deployment guide mentions a database in Singapore |
| Privacy notice and imprint | Pages and links are built. **Your lawyer writes the text**, an admin pastes it into Settings. The check SEC-12 reports it as missing until then |
| Backups | Erased data stays in backups until they expire, 35 days by default |

### What is stored, for the privacy notice

| Whose | Data | Why |
| --- | --- | --- |
| Applicants and students | Name, contact, birth date, nationality, university, emergency contact, ID copy, photo | Application and tenancy |
| Students | Room, agreement with signature evidence (time, internet address, verified email), invoices, payments, deposit | Contract and tax law |
| Students | Cleaning turns, repairs, inspections, photos of rooms | Running the house |
| Students | Messages, WhatsApp consent with its date | Contact |
| Landlords | Name, contact, bank details, tax number, properties | Contract |
| Staff | Name, email, sign-in times and internet addresses | Security |

It is passed on only to the providers you connect: host, database, file storage, email, WhatsApp, Stripe and accounting.
