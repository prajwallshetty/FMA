# Backup and recovery

**Not running in production yet.** It needs the secrets below. The nightly workflow on `main` shows a green tick today although it backs up nothing: every step is skipped without the secrets. The scripts were tested locally, including a full restore.

## What runs

`.github/workflows/backup.yml`, nightly at 02:30 UTC and on demand:

1. `npm run backup` dumps the database and copies new files to a separate bucket. It writes a manifest with a row count and checksum for every table and file, all from one moment.
2. `npm run restore` restores that backup into an empty throwaway database and compares every table and file with the manifest.
3. The result goes to **System verification** (case "Nightly production backup restored"). A failure also fails the workflow, so GitHub emails you.

Backups are kept for 35 days (`BACKUP_KEEP_DAYS`). The newest seven are always kept.

## Set it up

Add these repository secrets in GitHub: `PRODUCTION_DATABASE_URL` (the direct string), `PRODUCTION_FILES` (`s3://bucket`), `BACKUP_TARGET` (`s3://other-bucket/prefix`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`. Optional: `VERIFICATION_URL`, `VERIFICATION_TOKEN`.

- Without the first three the workflow prints a warning and **makes no backup**.
- Use a backup bucket in another account or region, with versioning on, that the app's own key cannot delete from.
- Backups hold personal data. Limit who can read the bucket and turn on encryption.
- The restore drill copies production data into a temporary database on GitHub's runner. If your data agreements do not allow that, run the workflow on your own runner.
- Also turn on point-in-time recovery at the database provider (14 days or more).

## Recover

1. Create an empty PostgreSQL 18 database and an empty bucket.
2. Run:

   ```bash
   BACKUP_TARGET=s3://other-bucket/prefix \
   RESTORE_DATABASE_URL=postgresql://... \
   RESTORE_FILES_TO=s3://new-bucket \
   npm run restore                 # add "-- 20261223T023000Z" for an older one
   ```

3. It must end by saying that every table and file matches. It refuses a database that already has tables, so it cannot overwrite live data.
4. Point `DATABASE_URL` and `S3_BUCKET` at the new ones, deploy, and run `npm run smoke -- https://your-site`.

Up to 24 hours of data can be lost from the nightly copy alone. Point-in-time recovery brings that down to minutes.

## Evidence

- `tests/integration/backup.test.ts`, 4 tests in every run: a full restore is identical; restoring over existing data or the live database is refused; a damaged dump and a changed file are reported; retention never removes the newest seven.
- 23 December 2026: the demo database was backed up and restored by hand. 56 tables and 373 rows were identical. A second restore into the same database and a damaged dump were refused.
- No production backup has been restored, because there is no production system yet.
