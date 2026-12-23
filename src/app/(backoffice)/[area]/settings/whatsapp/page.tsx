import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { Facts, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { appUrl } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { credentialStatus, environmentProvider } from "@/lib/integrations/whatsapp";
import { can } from "@/lib/permissions/actor";
import { db } from "@/lib/database/client";
import { saveWhatsapp } from "@/modules/messaging/actions";
import { whatsappConfig } from "@/modules/messaging/service";

export const metadata: Metadata = { title: "WhatsApp settings" };

export default async function WhatsAppSettings({ params }: AreaProps) {
  const { actor } = await backOffice(params);
  if (!can(actor, "settings.manage")) notFound();
  const [config, creds] = [await whatsappConfig(), credentialStatus()];
  const provider = environmentProvider();
  const [optedIn, total, last] = await Promise.all([
    db.student.count({ where: { whatsappOptIn: true } }),
    db.student.count(),
    db.messageLog.findFirst({ where: { status: { in: ["SENT", "DELIVERED", "READ"] } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
  ]);
  const live = !config.testMode && provider.live;
  return (
    <>
      <PageHeader title="WhatsApp" description="Connect WhatsApp Business and control how messages are sent." crumbs={[{ label: "Settings", href: "/admin/settings" }, { label: "WhatsApp" }]} />
      <div className="grid max-w-3xl gap-4">
        <Panel title="Status">
          <Facts
            items={[
              ["Mode", live ? <StatusBadge key="m" status="ACTIVE" label="Live: messages are sent" /> : <StatusBadge key="m" status="SIMULATED" label="Test mode: nothing is sent" />],
              ["Provider in use", provider.live ? provider.key : "None connected yet"],
              ["Students who agreed to WhatsApp", `${optedIn} of ${total}`],
              ["Last delivered message", formatDateTime(last?.sentAt)],
            ]}
          />
        </Panel>

        <Panel title="Sending" description="Test mode records every message in the history without sending it. It stays on until you switch it off here, even after credentials are added.">
          <ActionForm action={saveWhatsapp} submit="Save">
            <CheckField name="testMode" label="Test mode" hint="On: messages are logged as “Not sent (test mode)”. Off: messages go to students through the connected provider." defaultChecked={config.testMode} />
            <Field name="defaultCountryCode" label="Default country code" defaultValue={config.defaultCountryCode} required hint="Used when a number is typed without one, for example 0151… becomes +49 151…" />
          </ActionForm>
        </Panel>

        <Panel title="Provider credentials" description="Credentials are never stored in the database or shown here. Set them as server environment variables.">
          <div className="grid gap-5">
            {(["meta", "twilio"] as const).map((key) => (
              <div key={key}>
                <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                  {creds[key].configured ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <CircleAlert className="size-4 text-muted-foreground" aria-hidden />}
                  {key === "meta" ? "WhatsApp Business Platform (Meta Cloud API)" : "Twilio WhatsApp"} · {creds[key].configured ? "credentials found" : "not configured"}
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  {creds[key].needs.map((n) => (
                    <code key={n} className="rounded bg-muted px-1.5 py-0.5 text-xs">{n}</code>
                  ))}
                </p>
              </div>
            ))}
            <p className="text-sm text-muted-foreground">Set <code className="rounded bg-muted px-1.5 py-0.5 text-xs">WHATSAPP_PROVIDER</code> to <code className="rounded bg-muted px-1.5 py-0.5 text-xs">meta</code> or <code className="rounded bg-muted px-1.5 py-0.5 text-xs">twilio</code> to choose; if it is unset the provider with credentials is used.</p>
          </div>
        </Panel>

        <Panel title="Delivery reports (webhook)" description="Lets the provider tell us when a message is delivered, read or fails.">
          <Facts items={[["Meta callback URL", <code key="u" className="text-xs break-all">{appUrl()}/api/webhooks/whatsapp</code>], ["Meta verification", creds.meta.webhookReady ? "Verify token and app secret are set" : "Set WHATSAPP_META_VERIFY_TOKEN and WHATSAPP_META_APP_SECRET first"], ["Twilio incoming-message URL", <code key="t" className="text-xs break-all">{appUrl()}/api/webhooks/whatsapp/twilio</code>], ["Twilio delivery reports", "Requested automatically with every message"]]} />
        </Panel>

        <Panel title="Rules this system follows">
          <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted-foreground">
            <li>Only students who ticked WhatsApp consent, with a valid number, are messaged. Everyone else is recorded as “Not sent” with the reason.</li>
            <li>A student who replies STOP is opted out automatically.</li>
            <li>Reminders use approved templates (Notification centre → Templates). Without one, nothing is sent live.</li>
            <li>Every message, sent or not, is kept in the history. A reminder is never created twice for the same event.</li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
