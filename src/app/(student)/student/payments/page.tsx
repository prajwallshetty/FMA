import type { Metadata } from "next";
import Link from "next/link";
import { Kpi, KpiGrid, PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, formatMoney } from "@/lib/format";
import { parseList, type RawParams } from "@/lib/list";
import { listInvoices, listPayments, studentFinancials } from "@/modules/rent/service";
import { outstanding } from "@/modules/rent/status";

export const metadata: Metadata = { title: "Payments" };

export default async function StudentPayments({ searchParams }: { searchParams: Promise<RawParams> }) {
  const actor = await requireActor("STUDENT");
  const list = parseList(await searchParams, { sortable: [], defaultSort: "dueDate" });
  const [invoices, payments, money] = await Promise.all([listInvoices(actor, list), listPayments(actor, parseList({}, { sortable: [], defaultSort: "paidAt" })), studentFinancials(actor)]);
  return (
    <>
      <PageHeader title="Payments" />
      <KpiGrid>
        <Kpi label="Outstanding balance" value={formatMoney(money.outstanding)} tone={money.outstanding ? "warning" : undefined} />
        <Kpi label="Next due" value={money.next ? formatDate(money.next.dueDate) : "—"} />
      </KpiGrid>
      <Panel title="Invoices" flush className="mb-4">
        <DataTable basePath="/student/payments" params={list} rows={invoices.rows} total={invoices.total} rowKey={(i) => i.id} emptyTitle="No invoices yet"
          columns={[
            { key: "number", label: "Invoice", render: (i) => <Link href={`/student/payments/${i.id}`} className="font-medium text-primary hover:underline">{i.number}</Link> },
            { key: "due", label: "Due", render: (i) => formatDate(i.dueDate) },
            { key: "balance", label: "Outstanding", align: "right", render: (i) => formatMoney(outstanding(i), i.currency) },
            { key: "status", label: "Status", render: (i) => <StatusBadge status={i.status} /> },
          ]} />
      </Panel>
      <Panel title="Payment history" flush>
        <DataTable basePath="/student/payments" params={parseList({}, { sortable: [], defaultSort: "" })} rows={payments.rows} total={payments.total} rowKey={(p) => p.id} emptyTitle="No payments yet"
          columns={[
            { key: "date", label: "Date", render: (p) => formatDate(p.paidAt) },
            { key: "invoice", label: "Invoice", hideOnMobile: true, render: (p) => p.invoice.number },
            { key: "amount", label: "Amount", align: "right", render: (p) => formatMoney(p.amount, p.currency) },
            { key: "receipt", label: "Receipt", render: (p) => <a href={`/api/payments/${p.id}/receipt`} className="text-brand-ink hover:underline">Download</a> },
          ]} />
      </Panel>
    </>
  );
}
