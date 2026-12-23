import type { Metadata } from "next";
import Link from "next/link";
import { History, Plus } from "lucide-react";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { RuleToggle } from "@/components/messaging/rule-toggle";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime } from "@/lib/format";
import { toggleAutomation } from "@/modules/automation/actions";
import { delayLabel, triggerDef } from "@/modules/automation/definitions";
import { listRules } from "@/modules/automation/service";

export const metadata: Metadata = { title: "Automations" };

export default async function AutomationsPage({ params }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const rules = await listRules(actor);
  const root = `${base}/settings/automations`;
  return (
    <>
      <PageHeader
        title="Automations"
        description="When something happens, check it and tell the right people."
        actions={
          <>
            <LinkButton href={`${root}/history`} variant="outline"><History className="size-4" aria-hidden />History</LinkButton>
            <LinkButton href={`${root}/new`}><Plus className="size-4" aria-hidden />New automation</LinkButton>
          </>
        }
      />
      <p className="mb-4 max-w-4xl rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground">
        Automations react to events, such as rent becoming overdue. Messages on fixed days, such as a week before check-in, are set under <Link href={`${base}/settings/reminders`} className="text-brand-ink underline underline-offset-2">Reminders</Link>. A switched-on automation only acts on events from then on.
      </p>
      <Panel flush className="max-w-4xl">
        <ul>
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 border-b border-border px-4 py-3.5 last:border-0 sm:px-5">
              <Link href={`${root}/${r.id}`} className="group min-w-0 flex-1">
                <span className="block text-sm font-semibold text-primary group-hover:text-brand-ink">{r.name}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {triggerDef(r.trigger)?.label ?? r.trigger} · {delayLabel(r.delayMinutes)}
                  {r.lastRunAt ? ` · last ran ${formatDateTime(r.lastRunAt)}` : " · has not run yet"}
                </span>
                {(r.waiting > 0 || r.failed > 0) && (
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {r.waiting > 0 && <StatusBadge status="PENDING" label={`${r.waiting} waiting`} />}
                    {r.failed > 0 && <StatusBadge status="FAILED" label={`${r.failed} failed`} />}
                  </span>
                )}
              </Link>
              <RuleToggle id={r.id} name={r.name} enabled={r.enabled} toggle={toggleAutomation} />
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
