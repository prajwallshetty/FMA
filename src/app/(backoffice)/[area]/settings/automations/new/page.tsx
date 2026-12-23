import type { Metadata } from "next";
import { Zap } from "lucide-react";
import { RuleForm } from "@/components/automation/rule-form";
import { LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { TRIGGERS, triggerDef } from "@/modules/automation/definitions";
import { propertyOptions } from "@/modules/properties/service";

export const metadata: Metadata = { title: "New automation" };

export default async function NewAutomation({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = (await searchParams).trigger;
  const trigger = typeof raw === "string" ? raw : "";
  const def = triggerDef(trigger);
  const root = `${base}/settings/automations`;
  const crumbs = [{ label: "Automations", href: root }, { label: "New" }];
  if (!def) {
    return (
      <>
        <PageHeader title="New automation" description="Choose what should start it." crumbs={crumbs} />
        <Panel flush className="max-w-2xl">
          <ul>{Object.entries(TRIGGERS).map(([key, t]) => <li key={key}><ListRow href={`${root}/new?trigger=${key}`} icon={<Zap className="size-4 text-brand-ink" aria-hidden />} title={t.label} meta={`When ${t.when}`} /></li>)}</ul>
        </Panel>
      </>
    );
  }
  const properties = await propertyOptions(actor);
  return (
    <>
      <PageHeader title={def.label} description="It stays switched off until you have checked it." crumbs={crumbs} actions={<LinkButton href={`${root}/new`} variant="outline">Choose something else</LinkButton>} />
      <Panel className="max-w-3xl"><RuleForm rule={{ name: "", trigger, delayMinutes: 0, conditions: [], actions: [], propertyIds: [] }} properties={properties.map((p) => ({ id: p.id, name: p.name }))} /></Panel>
    </>
  );
}
