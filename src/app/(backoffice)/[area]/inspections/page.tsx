import type { Metadata } from "next";
import Link from "next/link";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
import { inspectionState } from "@/modules/inspections/state";
import { listInspections } from "@/modules/inspections/service";
import { propertyOptions } from "@/modules/properties/service";
import { RoomInspectionResult, RoomInspectionStatus, RoomInspectionType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Inspections" };

export default async function InspectionsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["scheduledFor"], defaultSort: "scheduledFor" });
  const [{ rows, total }, properties] = await Promise.all([listInspections(actor, list), propertyOptions(actor)]);
  return (
    <>
      <PageHeader title="Inspections" description="Planned visits to rooms and buildings, and what they found." actions={can(actor, "checkin.write") && <LinkButton href={`${base}/inspections/new`}>Plan an inspection</LinkButton>} />
      <Panel flush>
        <DataTable
          basePath={`${base}/inspections`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(r) => r.id}
          searchPlaceholder="Search property or room"
          filters={[
            { name: "status", label: "Status", options: [...enumOptions(RoomInspectionStatus, titleCase), { value: "OVERDUE", label: "Overdue" }] },
            { name: "result", label: "Result", options: enumOptions(RoomInspectionResult, titleCase) },
            { name: "type", label: "Kind", options: enumOptions(RoomInspectionType, titleCase) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
          ]}
          emptyTitle="No inspections"
          emptyDescription="Plan one, and the residents are told when to expect you."
          columns={[
            { key: "place", label: "Where", render: (r) => <Link href={`${base}/inspections/${r.id}`} className="font-medium text-primary hover:text-brand-ink">{r.property.name}{r.room ? `, room ${r.room.roomNumber}` : ", whole property"}</Link> },
            { key: "type", label: "Kind", render: (r) => titleCase(r.type) },
            { key: "when", label: "When", sortKey: "scheduledFor", render: (r) => formatDateTime(r.scheduledFor) },
            { key: "status", label: "Status", render: (r) => <StatusBadge status={inspectionState(r)} /> },
          ]}
        />
      </Panel>
    </>
  );
}
