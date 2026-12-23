import type { Metadata } from "next";
import { PlanInspectionForm } from "@/components/forms/plan-inspection";
import { PageHeader, Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { titleCase } from "@/lib/format";
import { assertCan } from "@/lib/permissions/actor";
import { CHECKLISTS } from "@/modules/inspections/service";
import { propertyOptions, roomOptions } from "@/modules/properties/service";
import { RoomInspectionType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Plan an inspection" };

export default async function NewInspectionPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  assertCan(actor, "checkin.write");
  const [properties, rooms, query] = await Promise.all([propertyOptions(actor), roomOptions(actor), searchParams]);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  return (
    <>
      <PageHeader title="Plan an inspection" crumbs={[{ label: "Inspections", href: `${base}/inspections` }, { label: "New" }]} />
      <Panel className="max-w-3xl">
        <PlanInspectionForm
          properties={properties.map((p) => ({ value: p.id, label: p.name }))}
          rooms={rooms.map((r) => ({ value: r.id, label: `Room ${r.roomNumber}`, propertyId: r.propertyId }))}
          types={enumOptions(RoomInspectionType, titleCase)}
          checklists={CHECKLISTS}
          initial={{ propertyId: one(query.property), roomId: one(query.room) }}
        />
      </Panel>
    </>
  );
}
