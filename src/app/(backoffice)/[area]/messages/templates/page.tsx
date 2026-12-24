import type { Metadata } from "next";
import { ChevronDown } from "lucide-react";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { db } from "@/lib/database/client";
import { can } from "@/lib/permissions/actor";
import { saveTemplate } from "@/modules/messaging/actions";
import { ensureDefaults } from "@/modules/messaging/reminders";
import { TEMPLATE_VARIABLES } from "@/modules/messaging/templates";

export const metadata: Metadata = { title: "Message templates" };

export default async function Templates({ params }: AreaProps) {
  const { actor } = await backOffice(params);
  await ensureDefaults();
  const templates = await db.messageTemplate.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] });
  const editable = can(actor, "settings.manage");
  return (
    <div className="grid gap-4">
      <Panel title="How templates work">
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted-foreground">
          <li>Placeholders are filled in per student: {Object.keys(TEMPLATE_VARIABLES).map((k) => <code key={k} className="mx-0.5 rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{`{${k}}`}</code>)}</li>
          <li>The WhatsApp Business Platform only lets a business start a conversation with a pre-approved template. Create the template with your provider, then enter its exact name here and tick “approved”.</li>
          <li>Placeholders are sent to the provider in the order they appear, as {"{{1}}"}, {"{{2}}"}… so keep the same order in the approved template.</li>
          <li>Until a template is approved, reminders are recorded as test messages (test mode) or marked failed with a clear reason (live mode). Nothing is sent without one.</li>
        </ul>
      </Panel>
      {templates.map((t) => (
        <Panel
          key={t.key}
          title={t.name}
          description={t.key}
          actions={t.whatsappApproved ? <StatusBadge status="APPROVED" label="WhatsApp approved" /> : <StatusBadge status="PENDING" label="Not approved" />}
        >
          {editable ? (
            <details className="group">
              <summary className="flex min-h-10 items-center justify-between gap-3 text-sm text-muted-foreground">
                <span className="line-clamp-2">{t.body}</span>
                <span className="inline-flex shrink-0 items-center gap-1 font-medium text-brand-ink">Edit <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /></span>
              </summary>
              <ActionForm action={saveTemplate} submit="Save template" className="mt-4">
                <input type="hidden" name="key" value={t.key} />
                <Field name="body" label="Message" rows={5} defaultValue={t.body} required />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field name="whatsappTemplateName" label="WhatsApp template name" defaultValue={t.whatsappTemplateName} hint="Exactly as approved by the provider" />
                  <Field name="language" label="Language code" defaultValue={t.language} required hint="For example en or de" />
                </div>
                <CheckField name="whatsappApproved" label="Approved by WhatsApp" hint="Only tick this once the provider has approved the template." defaultChecked={t.whatsappApproved} />
              </ActionForm>
            </details>
          ) : (
            <p className="text-sm text-muted-foreground">{t.body}</p>
          )}
        </Panel>
      ))}
    </div>
  );
}
