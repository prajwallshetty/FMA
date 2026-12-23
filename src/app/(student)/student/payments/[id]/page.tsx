import type { Metadata } from "next";
import { ActionForm, Field } from "@/components/forms/form";
import { Facts, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, formatMoney, moneyInput } from "@/lib/format";
import { load } from "@/lib/load";
import { payOnline } from "@/modules/rent/actions";
import { getInvoice } from "@/modules/rent/service";
import { outstanding } from "@/modules/rent/status";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ checkout?: string }> }) {
  const actor = await requireActor("STUDENT");
  const { id } = await params;
  const { checkout } = await searchParams;
  const i = await load(getInvoice(actor, id));
  const balance = outstanding(i);
  return (
    <>
      <PageHeader title={i.number} description={i.description} crumbs={[{ label: "Payments", href: "/student/payments" }, { label: i.number }]} actions={<StatusBadge status={i.status} />} />
      <div className="grid max-w-3xl gap-4">
        {/* This return page only reports state. Only the verified webhook records a payment. */}
        {checkout === "returned" && balance > 0 && <p className="rounded-xl bg-info-soft p-3 text-sm text-brand-ink">If you completed payment, it will appear here as soon as it is confirmed.</p>}
        {checkout === "cancelled" && <p className="rounded-xl bg-muted p-3 text-sm">Payment cancelled. You have not been charged.</p>}
        <Panel title="Summary">
          <Facts items={[["Property", i.property.name], ["Period", `${formatDate(i.periodStart)} to ${formatDate(i.periodEnd)}`], ["Due", formatDate(i.dueDate)], ["Amount", formatMoney(i.amount, i.currency)], ["Paid", formatMoney(i.amountPaid, i.currency)], ["Outstanding", formatMoney(balance, i.currency)]]} />
        </Panel>
        {balance > 0 && (
          <Panel title="Pay online" description="You can pay in full or part.">
            <ActionForm action={payOnline} submit="Continue to secure payment" className="max-w-xs">
              <input type="hidden" name="invoiceId" value={i.id} />
              <Field name="amount" label="Amount" defaultValue={moneyInput(balance)} required />
            </ActionForm>
          </Panel>
        )}
        {i.payments.length > 0 && (
          <Panel title="Payments" flush>
            <ul>{i.payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
                <span>{formatDate(p.paidAt)} · {formatMoney(p.amount, p.currency)}</span>
                <a href={`/api/payments/${p.id}/receipt`} className="text-brand-ink hover:underline">Receipt</a>
              </li>
            ))}</ul>
          </Panel>
        )}
      </div>
    </>
  );
}
