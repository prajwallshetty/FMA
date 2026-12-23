import type { Metadata } from "next";
import { ActionButton } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
import { refundPayment } from "@/modules/rent/actions";
import { listPayments } from "@/modules/rent/service";
import { propertyOptions } from "@/modules/properties/service";

export const metadata: Metadata = { title: "Payments" };

export default async function PaymentsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["amount", "paidAt"], defaultSort: "paidAt" });
  const [{ rows, total }, properties] = await Promise.all([listPayments(actor, list), propertyOptions(actor)]);
  const canRefund = can(actor, "payments.refund");
  return (
    <>
      <PageHeader title="Payments" crumbs={[{ label: "Rent & Payments", href: `${base}/rent` }, { label: "Payments" }]} />
      <Panel flush>
        <DataTable
          basePath={`${base}/payments`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(p) => p.id}
          searchPlaceholder="Search by receipt, invoice or student"
          filters={[{ name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) }]}
          emptyTitle="No payments yet"
          columns={[
            { key: "receipt", label: "Receipt", render: (p) => <a href={`/api/payments/${p.id}/receipt`} className="font-medium text-primary hover:text-brand-ink hover:underline">{p.receiptNumber}</a> },
            { key: "student", label: "Student", render: (p) => p.student.name },
            { key: "invoice", label: "Invoice", hideOnMobile: true, render: (p) => p.invoice.number },
            { key: "method", label: "Method", hideOnMobile: true, render: (p) => titleCase(p.method) },
            { key: "date", label: "Date", sortKey: "paidAt", hideOnMobile: true, render: (p) => formatDate(p.paidAt) },
            { key: "amount", label: "Amount", sortKey: "amount", align: "right", render: (p) => formatMoney(p.amount, p.currency) },
            { key: "status", label: "Status", render: (p) => <StatusBadge status={p.status} /> },
            ...(canRefund ? [{ key: "refund", label: "", align: "right" as const, render: (p: (typeof rows)[number]) => p.status === "COMPLETED" && (
              <ActionButton action={refundPayment} fields={{ id: p.id }} size="sm" variant="ghost" confirm={{ title: "Refund this payment?", description: `${formatMoney(p.amount, p.currency)} is returned in full. This cannot be undone.`, label: "Refund" }}>Refund</ActionButton>
            ) }] : []),
          ]}
        />
      </Panel>
    </>
  );
}
