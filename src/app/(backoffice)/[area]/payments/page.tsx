import type { Metadata } from "next";
import { ActionForm, Field } from "@/components/forms/form";
import { RowForm } from "@/components/forms/row-form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, moneyInput, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
import { refundPayment } from "@/modules/rent/actions";
import { netPaid } from "@/modules/rent/status";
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
            { key: "amount", label: "Amount", sortKey: "amount", align: "right", render: (p) => <>{formatMoney(p.amount, p.currency)}{p.refundedAmount > 0 && <span className="block text-xs text-muted-foreground">{formatMoney(p.refundedAmount, p.currency)} refunded</span>}</> },
            { key: "status", label: "Status", render: (p) => <StatusBadge status={p.status} /> },
            ...(canRefund ? [{ key: "refund", label: "", align: "right" as const, render: (p: (typeof rows)[number]) => p.status === "COMPLETED" && (
              <RowForm label="Refund">
                <ActionForm action={refundPayment} submit="Refund">
                  <input type="hidden" name="id" value={p.id} />
                  <Field name="amount" label="Amount to refund" inputMode="decimal" defaultValue={moneyInput(netPaid(p))} required hint="Refunds cannot be undone." />
                </ActionForm>
              </RowForm>
            ) }] : []),
          ]}
        />
      </Panel>
    </>
  );
}
