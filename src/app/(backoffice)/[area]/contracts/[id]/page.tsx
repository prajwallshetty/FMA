import type { Metadata } from "next";
import { ActionButton } from "@/components/forms/form";
import { Facts, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { cancelContract, reissueContract, sendContract } from "@/modules/contracts/actions";
import { getContract } from "@/modules/contracts/service";

export const metadata: Metadata = { title: "Contract" };

export default async function ContractPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const c = await load(getContract(actor, id));
  const { agreement } = c;
  const open = !["SIGNED", "CANCELLED", "EXPIRED"].includes(c.status);
  return (
    <>
      <PageHeader
        title={agreement.reference}
        description={c.student.user.name}
        crumbs={[{ label: "Contracts", href: `${base}/contracts` }, { label: agreement.reference }]}
        actions={
          <>
            <StatusBadge status={c.status} />
            {c.status === "DRAFT" && <ActionButton action={sendContract} fields={{ id }} variant="default" size="lg">Send for signature</ActionButton>}
            {open && <ActionButton action={cancelContract} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Cancel this contract?", description: "Any open signature request is voided.", label: "Cancel contract" }}>Cancel</ActionButton>}
            {(c.status === "CANCELLED" || c.status === "EXPIRED") && <ActionButton action={reissueContract} fields={{ id }} size="lg">Reissue</ActionButton>}
          </>
        }
      />
      <div className="grid max-w-3xl gap-4">
        <Panel title="Terms">
          <Facts items={[["Property", agreement.property.name], ["Room", `${agreement.allocation.bed.room.roomNumber}, ${agreement.allocation.bed.label}`], ["Term", `${formatDate(agreement.startDate)} to ${formatDate(agreement.endDate)}`], ["Monthly rent", formatMoney(agreement.monthlyRent, agreement.currency)], ["Deposit", formatMoney(agreement.depositAmount, agreement.currency)]]} />
        </Panel>
        <Panel title="Signature">
          <Facts items={[["Sent", formatDateTime(c.sentAt)], ["Viewed", formatDateTime(c.viewedAt)], ["Signed", formatDateTime(c.signedAt)], ["Expires", formatDateTime(c.expiresAt)]]} />
        </Panel>
        <Panel title="Documents">
          <ul className="space-y-1 text-sm">{c.documents.map((d) => <li key={d.id}><a className="text-brand-ink hover:underline" href={`/api/documents/${d.id}/download`}>{d.title}</a> <span className="text-muted-foreground">v{d.currentVersion}</span></li>)}</ul>
        </Panel>
      </div>
    </>
  );
}
