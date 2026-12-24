# Audit

The state of the code on `main` (commit `e250d17`) before this work, and what became of each finding. "Fixed" means changed and covered by an automated test that ran.

## 1. Working features

Sign-in with hashed passwords and server-side sessions; two roles; row-level access per manager; private links stored as hashes; public application form; application steps; room allocation with a database rule against double booking; invoices, partial payments, receipts; the maintenance workflow; reports with CSV and PDF; audit log.

## 2. Broken features

| Finding | Result |
| --- | --- |
| An agreement counted as signed after one party signed | Fixed: every named signer must sign |
| One-time codes could be guessed in parallel and reversed from the stored hash | Fixed |
| Check-out could "refund" a deposit that was never paid | Fixed: new status Not collected |
| Check-in could record an unsigned agreement as checked | Fixed: refused |
| Rent kept being invoiced after a stay ended | Fixed |
| Refunds were all or nothing and not limited to the amount left | Fixed: partial refunds with limits |
| Recurring cleaning turns were duplicated or skipped, and moved by an hour with daylight saving | Fixed |
| Landlord totals were added up from the first 50 rows only | Fixed |
| Reports silently left out everything after 1,000 rows, totals included | Fixed: totals cover everything, and the page says when rows are cut |
| The dashboard ran out of memory with 2,000 residents | Fixed: see [PERFORMANCE.md](PERFORMANCE.md) |
| Student pickers and check-in lists left people out after 500 rows, or listed everyone at once | Fixed: search and a count |

## 3. Partly implemented

| Finding | Result |
| --- | --- |
| WhatsApp sent through one provider with no history, templates, retry or delivery status | Fixed, tested with the mock provider only |
| Student profile showed little more than contact details | Fixed: sections for stay, money, documents, cleaning, maintenance, messages, activity |
| Inventory at check-in was free text | Fixed: items with quantity and condition, compared at check-out |
| Property changes were not kept | Fixed: history on the property page |
| Backups covered the database only and had never been restored | Fixed: files included, restore compared |

## 4. Missing

Rent, cleaning and seasonal reminders; Notification centre; consent for WhatsApp on the public form; data export and erasure; the System verification centre; browser tests for phone sizes; performance tests. All added.

## 5. Security

| Finding | Severity | Result |
| --- | --- | --- |
| Anyone who knew a student's email could overwrite their record with the public form | High | Fixed: existing records never change, staff see the difference |
| A manager saw every property of a landlord shared with another manager | High | Fixed |
| An application could be created for a property outside a manager's scope | Medium | Fixed |
| An archived landlord's private link kept working | Medium | Fixed |
| The visitor's address could be forged to get around sign-in limits | Medium | Fixed |
| Private links could leak to other sites through the referrer | Low | Fixed: no referrer, no caching, no indexing on portals |
| Known vulnerabilities in dependencies | High | Fixed: none known in production dependencies |

## 6. Database

Missing indexes for messages and signatures, no rule against duplicate cleaning turns, deposits without instalments, refunds without an amount. All fixed by migrations; see [DATABASE.md](DATABASE.md).

## 7. UI and UX

Page overflow and cut-off tables on phones, missing labels, low contrast, dead controls, lists without empty states. Fixed and checked at six widths; see [MOBILE.md](MOBILE.md).

## 8. Performance

Dashboard and reports loaded whole tables; charts blocked the first paint; number formats were rebuilt for every row. Fixed and measured; see [PERFORMANCE.md](PERFORMANCE.md).
