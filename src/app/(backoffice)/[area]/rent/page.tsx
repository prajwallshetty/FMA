import type { Metadata } from "next";
import { ActionButton, ActionForm, BulkBar, Field, RowCheckbox } from "@/components/forms/form";
import { RowForm } from "@/components/forms/row-form";
import { EmptyState, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, RecordTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, isoDate, moneyInput, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { confirmDepositPayment, generateInvoices, recordPayment, sendReminders, settleDepositAction, updateSchedule } from "@/modules/rent/actions";
import { listDeposits, listInvoices, listSchedules } from "@/modules/rent/service";
import { outstanding } from "@/modules/rent/status";
import { propertyOptions } from "@/modules/properties/service";
import { InvoiceStatus, PaymentMethod } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Rent & Payments" };

const manualMethods = enumOptions(PaymentMethod, titleCase).filter((m) => m.value !== "CARD");

export default async function RentPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = await searchParams;
  const list = parseList(raw, { sortable: ["amount", "number", "dueDate"], defaultSort: "dueDate" });
  const [{ rows, total }, schedules, deposits, properties] = await Promise.all([
    listInvoices(actor, list),
    listSchedules(actor, parseList({}, { sortable: [], defaultSort: "" })),
    listDeposits(actor),
    propertyOptions(actor),
  ]);
  return (
    <>
      <PageHeader
        title="Rent & Payments"
        description="Invoices, manual & partial payment entries, rent schedules and security deposits."
        actions={<><LinkButton variant="outline" href={`${base}/payments`}>Payment history & receipts</LinkButton><ActionButton action={generateInvoices} variant="default" size="lg">Generate invoices</ActionButton></>}
      />
      <Panel flush className="mb-4">
        <BulkBar action={sendReminders} label="Send reminders">
          <DataTable
            basePath={`${base}/rent`}
            params={list}
            rows={rows}
            total={total}
            rowKey={(i) => i.id}
            select={(i) => (outstanding(i) > 0 ? <RowCheckbox value={i.id} /> : null)}
            searchPlaceholder="Search by invoice or student"
            filters={[
              { name: "status", label: "Status", options: enumOptions(InvoiceStatus, titleCase) },
              { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
            ]}
            emptyTitle="No invoices yet"
            emptyDescription="Invoices appear once an accommodation agreement is signed."
            columns={[
              { key: "number", label: "Invoice", sortKey: "number", render: (i) => <span className="font-medium text-primary">{i.number}</span> },
              { key: "student", label: "Student", render: (i) => i.student.name },
              { key: "property", label: "Property", hideOnMobile: true, render: (i) => i.property.name },
              { key: "due", label: "Due", sortKey: "dueDate", hideOnMobile: true, render: (i) => formatDate(i.dueDate) },
              { key: "amount", label: "Amount", sortKey: "amount", align: "right", hideOnMobile: true, render: (i) => formatMoney(i.amount, i.currency) },
              { key: "balance", label: "Outstanding", align: "right", render: (i) => formatMoney(outstanding(i), i.currency) },
              { key: "status", label: "Status", render: (i) => <StatusBadge status={i.status} /> },
              {
                key: "record",
                label: "",
                align: "right",
                render: (i) => outstanding(i) > 0 && (
                  <RowForm label="Record payment">
<ActionForm action={recordPayment} submit="Record">
                        <input type="hidden" name="invoiceId" value={i.id} />
                        <Field name="amount" label="Amount" defaultValue={moneyInput(outstanding(i))} required />
                        <Field name="method" label="Method" options={manualMethods} required />
                        <Field name="paidAt" label="Date received" type="date" defaultValue={isoDate(new Date())} required />
                        <Field name="reference" label="Reference" />
                      </ActionForm>
</RowForm>
                ),
              },
            ]}
          />
        </BulkBar>
      </Panel>

      <Panel title="Security deposits" flush className="mb-4">
        {deposits.length === 0 ? (
          <EmptyState title="No security deposits recorded" />
        ) : (
          <RecordTable
            rows={deposits}
            rowKey={(d) => d.id}
            columns={[
              { key: "student", label: "Student", render: (d) => <span className="font-medium text-primary">{d.student.name}</span> },
              { key: "property", label: "Property", render: (d) => <>{d.property.name} <span className="text-xs text-muted-foreground">({d.agreement.reference})</span></> },
              { key: "amount", label: "Amount", align: "right", render: (d) => formatMoney(d.amount, d.currency) },
              { key: "received", label: "Received", align: "right", render: (d) => formatMoney(d.amountPaid, d.currency) },
              { key: "deductions", label: "Deductions", align: "right", render: (d) => formatMoney(d.deductions, d.currency) },
              { key: "refunded", label: "Refunded", align: "right", render: (d) => formatMoney(d.refundedAmount, d.currency) },
              { key: "status", label: "Status", render: (d) => <StatusBadge status={d.status} /> },
              { key: "actions", label: "", align: "right", render: (d) => (
                <>
                      {d.status === "PENDING" && (
                        <RowForm label="Record payment">
<ActionForm action={confirmDepositPayment} submit="Record deposit payment">
                              <input type="hidden" name="id" value={d.id} />
                              <Field name="amount" label="Amount received" inputMode="decimal" defaultValue={moneyInput(outstanding(d))} required hint="Enter less for a part payment." />
                            </ActionForm>
</RowForm>
                      )}
                      {(d.status === "HELD" || (d.status === "PENDING" && d.amountPaid > 0)) && (
                        <RowForm label="Settle or refund">
<ActionForm action={settleDepositAction} submit="Settle deposit">
                              <input type="hidden" name="id" value={d.id} />
                              <Field name="deductions" label="Deductions" defaultValue="0.00" required />
                              <Field name="notes" label="Deduction notes" />
                              <Field name="reference" label="Refund reference" />
                            </ActionForm>
</RowForm>
                      )}
                </>
              ) },
            ]}
          />
        )}
      </Panel>

      <Panel title="Monthly Rent Schedules" flush>
        <DataTable
          basePath={`${base}/rent`}
          params={parseList({}, { sortable: [], defaultSort: "" })}
          rows={schedules.rows}
          total={schedules.total}
          rowKey={(s) => s.id}
          emptyTitle="No active schedules"
          columns={[
            { key: "student", label: "Student", render: (s) => s.student.name },
            { key: "property", label: "Property", hideOnMobile: true, render: (s) => s.agreement.property.name },
            { key: "term", label: "Term", hideOnMobile: true, render: (s) => `${formatDate(s.startDate)} – ${formatDate(s.endDate)}` },
            { key: "state", label: "State", render: (s) => <StatusBadge status={s.isActive ? "ACTIVE" : "ENDED"} /> },
            {
              key: "edit",
              label: "Monthly rent",
              align: "right",
              render: (s) => (
                <RowForm label={<>{formatMoney(s.monthlyAmount, s.currency)}, due day {s.dueDay}</>}>
<ActionForm action={updateSchedule} submit="Save">
                      <input type="hidden" name="id" value={s.id} />
                      <Field name="monthlyAmount" label="Monthly rent" defaultValue={moneyInput(s.monthlyAmount)} required hint="Applies to future invoices." />
                      <Field name="dueDay" label="Due day" type="number" min={1} defaultValue={s.dueDay} required />
                    </ActionForm>
</RowForm>
              ),
            },
          ]}
        />
      </Panel>
    </>
  );
}
