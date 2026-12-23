# Known issues and what is waiting on you

## Waiting on you

| Needed | Until then |
| --- | --- |
| Hosting, database, domain and file storage | Nothing is deployed. Staging and production checks cannot run |
| Email provider | Links, codes and invitations reach nobody |
| WhatsApp Business account with approved templates | Test mode: messages are recorded, not sent |
| Stripe account | Manual payments only |
| Backup bucket and secrets | **No backups are made** |
| Lawyer: agreement text, signature method, privacy notice | Do not use the agreements for real tenancies |
| Decision on retention periods and processing agreements | GDPR work is incomplete |
| Outside penetration test | Security has only been tested by its authors |
| Accountant: report figures, DATEV format | The CSV is simplified, not the certified format |

## Known limits

- Rent is not prorated for part months.
- `vercel.json` runs reminders once a day, because Vercel's free plan allows no more. For exact times use a paid plan with `0 * * * *`, or call the address hourly from elsewhere.
- Refunds are not passed on to Xero.
- WhatsApp allows free text only within 24 hours of the student's last message. Later messages need an approved template.
- Uploads: 4 MB per request on Vercel.
- Report tables show the first 1,000 rows. The totals include everything.
- Only Chromium was tested. Safari and Firefox were not.
- The interface is in English only.
