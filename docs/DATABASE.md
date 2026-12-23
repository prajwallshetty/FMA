# Database

PostgreSQL 18 with Prisma 7. The schema is `prisma/schema.prisma`; migrations are in `prisma/migrations`. The extension `btree_gist` is needed.

Rules the database enforces itself: no two stays in one bed or for one student at the same time; one invoice per schedule and month; one cleaning turn per schedule and time; one message per occasion; unique numbers for invoices, receipts, agreements and contracts.

## Migrations added by this work

| Migration | What it does | Existing data |
| --- | --- | --- |
| `20261205090000_single_step_sign_in` | Drops `Session.accessVerifiedAt` and `accessCodeKey`, used only by the old second code screen | **Removes two columns.** No business data in them |
| `20261205110000_messaging_reminders` | Adds message history, templates and reminder rules; property time zone; consent date; unique cleaning turns | Sets the day of the month on monthly schedules. Unlinks duplicate turns from their schedule; the tasks stay. Marks unsent old WhatsApp notifications as skipped, so none go out late |
| `20261223150000_signature_viewed` | Adds when a signer first opened the file | Untouched |
| `20261223160000_refunds_deposits` | Adds the refunded amount and the deposit status Not collected | Sets the amount on payments already refunded in full |
| `20261223170000_student_notes_photo` | Adds staff notes and the student photo | Untouched |
| `20261223180000_verification_and_privacy` | Adds verification runs and results, and the erasure date | Untouched |

No table is dropped and no record is deleted.

## Run them

`npm run db:migrate`, as its own step and never as part of a build. Back up first. Every test run applies all migrations to an empty database, and [DEPLOYMENT.md](DEPLOYMENT.md) lists the check on a copy of production that must come before the first release.

**The first migration breaks the old version of the app**, which reads the dropped columns. Release the app and the migrations together, in a quiet hour. Everyone stays signed in.

## Go back

The migrations have no automatic undo. Restore the backup taken just before the release, see [BACKUP.md](BACKUP.md). After the first migration alone, the old app also runs again once the two columns are added back as nullable.
