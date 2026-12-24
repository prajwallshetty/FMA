# Integrations

Audience: the person opening the accounts and the engineer connecting them.

**No live adapter has been run against a real provider**, because no account exists yet. Each is tested against a sandbox, signed sample reports or a local stand-in. Settings → Integrations shows "Live" as soon as credentials are present, which means configured, not verified.

**Never paste a key into a GitHub issue, a file, a chat or a document.** Put application keys in the host's environment settings (marked Sensitive) and backup keys in GitHub Actions secrets. All variable names are in [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md). After adding them, redeploy, then run `npm run config:check` and look at Settings → System health.

| Integration | Tested here with | Live verified |
| --- | --- | --- |
| Stripe | Test gateway end to end in a browser; real Stripe webhook signatures; requests checked by Stripe's API mock | **Blocked**: no account |
| Email (Resend, Microsoft 365) | Sandbox; signed sample delivery reports | **Blocked**: no account |
| WhatsApp (Meta Cloud API, Twilio) | Mock provider and signed sample webhooks | **Blocked**: no account |
| File storage (AWS S3) | Local disk adapter | **Blocked**: no bucket |
| Virus scanner (ClamAV) | A stand-in speaking its protocol | **Blocked**: none running |
| Backup bucket | Local folder, encrypted | **Blocked**: no bucket |
| E-signature | Built in; automated tests | Works without an account |
| Xero | Sandbox | **Blocked**: no account |
| DATEV-style CSV | Automated tests | Needs the accountant |
| Google Maps, Zapier, Make | Sandbox | **Blocked**: no key |

## Order

Database, hosting and domain, file storage, email, backup, then Stripe and WhatsApp. Do everything on **staging** first.

## Database (Neon or another PostgreSQL 18)

1. Create the account at neon.com and a project **in the Frankfurt region**. A project's region cannot be changed; if yours is in Singapore, create a new one.
2. Make one branch or project each for staging and production. Turn on point-in-time recovery (14 days or more).
3. Set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct).
4. Run `npm run db:migrate`, then `npm run bootstrap` ([DEPLOYMENT.md](DEPLOYMENT.md#first-deployment)).
5. Success: `GET /api/health` answers `{"status":"ok"}`.

## Hosting, domain and DNS

1. Create the Vercel account and import the repository. The functions run in Frankfurt (`vercel.json`).
2. Add your domain under the project's Domains and create the DNS records Vercel shows at your domain registrar. HTTPS is issued automatically.
3. Set `APP_URL` to the https address, `APP_SECRET`, `CRON_SECRET`, `APP_ENV`.
4. Success: the address opens over https and `npm run smoke -- https://your-address` passes.

## Stripe

1. Create the account at dashboard.stripe.com and stay in **test mode**.
2. Developers → Webhooks: add `https://<host>/api/webhooks/stripe` with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`.
3. Set `STRIPE_SECRET_KEY` (starts `sk_test_`) and `STRIPE_WEBHOOK_SECRET` (starts `whsec_`).
4. In the app: Settings → General → switch on **Students can pay by card**.
5. Test: in a student's portal pay part of an invoice with `4242 4242 4242 4242`, then the rest. Decline with `4000 0000 0000 0002`. Resend an event from Stripe. Refund once from the Payments page and once from Stripe. Pay a deposit.
6. Success: the invoice changes only after the webhook; one receipt per payment; no second payment from a repeated event; both refunds appear once.
7. **Live mode** needs the account owner's approval: then set the `sk_live_` key, the live webhook secret and `STRIPE_LIVE_APPROVED=true`.

How it behaves: the browser coming back proves nothing, only the signed report does. Card data never touches this system. A daily reconciliation job settles a payment whose report was lost and tells admins about payments that match nothing. A dispute is answered in Stripe's dashboard; the app tells the property's staff.

## Email

1. Create the account (resend.com, or use Microsoft 365) and add your sending domain.
2. Create the DNS records the provider shows: **SPF** and **DKIM**. Add **DMARC** yourself, a TXT record at `_dmarc.<domain>`, starting with `v=DMARC1; p=none; rua=mailto:you@<domain>`, and tighten it to `quarantine` once reports look right.
3. Set `EMAIL_FROM` and `RESEND_API_KEY` (or the four `MS365_*`; the app registration needs `Mail.Send`, restricted to the sender mailbox).
4. Resend: add a webhook to `https://<host>/api/webhooks/resend` for `email.delivered`, `email.bounced`, `email.complained`, and set `RESEND_WEBHOOK_SECRET`.
5. Test from real inboxes (Gmail and Outlook): invite a manager, reset a password, send a student their link, request a signing code, and send to an address that does not exist.
6. Success: all arrive, not in spam; the bad address shows as failed and admins are told.

Emails are HTML with a plain-text copy. Failed sends are retried with a growing delay and the same key, up to five times. Delivery reports need Resend; Microsoft 365 gives none.

## WhatsApp

Official APIs only: Meta's WhatsApp Business Platform, or Twilio.

1. At developers.facebook.com create a business app, add the WhatsApp product, verify the business and register a sending number.
2. Set `WHATSAPP_META_TOKEN` (a system user's permanent token), `WHATSAPP_META_PHONE_NUMBER_ID`, `WHATSAPP_META_APP_SECRET`, `WHATSAPP_META_VERIFY_TOKEN` (any long random text you choose).
3. Webhook: `https://<host>/api/webhooks/whatsapp` with the same verify token; subscribe to `messages`.
4. Submit message templates for approval, then enter their names under the Notification centre's templates. Outside 24 hours after the person's last message only approved templates are delivered.
5. Test: keep test mode on; then switch it off and message one phone that agreed. Reply `STOP`.
6. Success: the history says Delivered, then Read; STOP withdraws consent.

See [MESSAGING.md](MESSAGING.md). Meta retires API versions; raise `WHATSAPP_META_API_VERSION` when Meta announces it.

## File storage (AWS S3)

1. Create a **private** bucket in an EU region with Block Public Access on and default encryption; turn on versioning.
2. Create an IAM user allowed `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on that bucket only.
3. Set `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`.
4. Test: upload a document, preview, download, replace, try it as a manager of another property (refused), delete.
5. Success: System health shows File storage passing with "Cloud bucket"; the object's direct S3 address answers "Access denied".

Optional virus scanning: run ClamAV (`clamav/clamav` image) somewhere the app can reach privately and set `CLAMAV_HOST`. Serverless hosting cannot run it itself. Never expose its port to the internet.

## Backup storage

See [BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md#set-it-up).

## Monitoring

1. Point an uptime service at `https://<host>/api/health` with the header `Authorization: Bearer <CRON_SECRET>`, and alert on any status other than 200.
2. Add a log drain from the host to where you keep logs, and alert on `"level":"error"`.
3. Success: stopping the database on staging raises an alert.

## E-signature

Built in. No outside provider is used. Each signer opens their personal link, confirms a one-time code sent to their email address, and signs with their typed name (and a drawing if they like). See [ESIGNATURE.md](ESIGNATURE.md).

## Accounting

- Xero: `ACCOUNTING_PROVIDER=xero`, `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`. Uses a Xero Custom Connection, which is not available in every region. Optional account codes: `XERO_REVENUE_ACCOUNT` (default 200) and `XERO_BANK_ACCOUNT` (default 090). Contacts are matched by student name.
- DATEV: `ACCOUNTING_PROVIDER=datev`. The download is a simplified bookings CSV, **not** the certified EXTF format. Agree the required format with the accountant before use.

## Google Maps

- Variable: `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`. This one key is public by design because the embed runs in the browser. Enable only the Maps Embed API and restrict the key by HTTP referrer.

## Zapier, Make

- Variables: `AUTOMATION_WEBHOOK_URL`, `AUTOMATION_WEBHOOK_SECRET`.
- Every event of the automation engine is sent. The list is under Settings → Automations.
- The body is `{ id, type, occurredAt, data }`, signed as HMAC-SHA256 hex in `X-Signature`. A failed delivery is repeated later with the same `id` and never blocks the business action.
