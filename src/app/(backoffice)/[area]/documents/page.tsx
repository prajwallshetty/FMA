import type { Metadata } from "next";
import { FileCheck2, FileClock, FilePen, FileX2 } from "lucide-react";
import { Kpi, KpiGrid, LinkButton, PageHeader } from "@/components/layout/page";
import { DocumentsPanel } from "@/components/layout/shared-lists";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { parseList } from "@/lib/list";
import { contractSummary } from "@/modules/contracts/service";
import { can } from "@/lib/permissions/actor";
import { landlordOptions } from "@/modules/landlords/service";
import { propertyOptions } from "@/modules/properties/service";
import { studentOptions } from "@/modules/students/service";

export const metadata: Metadata = { title: "Documents & E-Sign" };

export default async function DocumentsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "" });
  const signing = can(actor, "agreements.read");
  const [students, properties, landlords, contracts] = await Promise.all([
    studentOptions(actor),
    propertyOptions(actor),
    landlordOptions(actor),
    signing ? contractSummary(actor) : null,
  ]);
  return (
    <>
      <PageHeader
        title="Documents & E-Sign"
        description="Contracts, agreements and check-in paperwork. Links expire after five minutes and every download is logged."
        actions={signing ? <LinkButton href={`${base}/contracts`} variant="outline">Open contracts</LinkButton> : undefined}
      />
      {contracts && (
        <KpiGrid>
          <Kpi label="Awaiting signature" value={contracts.awaiting} hint="Sent, viewed or part signed" href={`${base}/contracts?status=SENT`} icon={FileClock} tone={contracts.awaiting ? "warning" : "default"} />
          <Kpi label="Signed" value={contracts.signed} hint="Fully executed contracts" href={`${base}/contracts?status=SIGNED`} icon={FileCheck2} tone="success" />
          <Kpi label="Drafts" value={contracts.drafts} hint="Not yet sent for signature" href={`${base}/contracts?status=DRAFT`} icon={FilePen} tone="brand" />
          <Kpi label="Expired" value={contracts.expired} hint="Signature window closed" href={`${base}/contracts?status=EXPIRED`} icon={FileX2} tone={contracts.expired ? "danger" : "default"} />
        </KpiGrid>
      )}
      <DocumentsPanel
        actor={actor}
        params={list}
        basePath={`${base}/documents`}
        linkOptions={{
          students: students.map((s) => ({ value: s.id, label: s.user.name })),
          properties: properties.map((p) => ({ value: p.id, label: p.name })),
          landlords: landlords.map((l) => ({ value: l.id, label: l.companyName ?? l.contactName })),
        }}
      />
    </>
  );
}
