import type { Metadata } from "next";
import { PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { adminPage } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { operationsOverview } from "@/modules/monitoring/service";

export const metadata: Metadata = { title: "System health" };

const words = (value: string) => titleCase(value.replace(/[-.]/g, "_"));

function Rows({ items, empty }: { items: { key: string; label: string; note?: string; status?: string }[]; empty?: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {items.map((item) => (
        <li key={item.key} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
          <span className="min-w-0">
            <span className="block font-medium break-words text-primary">{item.label}</span>
            {item.note && <span className="block text-xs break-words text-muted-foreground">{item.note}</span>}
          </span>
          {item.status && <StatusBadge status={item.status} />}
        </li>
      ))}
    </ul>
  );
}

export default async function HealthPage({ params }: { params: Promise<{ area: string }> }) {
  const { actor } = await adminPage(params);
  const o = await operationsOverview(actor);
  const failing = o.checks.filter((c) => !c.ok).length;
  const when = (date: Date | null) => (date ? formatDateTime(date) : "None reported");
  return (
    <>
      <PageHeader title="System health" description={failing ? `${failing} of ${o.checks.length} checks need attention.` : `All ${o.checks.length} checks pass.`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Service health">
          <Rows items={o.checks.map((c) => ({ key: c.name, label: words(c.name), note: c.detail, status: c.ok ? "PASS" : "FAIL" }))} />
        </Panel>
        <div className="grid content-start gap-4">
          <Panel title="Backups" description="Reported by the nightly backup, which also restores what it saved.">
            <Rows
              items={[
                { key: "passed", label: "Last successful", note: when(o.backups.passed) },
                { key: "failed", label: "Last failed", note: when(o.backups.failed) },
              ]}
            />
          </Panel>
          <Panel title="Services">
            <Rows
              items={[
                { key: "payments", label: "Card payments", note: `${o.payments.state}${o.payments.unfinished ? `. ${o.payments.unfinished} payment pages never finished.` : ""}` },
                { key: "storage", label: "File storage", note: `${o.storage.adapter === "s3" ? "Cloud bucket" : "This server's disk"}, test file in ${o.storage.ms} ms`, status: o.storage.ok ? "PASS" : "FAIL" },
                { key: "database", label: "Database", note: o.checks.find((c) => c.name === "database")?.detail, status: o.checks.find((c) => c.name === "database")?.ok ? "PASS" : "FAIL" },
                ...(o.scanner === null ? [{ key: "scanner", label: "Virus scanner", note: "Not set up" }] : [{ key: "scanner", label: "Virus scanner", note: "Uploads are scanned", status: o.scanner ? "PASS" : "FAIL" }]),
              ]}
            />
          </Panel>
        </div>
        <Panel title="Failed jobs" description="Last 7 days">
          <Rows empty="No job has failed." items={o.jobs.map((j) => ({ key: j.id, label: words(j.job), note: formatDateTime(j.startedAt) }))} />
        </Panel>
        <Panel title="Failed notifications" description="Last 7 days">
          <Rows
            empty="Everything was delivered."
            items={[
              ...o.notifications.map((n) => ({ key: n.id, label: `Email: ${words(n.type)}`, note: formatDateTime(n.createdAt) })),
              ...o.messages.map((m) => ({ key: m.id, label: `WhatsApp${m.templateKey ? `: ${words(m.templateKey)}` : " message"}`, note: formatDateTime(m.createdAt) })),
            ]}
          />
        </Panel>
        <Panel title="Failed webhooks" description="Last 7 days">
          <Rows empty="No report from a provider has failed." items={o.webhooks.map((w) => ({ key: w.id, label: `${words(w.provider)}: ${w.type}`, note: formatDateTime(w.receivedAt) }))} />
        </Panel>
        <Panel title="Recent server errors" description="Where and when. The full report is in the server log under the same reference.">
          <Rows empty="No server errors in the last 7 days." items={o.errors.map((e) => ({ key: e.id, label: `${e.name} at ${e.route}`, note: `${e.method} · ${formatDateTime(e.occurredAt)}${e.digest ? ` · reference ${e.digest}` : ""}` }))} />
        </Panel>
        <Panel title="Configuration" description="Settings on the server. Values are never shown." className="lg:col-span-2">
          <Rows items={o.config.map((c) => ({ key: c.name, label: c.name, note: c.detail, status: c.ok ? "PASS" : c.level === "error" ? "FAIL" : "WARNING" }))} />
        </Panel>
      </div>
    </>
  );
}
