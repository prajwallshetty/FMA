import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { retryAutomation } from "@/modules/automation/actions";
import { triggerDef } from "@/modules/automation/definitions";
import { listRules, runHistory } from "@/modules/automation/service";
import { AutomationRunStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Automation history" };

const LABEL: Record<AutomationRunStatus, string> = { PENDING: "Waiting", SUCCEEDED: "Done", SKIPPED: "Nothing to do", FAILED: "Failed" };

export default async function AutomationHistory({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "" });
  const [{ rows, total }, rules] = await Promise.all([runHistory(actor, list), listRules(actor)]);
  const root = `${base}/settings/automations`;
  return (
    <>
      <PageHeader title="Automation history" description="What each automation checked, whom it told and whether the message arrived." crumbs={[{ label: "Automations", href: root }, { label: "History" }]} />
      <Panel flush>
        <DataTable
          basePath={`${root}/history`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(r) => r.id}
          filters={[
            { name: "status", label: "Result", options: enumOptions(AutomationRunStatus, (s) => LABEL[s as AutomationRunStatus]) },
            { name: "rule", label: "Automation", options: rules.map((r) => ({ value: r.id, label: r.name })) },
          ]}
          emptyTitle="Nothing has run yet"
          emptyDescription="Runs appear here as soon as something happens that an automation reacts to."
          columns={[
            { key: "rule", label: "Automation", render: (r) => <><Link href={`${root}/${r.ruleId}`} className="font-medium text-primary hover:text-brand-ink">{r.rule.name}</Link><span className="block text-xs font-normal text-muted-foreground">{triggerDef(r.rule.trigger)?.label}</span></> },
            { key: "subject", label: "About", render: (r) => r.subject ?? "—" },
            { key: "status", label: "Result", render: (r) => <StatusBadge status={r.status} label={LABEL[r.status]} /> },
            { key: "when", label: "When", render: (r) => (r.status === "PENDING" ? `Due ${formatDateTime(r.scheduledFor)}` : formatDateTime(r.finishedAt)) },
            {
              key: "steps", label: "", render: (r) => (
                <div className="max-w-xl space-y-1 text-xs whitespace-normal text-muted-foreground">
                  {r.steps.map((s, i) => (
                    <p key={i}>
                      {s.kind === "condition" ? `${s.text}: ${s.ok ? "yes" : "no"}` : s.text}
                      {s.email.map((m) => <span key={m.status}> · Email: {m.count > 1 ? `${m.count} ` : ""}{titleCase(m.status)}</span>)}
                      {s.whatsapp && <span> · WhatsApp: {s.whatsapp.status === "SIMULATED" ? "not sent (test mode)" : titleCase(s.whatsapp.status)}</span>}
                    </p>
                  ))}
                  {r.error && <p className="text-destructive">{r.status === "PENDING" ? "Will be tried again. " : ""}{r.error}</p>}
                  {r.status === "FAILED" && <ActionButton action={retryAutomation} fields={{ id: r.id }} size="sm">Try again</ActionButton>}
                </div>
              ),
            },
          ]}
        />
      </Panel>
    </>
  );
}
