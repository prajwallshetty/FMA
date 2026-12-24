# Audit and backlog

State of the system after the "complete development and product maturity" work. It replaces guesses with one list: what is finished, what is partly there, what is missing and in which order it should be done. [AUDIT.md](AUDIT.md) holds the older audit of the code this project started from.

## A. Finished

Built, with server checks, permissions, error handling, phone layout and automated tests that ran. The case numbers are those in Settings → System verification.

| Module | Cases |
| --- | --- |
| Sign-in, roles, managers' scope | AUTH, ADM, MGR |
| Student and landlord private links | STU-01 to 05, LLD |
| Applications, properties, rooms, allocation | APP, PRP, ALO |
| Rent, payments, deposits, refunds | RNT, PAY-01 to 04 |
| **New:** card payment of rent and deposits, refunds and disputes (test mode) | PAY-06 to 12 |
| **New:** decline, reissue, landlord signature off | SIG-08 to 10 |
| **New:** email delivery reports, property announcements with email copy | DEP-15, WA |
| **New:** upload safety, restriction of processing, admin page guards | DOC, SEC-13 to 15 |
| **New:** encrypted backups that fail when they cannot run, and backup alerts | BKP-06 to 08 |
| **New:** system health page, error records, configuration check | DEP-13, DEP-14 |
| Cleaning by students | CLN |
| Maintenance | MNT |
| Agreements, signing, documents | DOC, SIG-01 to 06, PDF-01 and 02 |
| Check-in and check-out | CIN, COT |
| **New:** automation engine | AUT |
| **New:** student to-do list and calendar | STU-06 and 07 |
| **New:** room inspections | INS |
| **New:** property operations centre | OPS |
| **New:** five more reports: vacancies, retention, property financials, cleaning by property, maintenance frequency | REP |
| **New:** search across people, rooms, agreements, payments and repairs | SRC |
| **New:** retention periods, legal pages, fuller audit log | SEC |
| **New:** smaller photos without location data | DOC |
| **New:** monitoring and alerts to admins | DEP |

## B. Partly there

| What | What is missing |
| --- | --- |
| WhatsApp | Everything works with the mock provider. No message has reached a real phone |
| Card payments, email, file storage, Xero, virus scanner | Written and tested in simulation only |
| Backups | Backup, restore and comparison work. **No backup of a live system runs**, because the secrets are not set |
| Staging and production | Steps, checks and approval are written down. No site exists |
| Agreements | Technically complete. The wording is placeholder text |

## C. Missing

| What | Why |
| --- | --- |
| German interface | Not asked for yet. Likely needed for landlords |
| Two-factor sign-in for admins | Left out because one-step sign-in was asked for |
| Expiry dates on uploaded papers, such as a passport or enrolment certificate | Not in the brief's data |
| Rent for part months | Whole months are charged. Needs a decision |

## D. Improvements found and made in this round

| Finding | Result |
| --- | --- |
| Behind a hosting provider's proxy, photos, PDFs and links in emails led to the server's internal address | Fixed, with a test over a real https address |
| A server error on a portal page wrote the private link into the log | Fixed: only the page type is logged |
| Photos over 4 MB, which is most phone photos, were refused | Fixed: made smaller in the browser |
| Photos kept the place where they were taken | Fixed: removed on upload |
| "Try again" on an error page only redrew the failure, and the portals had no error page of their own | Fixed: it asks the server again |
| The dashboard listed late check-ins as "upcoming, next 7 days" | Fixed: named "due", and late ones are marked |
| Daily jobs could fail or stop without anyone noticing | Fixed: admins are told once, and a monitor can ask |
| Sign-ins, priority changes, notes and photos on repairs, and students' own actions were not in the audit log | Fixed |
| A student's cleaning list could hide the newest turns behind a hundred old ones | Fixed |
| Links between portal tabs did nothing after switching tabs by hand | Fixed |
| An automation that reached nobody was shown as done | Fixed: shown as skipped, with the reason |
| Search covered students, properties and invoices only | Fixed |

## Backlog

**P0: before any real person's data goes in.** All of it needs you or an outside party.

1. Open hosting, a Frankfurt database, EU storage and email accounts, and sign the processing agreements.
2. Approve merging this version, set the backup secrets and see one nightly restore succeed.
3. Lawyer: agreement wording, signature method, privacy notice, imprint, retention periods.
4. Deploy staging, press **Run deployment checks**, and do the manual checks in [MANUAL_VERIFICATION.md](MANUAL_VERIFICATION.md).
5. Outside penetration test, then fix and retest.

**P1: before the public launch.**

1. Connect WhatsApp, with approved templates, and confirm one real delivery.
2. Connect Stripe in test mode if card payments are wanted, then approve live payments. Manual payments work without it.
3. Test on an iPhone and an Android phone.
4. Compare one month's figures with your books, with your accountant.
5. Repeat the performance test on staging.

**P2: soon after.** Two-factor sign-in for admins; German interface; rent for part months if you want it; an error-tracking service.

**P3: later.** Expiry dates on uploaded papers; run a virus scanner; certified DATEV export; refunds passed on to Xero.
