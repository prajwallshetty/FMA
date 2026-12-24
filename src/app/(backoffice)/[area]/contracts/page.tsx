import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listContracts } from "@/modules/contracts/service";
import { ContractStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Contracts" };

export default async function ContractsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "createdAt" });
  const { rows, total } = await listContracts(actor, list);
  return (
    <>
      <PageHeader title="Agreements & E-Sign" description="Student and landlord agreements with verified signature status." />
      <Panel flush>
        <DataTable
          basePath={`${base}/contracts`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(c) => c.id}
          searchPlaceholder="Search by reference, student or landlord"
          filters={[{ name: "status", label: "Status", options: enumOptions(ContractStatus, titleCase) }]}
          emptyTitle="No agreements yet"
          emptyDescription="Agreements are created on room allocation or from Documents & E-Sign."
          columns={[
            { key: "ref", label: "Reference", render: (c) => <Link href={`${base}/contracts/${c.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{c.reference ?? c.agreement?.reference ?? c.id.slice(-8)}</Link> },
            { key: "title", label: "Agreement", hideOnMobile: true, render: (c) => `${c.title} (${titleCase(c.type)})` },
            { key: "recipient", label: "Recipient", render: (c) => c.student?.name ?? c.landlord?.contactName ?? "—" },
            { key: "property", label: "Property", hideOnMobile: true, render: (c) => c.agreement?.property.name ?? c.property?.name ?? "—" },
            { key: "rent", label: "Rent", align: "right", hideOnMobile: true, render: (c) => (c.agreement ? formatMoney(c.agreement.monthlyRent, c.agreement.currency) : "—") },
            { key: "sent", label: "Sent", hideOnMobile: true, render: (c) => formatDate(c.sentAt) },
            { key: "status", label: "Status", render: (c) => <StatusBadge status={c.status} /> },
          ]}
        />
      </Panel>
    </>
  );
}
