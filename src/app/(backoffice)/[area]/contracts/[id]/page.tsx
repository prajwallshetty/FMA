import type { Metadata } from "next";
import { FileSignature } from "lucide-react";
import { ActionButton } from "@/components/forms/form";
import { AccessLinkControls } from "@/components/layout/access-link-controls";
import { EmptyState, Facts, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney, titleCase } from "@/lib/format";
import { can } from "@/lib/permissions/actor";
import { load } from "@/lib/load";
import { cancelContract, reissueContract, sendContract } from "@/modules/contracts/actions";
import { contractHistory, getContract, verifySignedDocument } from "@/modules/contracts/service";

export const metadata: Metadata = { title: "Agreement" };

const EVENTS: Record<string, string> = {
  "contract.created": "Created",
  "contract.sent": "Sent for signature",
  "contract.viewed": "Opened by a signer",
  "contract.signed": "Signed",
  "contract.completed": "Signed by everyone",
  "contract.cancelled": "Withdrawn",
  "contract.declined": "Declined",
  "contract.reissued": "Issued again",
};

export default async function ContractPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const c = await load(getContract(actor, id));
  const [history, integrity] = await Promise.all([contractHistory(actor, id), verifySignedDocument(actor, id)]);
  const { agreement } = c;
  const ref = c.reference ?? agreement?.reference ?? c.id.slice(-8).toUpperCase();
  const recipient = c.student?.name ?? c.landlord?.contactName ?? "Recipient";
  const open = !["SIGNED", "CANCELLED", "EXPIRED"].includes(c.status);
  return (
    <>
      <PageHeader
        title={c.title}
        description={`${ref} · ${recipient}`}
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
        <Panel title="Signatures" description={c.expiresAt && open ? `Can be signed until ${formatDateTime(c.expiresAt)}` : undefined}>
          {c.signatures.length === 0 ? (
            <EmptyState title="Not sent yet" description="Send it for signature and each signer is listed here." icon={FileSignature} />
          ) : (
            <ul className="grid gap-3">
              {c.signatures.map((s) => {
                const subjectId = s.studentId ?? s.landlordId;
                const type = s.signerType;
                return (
                  <li key={s.id} className="rounded-2xl border border-border p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-primary">{s.signerName} ({titleCase(type)})</span>
                      <StatusBadge status={s.status} />
                    </div>
                    {s.status === "SIGNED" ? (
                      <div className="mt-3">
                        <Facts
                          items={[
                            ["Signed as", s.signatureText],
                            ["Signed", formatDateTime(s.signedAt)],
                            ["Identity check", `Code sent to ${s.signerEmail}, confirmed ${formatDateTime(s.verifiedAt)}`],
                            ["IP address", s.ipAddress],
                            ["Device", s.userAgent],
                            ["File fingerprint (SHA-256)", <span key="h" className="font-mono text-xs break-all">{s.documentSha256}</span>],
                          ]}
                        />
                      </div>
                    ) : s.declinedAt ? (
                      <div className="mt-3">
                        <Facts items={[["Declined", formatDateTime(s.declinedAt)], ["Reason given", s.declineReason ?? "None"]]} />
                      </div>
                    ) : (
                      <>
                        <p className="mt-1 text-xs text-muted-foreground">{s.signerEmail} · {s.viewedAt ? `Opened ${formatDateTime(s.viewedAt)}` : "Not opened yet"}</p>
                        {open && s.status === "PENDING" && subjectId && can(actor, type === "STUDENT" ? "students.write" : "landlords.write") && (
                          <details className="mt-3">
                            <summary className="inline-flex min-h-9 cursor-pointer items-center text-xs font-semibold text-brand-ink">Send a new signing link</summary>
                            <p className="mb-3 text-xs text-muted-foreground">Signing happens through the personal link. A new link replaces the one they have now.</p>
                            <AccessLinkControls subjectType={type} subjectId={subjectId} hasActive={false} />
                          </details>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title="Files"
          actions={integrity.checked > 0 && <StatusBadge status={integrity.intact ? "VERIFIED" : "FAILED"} label={integrity.intact ? "Unchanged since signing" : "File does not match its signature"} />}
        >
          <ul className="space-y-3 text-sm">
            {c.documents.map((d) => (
              <li key={d.id}>
                <a className="font-medium text-brand-ink hover:underline" href={`/api/documents/${d.id}/download`}>{d.title}</a>
                <ul className="mt-1.5 flex flex-wrap gap-2 text-xs">
                  {d.versions.map((v) => (
                    <li key={v.id}>
                      <a className="inline-flex min-h-8 items-center rounded-full bg-muted px-3 text-primary hover:text-brand-ink" href={`/api/documents/${d.id}/download?version=${v.version}`}>
                        Version {v.version}{v.version === d.currentVersion ? " (latest)" : ""} · {formatDateTime(v.createdAt)}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="History" flush>
          {history.length === 0 ? <EmptyState title="No events yet" /> : (
            <ul>
              {history.map((h) => (
                <li key={h.id}><ListRow title={EVENTS[h.action] ?? titleCase(h.action.replace(/[._]/g, " "))} meta={`${h.actorLabel} · ${formatDateTime(h.createdAt)}${h.ipAddress ? ` · ${h.ipAddress}` : ""}`} /></li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
