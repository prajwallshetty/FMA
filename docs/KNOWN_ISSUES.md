# Known issues and what is waiting on you

## Waiting on you

| Needed | Until then |
| --- | --- |
| Hosting, database, domain and file storage | Nothing is deployed. Staging and production checks cannot run |
| Email provider | Links, codes and invitations reach nobody |
| WhatsApp Business account with approved templates | Test mode: messages are recorded, not sent |
| Stripe account | Manual payments only |
| Backup bucket, encryption key and secrets | **No backups are made** |
| A database project in Frankfurt | The existing one is in Singapore |
| Merge approval for this version | The nightly backup on `main` still reports success without backing up |
| Approval for live card payments | Card payment works in test mode only |
| Lawyer: agreement text, signature method, privacy notice | Do not use the agreements for real tenancies |
| Decision on retention periods, privacy notice and imprint, processing agreements | Nothing is erased automatically, the legal pages are empty, and GDPR work is incomplete |
| Decision whether the code stays public | The GitHub repository can be read by anyone |
| Outside penetration test | Security has only been tested by its authors |
| Accountant: report figures, DATEV format | The CSV is simplified, not the certified format |

## Known limits

- Rent is not prorated for part months.
- A card refund or dispute made at Stripe on a **deposit** is reported to staff, who record it on the deposit themselves.
- A payment reconciliation looks back seven days.
- Delivery and bounce reports exist for Resend, not for Microsoft 365.
- The GitHub repository has moved to `prajwallshetty/FMA`; old addresses still redirect. Update saved links and remotes.
- `vercel.json` runs reminders once a day, because Vercel's free plan allows no more. For exact times use a paid plan with `0 * * * *`, or call the address hourly from elsewhere.
- Refunds are not passed on to Xero.
- WhatsApp allows free text only within 24 hours of the student's last message. Later messages need an approved template.
- Uploads: 4 MB per request on Vercel. Photos are made smaller first, PDFs are not.
- One server process answers about 25 pages a second. Run one process for each processor core, or let the host add more.
- With Vercel's free plan automations also run once a day only, so waiting times are rounded up to the next run.
- Report tables show the first 1,000 rows. The totals include everything.
- Safari and Firefox are tested by their engines on GitHub, not as real browsers on real devices.
- The interface is in English only.
