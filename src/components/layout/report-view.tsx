import { RecordTable } from "@/components/tables/data-table";
import { ReportBars } from "@/components/charts/lazy";
import { AutoSubmitSelect } from "@/components/forms/form";
import { EmptyState, Kpi, KpiGrid, LinkButton, Panel } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addMonths, dateOnly, isoDate, startOfMonth, todayIn } from "@/lib/format";
import type { ListParams } from "@/lib/list";
import type { Actor } from "@/lib/permissions/actor";
import { getSettings } from "@/lib/settings";
import { propertyOptions } from "@/modules/properties/service";
import { availableReports, runReport } from "@/modules/reports/service";

export async function ReportView({ actor, list, basePath }: { actor: Actor; list: ListParams; basePath: string }) {
  const reports = availableReports(actor);
  const today = todayIn((await getSettings()).timeZone);
  const key = reports.find((r) => r.key === list.filter("report"))?.key ?? reports[0]?.key;
  const from = list.filter("from") ?? isoDate(addMonths(startOfMonth(today), -11));
  const to = list.filter("to") ?? isoDate(today);
  const propertyId = list.filter("property");
  const [report, properties] = await Promise.all([runReport(actor, key, { from: dateOnly(from), to: dateOnly(to), propertyId }), propertyOptions(actor)]);
  const query = new URLSearchParams({ from, to, ...(propertyId ? { property: propertyId } : {}) });
  const inputClass = "h-9 w-auto bg-card";
  return (
    <>
      <form action={basePath} className="mb-4 flex flex-wrap items-center gap-2">
        <select name="report" defaultValue={key} aria-label="Report" className="h-9 rounded-lg border border-input bg-card px-2.5 text-sm">
          {reports.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
        </select>
        <Input type="date" name="from" defaultValue={from} aria-label="From" className={inputClass} />
        <Input type="date" name="to" defaultValue={to} aria-label="To" className={inputClass} />
        <AutoSubmitSelect name="property" label="Property" value={propertyId} options={properties.map((p) => ({ value: p.id, label: p.name }))} />
        <Button type="submit" size="lg" variant="outline">Run report</Button>
        <span className="ml-auto flex gap-2">
          <LinkButton variant="outline" download href={`/api/reports/${key}?${query}&format=csv`}>Export CSV</LinkButton>
          <LinkButton variant="outline" download href={`/api/reports/${key}?${query}&format=pdf`}>Export PDF</LinkButton>
        </span>
      </form>
      {report.note && <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{report.note}</p>}
      <KpiGrid>{report.summary.map((s) => <Kpi key={s.label} label={s.label} value={s.value} />)}</KpiGrid>
      {report.chart && report.chart.length > 0 && <Panel title={report.title} className="mb-4"><ReportBars data={report.chart} /></Panel>}
      <Panel flush title="Data">
        {report.rows.length === 0 ? <EmptyState title="No data for these filters" /> : (
          <RecordTable
            rows={report.rows.map((row, index) => ({ row, index }))}
            rowKey={({ index }) => String(index)}
            columns={report.columns.map((c) => ({ key: c.key, label: c.label, align: c.align === "right" ? ("right" as const) : undefined, render: ({ row }: { row: (typeof report.rows)[number] }) => row[c.key] }))}
          />
        )}
      </Panel>
    </>
  );
}
