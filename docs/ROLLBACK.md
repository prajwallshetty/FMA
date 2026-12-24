# Rollback

## The application

1. Vercel → Deployments → the last good build → **Promote to Production** (or `vercel rollback`).
2. `npm run smoke -- https://your-address`, then Settings → System health.

Changes to environment variables need a redeploy of the old build to apply.

## The database

Migrations have **no automatic undo**. Before any release, take a backup and check the restore drill passed.

`20261224090000_delivery_decline_restriction_errors` only adds: new columns, one new table, and `PaymentTransaction.invoiceId` may now be empty. The previous build runs on it, with one exception: **once a deposit has been paid by card**, there is a transaction without an invoice that the previous build does not expect, and pages that read transactions can fail. In that case fix forward instead of rolling back.

If a migration must be undone: restore the backup taken before the release into an **empty** database ([BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md#restore)) and point the app at it. Everything entered since that backup is lost, so export it first and agree this with the owner. See also "Go back" in [DATABASE.md](DATABASE.md).

## Turning a feature off without a release

| Feature | How |
| --- | --- |
| Card payment | Settings → General → switch off |
| WhatsApp sending | Settings → WhatsApp → test mode on |
| A reminder or automation | Settings → Reminders or Automations → pause |
| Landlord signature | Settings → General |
| Virus scanner outage blocking uploads | Remove `CLAMAV_HOST` and redeploy. Uploads are then not scanned |
| All private links of a person | Their record → withdraw link |
