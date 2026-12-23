import type { Metadata } from "next";
import Link from "next/link";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatMoney, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listRooms, propertyOptions } from "@/modules/properties/service";
import { RoomStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Rooms & Beds" };

export default async function RoomsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["rent"], defaultSort: "" });
  const [{ rows, total }, properties] = await Promise.all([listRooms(actor, list), propertyOptions(actor)]);
  return (
    <>
      <PageHeader
        title="Rooms & Beds"
        description="Manage room types, bed occupancy, monthly rent and allocations."
        actions={<LinkButton href={`${base}/allocations`}>Room Allocations</LinkButton>}
      />
      <Panel flush>
        <DataTable
          basePath={`${base}/rooms`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(r) => r.id}
          searchPlaceholder="Search by room or property"
          filters={[
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
            { name: "status", label: "Status", options: enumOptions(RoomStatus, titleCase) },
          ]}
          emptyTitle="No rooms yet"
          emptyDescription="Open a property to add its rooms and beds."
          columns={[
            { key: "room", label: "Room", render: (r) => <Link href={`${base}/properties/${r.property.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{r.roomNumber}</Link> },
            { key: "property", label: "Property", render: (r) => <Link href={`${base}/properties/${r.property.id}`} className="hover:underline">{r.property.name}</Link> },
            { key: "type", label: "Type", hideOnMobile: true, render: (r) => titleCase(r.type) },
            { key: "beds", label: "Beds", align: "right", hideOnMobile: true, render: (r) => r.stats.beds },
            { key: "occupancy", label: "Occupied / Available", align: "right", render: (r) => `${r.stats.occupied} / ${r.stats.available}` },
            { key: "rent", label: "Rent", sortKey: "rent", align: "right", render: (r) => formatMoney(r.monthlyRent) },
            { key: "status", label: "Status", render: (r) => <StatusBadge status={r.effectiveStatus} /> },
          ]}
        />
      </Panel>
    </>
  );
}
