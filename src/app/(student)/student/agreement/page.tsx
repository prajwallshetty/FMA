import type { Metadata } from "next";
import { EmptyState, Facts, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { studentAgreement } from "@/modules/contracts/service";

export const metadata: Metadata = { title: "My agreement" };

export default async function AgreementPage() {
  const actor = await requireActor("STUDENT");
  const data = await studentAgreement(actor);
  if (!data) return (<><PageHeader title="My agreement" /><Panel><EmptyState title="No agreement yet" description="It appears here once a room is allocated." /></Panel></>);
  const { contract: c, signingUrl } = data;
  const a = c.agreement;
  const awaiting = ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(c.status);
  return (
    <>
      <PageHeader title="My agreement" description={a.reference} actions={<StatusBadge status={c.status} />} />
      <div className="grid max-w-3xl gap-4">
        {awaiting && (
          <Panel title="Signature needed">
            {signingUrl ? <LinkButton href={signingUrl}>Review and sign</LinkButton> : <p className="text-sm text-muted-foreground">We have emailed you a signing link from DocuSign.</p>}
            <p className="mt-2 text-xs text-muted-foreground">Offer expires {formatDateTime(c.expiresAt)}.</p>
          </Panel>
        )}
        <Panel title="Terms">
          <Facts items={[["Property", a.property.name], ["Room", `${a.allocation.bed.room.roomNumber}, ${a.allocation.bed.label}`], ["Term", `${formatDate(a.startDate)} to ${formatDate(a.endDate)}`], ["Monthly rent", formatMoney(a.monthlyRent, a.currency)], ["Deposit", formatMoney(a.depositAmount, a.currency)], ["Signed", formatDateTime(c.signedAt)]]} />
        </Panel>
        <Panel title="Documents">
          <ul className="space-y-1 text-sm">{c.documents.map((d) => <li key={d.id}><a className="text-brand-ink hover:underline" href={`/api/documents/${d.id}/download`}>{d.title}</a></li>)}</ul>
        </Panel>
      </div>
    </>
  );
}
