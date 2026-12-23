import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Ban, CheckCircle2, CircleDashed, ClipboardList, Hourglass, XCircle } from "lucide-react";
import { ActionButton, AutoSubmitSelect } from "@/components/forms/form";
import { FilterBar } from "@/components/layout/filter-bar";
import { EmptyState, Facts, Kpi, KpiGrid, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { runChecks } from "@/modules/verification/actions";
import { MODULES } from "@/modules/verification/catalogue";
import { METHOD_LABEL } from "@/modules/verification/labels";
import { verificationOverview } from "@/modules/verification/service";
import { VerificationStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "System verification" };

const WORKFLOWS = ["Student onboarding", "Landlord onboarding", "Rent", "Cleaning", "Maintenance", "E-signature", "WhatsApp and reminders", "Check-in and check-out", "Mobile"];
const version = (commit: string | null | undefined, dirty?: boolean) => (commit ? `version ${commit.slice(0, 7)}${dirty ? " with uncommitted changes" : ""}` : "unknown version");

export default async function VerificationPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  if (actor.role !== "ADMIN") notFound();
  const list = parseList(await searchParams, { sortable: [], defaultSort: "" });
  const v = await verificationOverview(actor);
  const status = list.filter("status"), moduleKey = list.filter("module"), workflow = list.filter("workflow");
  const shown = v.modules
    .map((m) => ({ ...m, visible: m.cases.filter((c) => (!status || c.status === status) && (!moduleKey || c.module === moduleKey) && (!workflow || c.workflow === workflow)) }))
    .filter((m) => m.visible.length > 0);
  const filtered = Boolean(status || moduleKey || workflow);
  const outdated = v.lastTests?.commit && v.running && v.lastTests.commit !== v.running;

  return (
    <>
      <PageHeader
        title="System verification"
        description="What has been tested, by whom, and what is still open. Nothing counts as passed until a result is recorded."
        actions={<ActionButton action={runChecks} size="lg" variant="default">Run deployment checks</ActionButton>}
      />
      {outdated && (
        <p className="mb-4 rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3 text-sm font-medium text-warning">
          This site runs {version(v.running)}, but the last full test run was for {version(v.lastTests?.commit)}. Run the tests again before relying on these results.
        </p>
      )}
      <KpiGrid className="lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Test cases" value={v.totals.total} icon={ClipboardList} tone="navy" />
        <Kpi label="Passed" value={v.totals.pass} href={`${base}/settings/verification?status=PASS`} icon={CheckCircle2} tone="success" />
        <Kpi label="Failed" value={v.totals.fail} href={`${base}/settings/verification?status=FAIL`} icon={XCircle} tone={v.totals.fail ? "danger" : "default"} />
        <Kpi label="Blocked" value={v.totals.blocked} hint="Waiting for something outside the code" href={`${base}/settings/verification?status=BLOCKED`} icon={Ban} tone="warning" />
        <Kpi label="Not tested" value={v.totals.notTested} href={`${base}/settings/verification?status=NOT_TESTED`} icon={CircleDashed} />
        <Kpi label="In progress" value={v.totals.inProgress} href={`${base}/settings/verification?status=IN_PROGRESS`} icon={Hourglass} />
      </KpiGrid>

      <div className="mb-4 grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Latest runs">
          <Facts
            items={[
              ["This site", `${v.environment}, ${version(v.running)}`],
              ["Last result recorded", v.lastExecution ? formatDateTime(v.lastExecution) : "Never"],
              ["Last full test run", v.lastTests ? `${formatDateTime(v.lastTests.finishedAt)}, ${version(v.lastTests.commit, v.lastTests.dirty)}` : "Never"],
              ["Last successful build", v.lastBuild ? `${formatDateTime(v.lastBuild.finishedAt)}, ${version(v.lastBuild.commit, v.lastBuild.dirty)}` : "None recorded"],
              ["Last deployment check", v.lastCheck ? `${formatDateTime(v.lastCheck.finishedAt)} on ${v.lastCheck.environment}, by ${v.lastCheck.recordedBy}` : "Never run"],
            ]}
          />
        </Panel>
        <Panel title="Open critical issues" flush>
          {v.critical.length === 0 ? (
            <EmptyState title="No critical test is failing" description={v.totals.notTested + v.totals.blocked > 0 ? `${v.cases.filter((c) => c.critical && (c.status === "NOT_TESTED" || c.status === "BLOCKED" || c.status === "IN_PROGRESS")).length} critical tests still have no pass.` : undefined} />
          ) : (
            <ul>{v.critical.map((c) => <li key={c.id}><ListRow href={`${base}/settings/verification/${c.id}`} title={`${c.id} ${c.name}`} meta={c.latest?.failure?.split("\n")[0]} trailing={<StatusBadge status="FAIL" />} /></li>)}</ul>
          )}
        </Panel>
      </div>

      <FilterBar action={`${base}/settings/verification`} summary={filtered ? "Filtered" : "All tests"}>
        <AutoSubmitSelect name="status" label="Status" value={status} options={enumOptions(VerificationStatus, titleCase)} />
        <AutoSubmitSelect name="module" label="Module" value={moduleKey} options={MODULES.map(([value, label]) => ({ value, label }))} />
        <AutoSubmitSelect name="workflow" label="Workflow" value={workflow} options={WORKFLOWS.map((name, i) => ({ value: String(i + 1).padStart(2, "0"), label: `TEST 0${i + 1} ${name}` }))} />
      </FilterBar>

      <div className="grid gap-4">
        {shown.length === 0 && <Panel><EmptyState title="No tests match these filters" /></Panel>}
        {shown.map((m) => {
          const passed = m.cases.filter((c) => c.status === "PASS").length;
          return (
            <Panel key={m.key} title={`${MODULES.findIndex(([k]) => k === m.key) + 1}. ${m.name}`} description={`${passed} of ${m.cases.length} passed`} flush>
              <ul>
                {m.visible.map((c) => (
                  <li key={c.id}>
                    <Link href={`${base}/settings/verification/${c.id}`} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-border px-4 py-3 transition-colors hover:bg-muted/60 sm:px-5">
                      <span className="min-w-0 flex-1 basis-60">
                        <span className="block text-sm font-medium text-primary"><span className="tabular mr-2 text-muted-foreground">{c.id}</span>{c.name}{c.critical && <span className="ml-2 text-xs font-semibold text-brand-ink">Critical</span>}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {c.latest ? `${METHOD_LABEL[c.latest.method]} on ${c.latest.environment}, ${formatDateTime(c.latest.executedAt)}` : "No result recorded"}
                          {c.retest !== "Not needed" && ` · ${c.retest}`}
                        </span>
                      </span>
                      <StatusBadge status={c.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          );
        })}
      </div>
    </>
  );
}
