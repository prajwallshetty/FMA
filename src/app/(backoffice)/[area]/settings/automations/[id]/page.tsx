import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheck, CircleX } from "lucide-react";
import { RuleForm } from "@/components/automation/rule-form";
import { ActionButton } from "@/components/forms/form";
import { EmptyState, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { RuleToggle } from "@/components/messaging/rule-toggle";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { load } from "@/lib/load";
import { deleteAutomation, toggleAutomation } from "@/modules/automation/actions";
import { AUDIENCES, delayLabel, triggerDef } from "@/modules/automation/definitions";
import { getRule, previewRule } from "@/modules/automation/service";
import { propertyOptions } from "@/modules/properties/service";

export const metadata: Metadata = { title: "Automation" };

export default async function AutomationPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const rule = await load(getRule(actor, id));
  const [properties, preview] = await Promise.all([propertyOptions(actor), previewRule(actor, id)]);
  const root = `${base}/settings/automations`;
  const def = triggerDef(rule.trigger);
  return (
    <>
      <PageHeader
        title={rule.name}
        description={def ? `When ${def.when}, ${delayLabel(rule.delayMinutes)}.` : undefined}
        crumbs={[{ label: "Automations", href: root }, { label: rule.name }]}
        actions={
          <>
            <LinkButton href={`${root}/history?rule=${id}`} variant="outline">History</LinkButton>
            <ActionButton action={deleteAutomation} fields={{ id }} size="lg" confirm={{ title: "Delete this automation?", description: "Messages that are still waiting will not be sent. The history stays.", label: "Delete" }}>Delete</ActionButton>
          </>
        }
      />
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <Panel title="Settings" className="xl:col-span-2" actions={<span className="flex items-center gap-2 text-sm text-muted-foreground">{rule.enabled ? "Switched on" : "Switched off"}<RuleToggle key={String(rule.enabled)} id={id} name={rule.name} enabled={rule.enabled} toggle={toggleAutomation} /></span>}>
          {def ? <RuleForm rule={rule} properties={properties.map((p) => ({ id: p.id, name: p.name }))} /> : <EmptyState title="This kind of automation no longer exists" />}
        </Panel>
        <Panel title="Preview" description="With your newest matching record. Nothing is sent.">
          {!preview ? <EmptyState title="No matching record yet" description="The preview appears once this has happened for the first time." /> : (
            <div className="space-y-4 text-sm">
              <p><Link href={preview.link.replace(/^\/bo/, base)} className="font-semibold text-primary underline underline-offset-2 hover:text-brand-ink">{preview.subject}</Link></p>
              {preview.settled && <p className="text-muted-foreground">{preview.settled}</p>}
              {preview.steps.length > 0 && (
                <ul className="space-y-1.5">
                  {preview.steps.map((s) => (
                    <li key={s.text} className="flex items-start gap-2">
                      {s.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" role="img" aria-label="True" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" role="img" aria-label="Not true" />}
                      {s.text}
                    </li>
                  ))}
                </ul>
              )}
              <p className="font-medium text-primary">{preview.wouldSend ? "It would send:" : "It would send nothing. Otherwise:"}</p>
              {preview.messages.map((m, i) => (
                <div key={i} className="rounded-xl bg-muted px-3.5 py-3">
                  <p className="text-xs text-muted-foreground">{AUDIENCES[m.to]}</p>
                  <p className="mt-0.5 font-semibold text-primary">{m.title}</p>
                  <p className="mt-1 whitespace-pre-line">{m.body}</p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
