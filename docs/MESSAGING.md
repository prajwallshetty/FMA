# Messaging, reminders and the Notification centre

## What happens

1. **Rules** (Settings → Reminders) say *what* to remind about, *when* (days before or after an event, and a time of day), how often to repeat, and which properties or students it covers. Administrators can change every rule, switch each on or off, and add custom reminders.
2. Each hour (or whenever the job runs) the engine finds everything due, using each property's own time zone (Property → Time zone; blank uses the organization time zone), and writes one **message record** per student per occasion.
3. A unique key per occasion (`rule : entity : day`) means running the job twice, or late, never creates a second message.
4. The sender delivers due records through the chosen provider and the record shows `Queued → Sent → Delivered → Read`, or `Failed` with the reason.
5. Every message, sent or not, stays in Notification centre → History with who, when, which rule and what happened.

## Reminder defaults

| Reminder | Default |
| --- | --- |
| Rent | 7 and 3 days before, on the due date, and 3 and 7 days after. Overdue messages are sent only while the invoice still shows an unpaid balance. |
| Cleaning | The evening before, the morning of, and the day after if the turn is not marked done. Managers are alerted after repeated misses (Settings → Reminders → student cleaning). |
| Heater and electricity | Off by default; weekly evening once enabled. These are **reminders to the student only**. The system does not control any device and the wording never claims it does. |
| Check-in / check-out | 3 days before check-in, 7 days before check-out. |
| Agreements and documents | Awaiting signature, offer expiring, missing identity document. |

## Consent

A student receives WhatsApp only after consent is recorded (profile → "WhatsApp reminders", with date and an audit entry) and only with a valid number. Replying **STOP** withdraws consent immediately. A message that cannot be sent for either reason is stored as "Not sent" with the reason.

## Test mode

Until an administrator switches test mode off (Settings → WhatsApp), nothing is sent even if credentials exist. Messages are marked **Not sent (test mode)** and are never shown as delivered. Credentials are read from environment variables only (see `.env.example`); the settings page shows whether each is present, never its value.

## Running the engine

- `GET /api/cron/reminders` with `Authorization: Bearer $CRON_SECRET`. Call it **hourly** from a scheduler; send times are honoured to the hour.
- The daily job also runs the engine as a fallback. On a plan that allows only one cron per day, reminders fire at most once a day, at that run.
- "Run now" in Settings → Reminders runs it on demand.

## Permissions

`notifications.read` and `notifications.send` give access to the Notification centre and manual messages (Administrators always; Staff by default, limited to students in their properties). Editing rules, templates and WhatsApp settings needs `settings.manage`. A release that adds a permission grants it to the roles that list it by default; grants an administrator later removes are not put back.
