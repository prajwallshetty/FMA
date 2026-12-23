import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable, type Column } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatMoney } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
import { portfolioOperations } from "@/modules/operations/service";

export const metadata: Metadata = { title: "Operations centre" };

export default async function OperationsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "" });
  const { rows, total, currency } = await portfolioOperations(actor, list);
  type Row = (typeof rows)[number];
  const columns: Column<Row>[] = [
    { key: "name", label: "Property", render: (p) => <Link href={`${base}/properties/${p.id}/operations`} className="font-medium text-primary hover:text-brand-ink">{p.name}<span className="block text-xs font-normal text-muted-foreground">{p.city}</span></Link> },
    { key: "occupancy", label: "Occupied", align: "right", render: (p) => `${p.occupancy}% (${p.occupied}/${p.beds})` },
    ...(can(actor, "rent.read") ? [{ key: "overdue", label: "Overdue rent", align: "right", render: (p: Row) => <span className={p.overdue ? "font-semibold text-destructive" : ""}>{formatMoney(p.overdue ?? 0, currency)}</span> } satisfies Column<Row>] : []),
    ...(can(actor, "cleaning.read") ? [{ key: "cleaning", label: "Cleaning done", align: "right", render: (p: Row) => (p.cleaning?.rate == null ? "No tasks" : `${p.cleaning.rate}%`) } satisfies Column<Row>] : []),
    ...(can(actor, "maintenance.read") ? [{ key: "repairs", label: "Open repairs", align: "right", render: (p: Row) => <span className="inline-flex items-center gap-2">{p.repairs!.open}{p.repairs!.urgent > 0 && <StatusBadge status="URGENT" label={`${p.repairs!.urgent} pressing`} />}</span> } satisfies Column<Row>] : []),
    ...(can(actor, "checkin.read") ? [
      { key: "moves", label: "Moving in / out", align: "right", render: (p: Row) => `${p.arrivals} / ${p.departures}` } satisfies Column<Row>,
      { key: "inspections", label: "Inspections", align: "right", render: (p: Row) => p.inspections } satisfies Column<Row>,
    ] : []),
  ];
  return (
    <>
      <PageHeader title="Operations centre" description="Every property today. Moves and inspections cover the next 14 days, cleaning the last 30." />
      <Panel flush>
        <DataTable basePath={`${base}/operations`} params={list} rows={rows} total={total} rowKey={(p) => p.id} searchPlaceholder="Search property or city" emptyTitle="No properties" columns={columns} />
      </Panel>
    </>
  );
}
