import type { Metadata } from "next";
import { ActionButton } from "@/components/forms/form";
import { EmptyState, Facts, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { cancelContract, reissueContract, sendContract } from "@/modules/contracts/actions";
import { getContract } from "@/modules/contracts/service";

export const metadata: Metadata = { title: "Agreement" };

export default async function ContractPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const c = await load(getContract(actor, id));
  const { agreement } = c;
  const ref = c.reference ?? agreement?.reference ?? c.id.slice(-8).toUpperCase();
  const recipient = c.student?.name ?? c.landlord?.contactName ?? "Recipient";
  const open = !["SIGNED", "CANCELLED", "EXPIRED"].includes(c.status);
  return (
    <>
      <PageHeader
        title={`${c.title} (${ref})`}
        description={`${titleCase(c.type)} · ${recipient}`}
        crumbs={[{ label: "Documents & E-Sign", href: `${base}/documents` }, { label: ref }]}
        actions={
          <>
            <StatusBadge status={c.status} />
            {c.status === "DRAFT" && <ActionButton action={sendContract} fields={{ id }} variant="default" size="lg">Send for signature</ActionButton>}
            {open && <ActionButton action={cancelContract} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Cancel this agreement?", description: "Any pending signature request will be closed.", label: "Cancel agreement" }}>Cancel</ActionButton>}
            {(c.status === "CANCELLED" || c.status === "EXPIRED") && <ActionButton action={reissueContract} fields={{ id }} size="lg">Reissue</ActionButton>}
          </>
        }
      />
      <div className="grid max-w-4xl gap-4">
        {agreement ? (
          <Panel title="Tenancy Terms">
            <Facts
              items={[
                ["Property", agreement.property.name],
                ["Room", `${agreement.allocation.bed.room.roomNumber}, ${agreement.allocation.bed.label}`],
                ["Term", `${formatDate(agreement.startDate)} to ${formatDate(agreement.endDate)}`],
                ["Monthly rent", formatMoney(agreement.monthlyRent, agreement.currency)],
                ["Deposit", formatMoney(agreement.depositAmount, agreement.currency)],
              ]}
            />
          </Panel>
        ) : (
          <Panel title="Agreement Summary">
            <Facts
              items={[
                ["Recipient", recipient],
                ["Email", c.student?.email ?? c.landlord?.email],
                ["Property", c.property?.name],
                ["Template", c.template?.name ?? "Standard"],
              ]}
            />
          </Panel>
        )}
        <Panel title="Signature & Verification Audit">
          <Facts items={[["Sent", formatDateTime(c.sentAt)], ["Viewed", formatDateTime(c.viewedAt)], ["Signed", formatDateTime(c.signedAt)], ["Expires", formatDateTime(c.expiresAt)]]} />
          {c.signatures.length === 0 ? (
            <div className="mt-4"><EmptyState title="Not signed yet" /></div>
          ) : (
            <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
              {c.signatures.map((s) => (
                <li key={s.id} className="p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-primary">{s.signerName} ({titleCase(s.signerType)})</span>
                    <StatusBadge status={s.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Email: {s.signerEmail} · Method: {s.verificationMethod}
                    {s.signedAt ? ` · Signed ${formatDateTime(s.signedAt)} · IP: ${s.ipAddress ?? "—"}` : ""}
                  </p>
                  {s.documentSha256 && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">SHA-256: {s.documentSha256}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Documents">
          <ul className="space-y-1 text-sm">
            {c.documents.map((d) => (
              <li key={d.id}>
                <a className="text-brand-ink hover:underline" href={`/api/documents/${d.id}/download`}>{d.title}</a>{" "}
                <span className="text-muted-foreground">v{d.currentVersion}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
