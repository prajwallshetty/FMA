# Integrations

Audience: the engineer connecting real provider accounts.

**No live adapter has been run against a real provider.** No credentials existed during development. Sandbox flows are tested end to end. Live adapters follow provider documentation and must pass the check below before anyone relies on them. Settings → Integrations shows "Live" as soon as credentials are present, which means configured, not verified.

| Integration | Live adapter | Sandbox tested | Live verified |
| --- | --- | --- | --- |
| Stripe | `lib/integrations/payments.ts` | Yes | No |
| E-signature | built in, `modules/contracts/service.ts` | n/a | Yes, by automated tests |
| Resend, Microsoft 365 | `lib/integrations/email.ts` | Yes | No |
| WhatsApp: Meta Cloud API or Twilio | `lib/integrations/whatsapp.ts` | Mock provider and signed sample webhooks | No |
| Xero | `lib/integrations/accounting.ts` | Yes | No |
| DATEV-style CSV | `lib/integrations/accounting.ts` | Yes | Needs accountant review |
| AWS S3 | `lib/integrations/storage.ts` | Local adapter | No |
| Google Maps embed | `components/layout/shared-lists.tsx` | Directions link | No |
| Zapier, Make | `lib/integrations/automation.ts` | Yes | No |

## Stripe

- Variables: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- Webhook: `https://<host>/api/webhooks/stripe`.
- Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.payment_failed`.
- Check in test mode: pay with `4242 4242 4242 4242` and confirm the invoice changes only after the webhook arrives. Decline with `4000 0000 0000 0002`. Resend an event from the dashboard and confirm no second payment. Refund from the Payments page.

## E-signature

Built in. No outside provider is used. Each signer opens their personal link, confirms a one-time code sent to their email address, and signs with their typed name (and a drawing if they like). See [ESIGNATURE.md](ESIGNATURE.md).

## Email

- Resend: `RESEND_API_KEY`, `EMAIL_FROM`, with a verified sending domain. Resend wins if both providers are configured.
- Microsoft 365: `MS365_TENANT_ID`, `MS365_CLIENT_ID`, `MS365_CLIENT_SECRET`, `MS365_SENDER`. The app needs the `Mail.Send` application permission; restrict it to the sender mailbox.
- Check: invite a manager, reset a password, and open a private link from a real inbox.

## WhatsApp

Meta's WhatsApp Business Platform or Twilio. Variables are in [.env.example](../.env.example); webhooks, templates and test mode are in [MESSAGING.md](MESSAGING.md).

- WhatsApp only delivers a free message within 24 hours of the person's last message. Reminders need templates approved by WhatsApp, entered in the Notification centre's templates.
- Check: keep test mode on, connect the account, switch test mode off, and message one phone that agreed. The history must say Delivered.

## Accounting

- Xero: `ACCOUNTING_PROVIDER=xero`, `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`. Uses a Xero Custom Connection, which is not available in every region. Optional account codes: `XERO_REVENUE_ACCOUNT` (default 200) and `XERO_BANK_ACCOUNT` (default 090). Contacts are matched by student name.
- DATEV: `ACCOUNTING_PROVIDER=datev`. The download is a simplified bookings CSV, **not** the certified EXTF format. Agree the required format with the accountant before use.

## AWS S3

- Variables: `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`.
- Keep the bucket private with Block Public Access on. The IAM user needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on that bucket only. Delete is used when a person's data is erased.
- S3 is required on Vercel, whose filesystem is read-only.

## Google Maps

- Variable: `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`. This one key is public by design because the embed runs in the browser. Enable only the Maps Embed API and restrict the key by HTTP referrer.

## Zapier, Make

- Variables: `AUTOMATION_WEBHOOK_URL`, `AUTOMATION_WEBHOOK_SECRET`.
- Every event of the automation engine is sent. The list is under Settings → Automations.
- The body is `{ id, type, occurredAt, data }`, signed as HMAC-SHA256 hex in `X-Signature`. A failed delivery is repeated later with the same `id` and never blocks the business action.
