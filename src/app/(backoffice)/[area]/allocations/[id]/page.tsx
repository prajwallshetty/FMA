import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { Facts, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { cancelAllocation, endAllocation } from "@/modules/allocations/actions";
import { getAllocation } from "@/modules/allocations/service";

export const metadata: Metadata = { title: "Allocation" };

export default async function AllocationPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const a = await load(getAllocation(actor, id));
  const contract = a.agreement?.contracts[0];
  return (
    <>
      <PageHeader
        title={a.student.name}
        description={`${a.bed.room.property.name}, room ${a.bed.room.roomNumber}`}
        crumbs={[{ label: "Allocations", href: `${base}/allocations` }, { label: a.student.name }]}
        actions={
          <>
            <StatusBadge status={a.status} />
            {!a.checkIn && ["RESERVED", "ACTIVE"].includes(a.status) && <LinkButton variant="outline" href={`${base}/check-in-out?tab=checkin&stay=${a.id}`}>Check in</LinkButton>}
            {!a.checkOut && a.status === "ACTIVE" && <LinkButton variant="outline" href={`${base}/check-in-out?tab=checkout&stay=${a.id}`}>Check out</LinkButton>}
          </>
        }
      />
      <div className="grid max-w-3xl gap-4">
        <Panel title="Allocation">
          <Facts items={[["Bed", a.bed.label], ["Start", formatDate(a.startDate)], ["End", formatDate(a.endDate)], ["Student", <Link key="s" href={`${base}/students/${a.studentId}`} className="text-brand-ink hover:underline">Open profile & link</Link>]]} />
        </Panel>
        {a.agreement && (
          <Panel title="Rental agreement & deposit">
            <Facts
              items={[
                ["Reference", a.agreement.reference],
                ["Monthly rent", formatMoney(a.agreement.monthlyRent, a.agreement.currency)],
                ["Deposit", formatMoney(a.agreement.depositAmount, a.agreement.currency)],
                ["Deposit status", a.agreement.deposit ? <StatusBadge key="d" status={a.agreement.deposit.status} /> : "None"],
                ["Agreement status", <StatusBadge key="a" status={a.agreement.status} />],
                ["Contract", contract ? <Link key="c" href={`${base}/contracts/${contract.id}`} className="text-brand-ink hover:underline">Open contract & e-sign</Link> : null],
              ]}
            />
          </Panel>
        )}
        {a.status === "RESERVED" && <Panel title="Cancel"><ActionButton action={cancelAllocation} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Cancel this reservation?", description: "The bed is released and any unsigned contract is cancelled.", label: "Cancel reservation" }}>Cancel reservation</ActionButton></Panel>}
        {a.status === "ACTIVE" && (
          <Panel title="End allocation" description="Stops future rent invoices.">
            <ActionForm action={endAllocation} submit="End allocation" className="max-w-xs">
              <input type="hidden" name="id" value={id} />
              <Field name="endDate" label="Last day" type="date" required />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  );
}
