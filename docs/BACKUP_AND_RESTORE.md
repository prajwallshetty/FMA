# Backup and restore

**No production backup exists yet.** It needs a bucket and the secrets below. The scripts are tested, including a full restore of test data.

> Scheduled workflows run from the default branch. Until the pull request with this version is merged into `main`, the old workflow keeps running there, and **the old one reports success while backing up nothing**. This version fails and names the missing secrets.

## What runs

`.github/workflows/backup.yml`, nightly at 02:30 UTC and on demand:

1. Checks that every secret is set. If one is missing it **fails** with "NO BACKUP WAS MADE".
2. `npm run backup` dumps the database and copies new files to a separate bucket, encrypted with AES-256-GCM. It writes a manifest with a row count and checksum for every table and file, all from one moment.
3. `npm run restore` restores that backup into an empty throwaway database and compares every table and file with the manifest.
4. The result goes to the app (**System health** and the case "Nightly production backup restored"). A failure fails the workflow, so GitHub emails the owner.

The live system (`APP_ENV=production`) reports unhealthy, and admins get a message, when no successful result has arrived for 36 hours or the last run failed.

Backups are kept for 35 days (`BACKUP_KEEP_DAYS`). The newest seven are always kept.

GitHub switches scheduled workflows off in public repositories after 60 days without activity. The 36-hour alert catches this; switch the workflow on again under Actions.

## Set it up

1. Create a bucket in an EU region, **in another account or region than the app's files**, private, with versioning on.
2. Create a user for the backup only. It needs `s3:ListBucket`, `s3:GetObject` on the files bucket, and `s3:ListBucket`, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on the backup bucket. Old versions protect against deletion only if this user has no `s3:DeleteObjectVersion`. The app's own user gets nothing on the backup bucket.
3. Generate the key with `openssl rand -hex 32`. **Store a copy in a password manager.** Without it no backup can be read.
4. Add the secrets listed in [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md#the-nightly-backup-github--repository--settings--secrets-and-variables--actions).
5. Run the workflow by hand once (Actions → Nightly backup and restore drill → Run workflow). Success: the run is green, the log ends `Backup and restore: true`, and System health shows a time under "Last successful".
6. Also turn on point-in-time recovery at the database provider.

The restore drill puts production data into a temporary database on GitHub's runner. If your data agreements do not allow that, use your own runner in the EU.

## Restore

1. Create an empty PostgreSQL 18 database and an empty bucket.
2. Run:

   ```bash
   BACKUP_TARGET=s3://other-bucket/prefix \
   BACKUP_ENCRYPTION_KEY=... \
   RESTORE_DATABASE_URL=postgresql://... \
   RESTORE_FILES_TO=s3://new-bucket \
   npm run restore                 # add "-- 20261223T023000Z" for an older one
   ```

3. It must end by saying that every table and file matches. It refuses a database that already has tables, so it cannot overwrite live data.
4. Point `DATABASE_URL` and `S3_BUCKET` at the new ones, deploy, and run `npm run smoke -- https://your-site`.

## How much can be lost, and how long it takes

| | With the nightly copy only | With point-in-time recovery too |
| --- | --- | --- |
| Data lost (RPO) | Up to 24 hours | Minutes, as far as the database provider allows. Uploaded files still up to 24 hours unless the files bucket is versioned |
| Time to be working again (RTO) | Target: 4 hours | Target: 1 hour |

The times are **targets to agree, not measurements**: no restore of a production-sized system has been timed. Rehearse once on staging and write the real figure here.

## Evidence

- `tests/integration/backup.test.ts`, in every CI run: a full restore is identical; restoring over data is refused; a damaged or altered copy and a wrong key are detected; a bucket never receives a readable copy; a missing secret fails the run; retention keeps the newest seven.
- 23 December 2026: the demo database was backed up and restored by hand, 56 tables and 373 rows identical.
- No production backup has been restored, because there is no production system.
