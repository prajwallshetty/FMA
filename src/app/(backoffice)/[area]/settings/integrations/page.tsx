import type { Metadata } from "next";
import { ActionButton } from "@/components/forms/form";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { RecordTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice } from "@/lib/backoffice";
import { db } from "@/lib/database/client";
import { formatDateTime } from "@/lib/format";
import { integrationStatuses } from "@/lib/integrations/registry";
import { runJobsNow } from "@/modules/jobs/actions";
import { recentJobRuns } from "@/modules/jobs/service";
import { syncAccounting } from "@/modules/rent/actions";

export const metadata: Metadata = { title: "Integrations" };

export default async function IntegrationsPage({ params }: { params: Promise<{ area: string }> }) {
  await backOffice(params);
  const [config, jobs, webhooks] = await Promise.all([db.integrationConfiguration.findMany(), recentJobRuns(), db.webhookEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 8 })]);
  return (
    <>
      <PageHeader title="Integrations" description="Sandbox adapters simulate the provider. Live means credentials are set, not that the connection has been verified." />
      <Panel flush className="mb-4">
        <RecordTable
          rows={integrationStatuses().map((i) => ({ ...i, row: config.find((c) => c.provider === i.key) }))}
          rowKey={(i) => i.key}
          columns={[
            { key: "name", label: "Integration", render: (i) => <span className="font-medium text-primary">{i.name}</span> },
            { key: "purpose", label: "Purpose", render: (i) => i.purpose },
            { key: "adapter", label: "Adapter", render: (i) => i.adapter },
            { key: "mode", label: "Mode", render: (i) => <StatusBadge status={i.mode === "live" ? "LIVE" : "SANDBOX"} /> },
            { key: "last", label: "Last event", render: (i) => i.row?.lastError ?? formatDateTime(i.row?.lastEventAt) },
          ]}
        />
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Accounting">
          <div className="flex flex-wrap gap-2"><ActionButton action={syncAccounting} size="lg">Sync now</ActionButton><LinkButton download variant="outline" href="/api/accounting/datev">Download DATEV-style CSV</LinkButton></div>
        </Panel>
        <Panel title="Scheduled jobs" actions={<ActionButton action={runJobsNow} size="sm">Run now</ActionButton>}>
          {jobs.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : (
            <ul className="space-y-1.5 text-sm">{jobs.map((j) => <li key={j.id} className="flex items-center justify-between gap-2"><span>{j.job}</span><span className="flex items-center gap-2 text-xs text-muted-foreground">{formatDateTime(j.startedAt)}<StatusBadge status={j.status} /></span></li>)}</ul>
          )}
        </Panel>
        <Panel title="Recent webhooks" className="lg:col-span-2">
          {webhooks.length === 0 ? <p className="text-sm text-muted-foreground">None received yet.</p> : (
            <ul className="space-y-1.5 text-sm">{webhooks.map((w) => <li key={w.id} className="flex items-center justify-between gap-2"><span>{w.provider} · {w.type}</span><StatusBadge status={w.status} /></li>)}</ul>
          )}
        </Panel>
      </div>
    </>
  );
}
