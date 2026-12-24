# Privacy and GDPR

**No lawyer has reviewed this system.** This page records what the software does and what you must decide. It is not legal advice.

## Data subject rights

| Request | How to answer it |
| --- | --- |
| Access and portability | Student's edit page or the landlord's page → **Download all data** |
| Correction | Edit the record. Students can also correct some fields in their portal, confirmed by an emailed code |
| Erasure | **Erase personal data** on the same page. Refused while a tenancy or money is open. Removes identity, contact, notes, messages, ID files and links. Keeps invoices, payments and signed agreements |
| Restriction | Student's edit page → **Restrict processing**. No email or WhatsApp is sent and no retention job touches the record; the portal still shows news |
| Objection to WhatsApp | Untick consent, or the student replies STOP |

Answer within one month (Article 12). Check who is asking before you hand over data.

## Consent and contact preferences

WhatsApp consent is stored with its date and withdrawn by STOP. Restriction and lifting are in the audit log. Email is sent for the running of the tenancy; there is no marketing email.

## Retention

Built and **off until you decide**: Settings → How long personal data is kept. Separate periods for applicants, former residents, messages and internet addresses. Server error records are removed after 30 days. Erased data stays in backups until they expire, 35 days by default.

## What is stored

| Whose | Data | Why |
| --- | --- | --- |
| Applicants and students | Name, contact, birth date, nationality, university, emergency contact, ID copy, photo | Application and tenancy |
| Students | Room, agreement with signature evidence (time, internet address, verified email), invoices, payments, deposit | Contract and tax law |
| Students | Cleaning turns, repairs, inspections, photos of rooms | Running the house |
| Students | Messages, WhatsApp consent with its date | Contact |
| Landlords | Name, contact, bank details, tax number, properties | Contract |
| Staff | Name, email, sign-in times and internet addresses | Security |

## Subprocessors

Only those you connect receive data. Sign a data processing agreement with each, note where it stores data, and list them in the privacy notice.

| Service | Data it receives | EU choice | Agreement signed |
| --- | --- | --- | --- |
| Hosting (Vercel planned) | Everything in transit, server logs | Functions in Frankfurt (`fra1`, set in `vercel.json`) | No |
| Database (Neon planned) | Everything in the database | Frankfurt region. **The current project is in Singapore** | No |
| File storage (AWS S3) | Documents and photos | `eu-` region | No |
| Backups (AWS S3, GitHub runner) | Encrypted copy; readable data during the restore drill | `eu-` bucket; own runner if needed | No |
| Email (Resend or Microsoft 365) | Names, addresses, message text | Check the provider's terms | No |
| WhatsApp (Meta or Twilio) | Phone numbers, message text | Check the provider's terms | No |
| Stripe | Email, amount, invoice number. Card data goes to Stripe only | Stripe's terms | No |
| Xero | Names and amounts | Check the provider's terms | No |
| Google Maps embed | Property address, visitor's address | n/a | No |

## Personal data breach

1. **Contain**: withdraw private links, suspend accounts, rotate the exposed secret ([PRODUCTION_RUNBOOK.md](PRODUCTION_RUNBOOK.md#a-secret-was-exposed)).
2. **Keep evidence**: export the audit log, keep server logs, note times.
3. **Assess** which people and which data, using the audit log.
4. **Notify** the supervisory authority within **72 hours** of becoming aware unless a risk to people is unlikely (Article 33). Tell the people affected without undue delay when the risk to them is high (Article 34).
5. **Record** every breach, notified or not, and what changed afterwards.

Name the person responsible and the authority here before go-live: _not yet decided_.

## Still needed before real data

| Item | Who |
| --- | --- |
| Privacy notice and imprint text, pasted into Settings (check SEC-12) | Your lawyer |
| Agreement wording and whether a typed or drawn signature is enough for your tenancies. It is **not** a qualified electronic signature | Your lawyer |
| Processing agreements above | You |
| Retention periods | You, with your lawyer |
| Whether a data protection officer or an impact assessment is required | Your lawyer |
