# Implementation report

The app is one Next.js 16 application with PostgreSQL. This work continued the code on `main`; working parts were kept and existing data stays. [AUDIT.md](AUDIT.md) lists what was wrong at the start.

| Module | What it does now | Main changes |
| --- | --- | --- |
| **Access** | Email and password for admins and managers. Private links for students and landlords | Second code screen removed. Links can expire and be withdrawn. One-time codes hardened. Forgeable address fixed |
| **Dashboard** | Rooms, rent, arrears, today's work, alerts | Counted in the database, so it stays fast with thousands of students |
| **Students** | Searchable register with photo, bed, rent and status; profile in sections; notes; export | Rebuilt. Public form can no longer change existing records |
| **Properties** | Rooms, beds, photos, landlord, occupancy, stays, history | Validation on edit, history, room status follows the beds |
| **Landlords** | Profile, properties, money, agreements, documents, maintenance, private link | Correct totals. Scope per manager. Archiving withdraws the link |
| **Rent** | Monthly invoices, part payments, receipts, deposits, deductions, refunds, overdue, reports | Billing dates, partial refunds, deposit instalments, no billing after the stay |
| **Cleaning** | Rota, checklists, photos, verification, missed turns, compliance report. Students clean; there is no cleaner role | Scheduler rewritten: no duplicates, correct local time, missed turns reported |
| **Maintenance** | Report, assign, work, resolve, close, with photos and private notes | Steps enforced, notifications, history |
| **Documents and signing** | Templates, PDFs, signing by student and landlord with emailed codes | Rebuilt. See [ESIGNATURE.md](ESIGNATURE.md) |
| **Check-in and check-out** | Inventory, condition, photos, student's confirmation, damage, deposit settlement, PDF forms | Inventory compared item by item, correct deposit handling, search |
| **Messages** | WhatsApp and email reminders, templates, consent, history, retry, delivery status | New. See [MESSAGING.md](MESSAGING.md) |
| **Automations** | "When this happens, wait, check, then tell someone or call a webhook". Preview, history with reasons, retry | New. Ships with six standard rules, three switched on |
| **Inspections** | Planned visits with notice to residents, checklist, photos, repair from a finding | New |
| **Operations centre** | One page per property with everything open | New |
| **Student to-do and calendar** | What to do next, across rent, cleaning, signing and visits | New |
| **Search** | People, places, agreements, invoices, payments, repairs | Extended |
| **Reports** | Vacancies, retention, property financials, cleaning and maintenance by property, next to the earlier ones | Five new |
| **System verification** | Every test case with its recorded result, for admins | New |
| **Data protection** | Export and erase a person's data, retention periods, privacy notice and imprint | New |

## Choices worth knowing

- **Tenancy agreements need two signatures** by default, student and landlord. An admin can switch the landlord's off in Settings.
- **Rent is charged for whole months.** A stay that starts or ends mid-month is not prorated.
- **Erasing a person keeps invoices, payments and signed agreements**, because tax and tenancy law need them.
- **The heater and electricity reminders are messages only.** Nothing controls a device.
- **WhatsApp starts in test mode.** Nothing is sent until an admin switches it on.
- The unused DocuSign connection was removed.

## System verification

Settings → System verification, admins only. Results come from three places and are labelled:

- **Automated**: `npm run verify` runs every check and writes a report. `npm run verify:send` or CI sends it to the site. A case passes only if every one of its tests ran and passed. A test that did not run changes nothing.
- **Live check**: "Run deployment checks" looks at the running site: database, migrations, secrets, address, jobs, providers. Missing credentials show as Blocked.
- **Manual**: a person records what they did, with evidence. It is stored as manually verified with their name.
