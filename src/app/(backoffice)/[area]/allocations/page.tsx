import type { Metadata } from "next";
import Link from "next/link";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listAllocations } from "@/modules/allocations/service";
import { propertyOptions } from "@/modules/properties/service";
import { AllocationStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Allocations" };

export default async function AllocationsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["start", "createdAt"], defaultSort: "createdAt" });
  const [{ rows, total }, properties] = await Promise.all([listAllocations(actor, list), propertyOptions(actor)]);
  return (
    <>
      <PageHeader title="Room Allocations" actions={<LinkButton href={`${base}/allocations/new`}>Allocate room</LinkButton>} />
      <Panel flush>
        <DataTable
          basePath={`${base}/allocations`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(a) => a.id}
          searchPlaceholder="Search by student or room"
          filters={[
            { name: "status", label: "Status", options: enumOptions(AllocationStatus, titleCase) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
          ]}
          emptyTitle="No allocations yet"
          columns={[
            { key: "student", label: "Student", render: (a) => <Link href={`${base}/allocations/${a.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{a.student.name}</Link> },
            { key: "property", label: "Property", hideOnMobile: true, render: (a) => a.bed.room.property.name },
            { key: "room", label: "Room & Bed", render: (a) => `${a.bed.room.roomNumber}, ${a.bed.label}` },
            { key: "start", label: "Start", sortKey: "start", hideOnMobile: true, render: (a) => formatDate(a.startDate) },
            { key: "end", label: "End", hideOnMobile: true, render: (a) => formatDate(a.endDate) },
            { key: "status", label: "Status", render: (a) => <StatusBadge status={a.status} /> },
          ]}
        />
      </Panel>
    </>
  );
}
