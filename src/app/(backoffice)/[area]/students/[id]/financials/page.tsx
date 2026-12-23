import type { Metadata } from "next";
import { CircleAlert, Clock, Euro, ShieldCheck } from "lucide-react";
import { EmptyState, Facts, Kpi, KpiGrid, LinkButton, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { financialData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student financials" };

export default async function StudentFinancials({ params }: RecordProps) {
  const { actor } = await backOffice(params);
  const { id } = await params;
  const f = await load(financialData(actor, id));
  const currency = f.agreement?.currency ?? f.invoices[0]?.currency ?? "EUR";
  return (
    <div className="grid gap-4">
      <KpiGrid className="mb-0 sm:mb-0">
        <Kpi label="Monthly rent" value={f.agreement ? formatMoney(f.agreement.monthlyRent, currency) : "—"} icon={Euro} tone="navy" />
        <Kpi label="Deposit" value={f.agreement ? formatMoney(f.agreement.depositAmount, currency) : "—"} icon={ShieldCheck} tone="brand" />
        <Kpi label="Pending" value={formatMoney(f.pending, currency)} hint="Open invoices" icon={Clock} tone={f.pending ? "warning" : "default"} />
        <Kpi label="Overdue" value={formatMoney(f.overdue, currency)} hint={f.overdueCount ? `${f.overdueCount} invoice${f.overdueCount === 1 ? "" : "s"}` : "Nothing overdue"} icon={CircleAlert} tone={f.overdue ? "danger" : "success"} />
      </KpiGrid>

      <Panel title="Invoices" flush>
        {f.invoices.length === 0 ? (
          <EmptyState title="No invoices yet" description="Invoices are generated from the rent schedule once an agreement is active." />
        ) : (
          <ul>
            {f.invoices.map((i) => (
              <ListRow
                key={i.id}
                title={`${i.number} · ${i.description}`}
                meta={`Due ${formatDate(i.dueDate)}${i.amountPaid ? ` · ${formatMoney(i.amountPaid, i.currency)} paid` : ""}`}
                trailing={
                  <span className="flex flex-col items-end gap-1">
                    <span className="tabular text-sm font-semibold">{formatMoney(i.amount, i.currency)}</span>
                    <StatusBadge status={i.status} />
                  </span>
                }
              />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Payment history and receipts" flush>
        {f.payments.length === 0 ? (
          <EmptyState title="No payments yet" />
        ) : (
          <ul>
            {f.payments.map((p) => (
              <ListRow
                key={p.id}
                title={`${formatMoney(p.amount, p.currency)} · ${p.invoice.number}`}
                meta={`${formatDate(p.paidAt)} · ${p.method.replace(/_/g, " ").toLowerCase()} · ${p.receiptNumber}`}
                trailing={
                  <span className="flex items-center gap-2">
                    {p.status === "REFUNDED" && <StatusBadge status="REFUNDED" tone="neutral" />}
                    <LinkButton href={`/api/payments/${p.id}/receipt`} variant="outline" size="sm">Receipt</LinkButton>
                  </span>
                }
              />
            ))}
          </ul>
        )}
      </Panel>

      {f.agreement && (
        <Panel title="Rent terms">
          <Facts items={[["Agreement", f.agreement.reference], ["Status", <StatusBadge key="s" status={f.agreement.status} />], ["Period", `${formatDate(f.agreement.startDate)} to ${formatDate(f.agreement.endDate)}`], ["Total received", formatMoney(f.paid, currency)]]} />
        </Panel>
      )}
    </div>
  );
}
