import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatMoney, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listRooms, propertyOptions } from "@/modules/properties/service";

export const metadata: Metadata = { title: "Rooms & Beds" };

export default async function RoomsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["rent"], defaultSort: "" });
  const [{ rows, total }, properties] = await Promise.all([listRooms(actor, list), propertyOptions(actor)]);
  return (
    <>
      <PageHeader title="Rooms & Beds" description="Rooms across your properties. Add rooms from a property page." />
      <Panel flush>
        <DataTable
          basePath={`${base}/rooms`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(r) => r.id}
          searchPlaceholder="Search by room or property"
          filters={[{ name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) }]}
          emptyTitle="No rooms yet"
          emptyDescription="Open a property to add its rooms."
          columns={[
            { key: "room", label: "Room", render: (r) => <span className="font-medium text-primary">{r.roomNumber}</span> },
            { key: "property", label: "Property", render: (r) => <Link href={`${base}/properties/${r.property.id}`} className="hover:underline">{r.property.name}</Link> },
            { key: "type", label: "Type", hideOnMobile: true, render: (r) => titleCase(r.type) },
            { key: "beds", label: "Beds", align: "right", hideOnMobile: true, render: (r) => r.stats.beds },
            { key: "available", label: "Available", align: "right", render: (r) => r.stats.available },
            { key: "rent", label: "Rent", sortKey: "rent", align: "right", render: (r) => formatMoney(r.monthlyRent) },
            { key: "status", label: "Status", hideOnMobile: true, render: (r) => <StatusBadge status={r.stats.available > 0 ? "AVAILABLE" : "FULL"} label={r.stats.available > 0 ? "Available" : "Full"} tone={r.stats.available > 0 ? "success" : "neutral"} /> },
          ]}
        />
      </Panel>
    </>
  );
}
