import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm } from "@/components/forms/form";
import { LandlordFields } from "@/components/forms/landlord-fields";
import { AccessLinkPanel } from "@/components/layout/access-link-panel";
import { PrivacyPanel } from "@/components/layout/privacy-panel";
import { EmptyState, Facts, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { archiveLandlord, updateLandlord } from "@/modules/landlords/actions";
import { getLandlord } from "@/modules/landlords/service";
import { outstanding } from "@/modules/rent/status";
import { AccessSubjectType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Landlord" };

export default async function LandlordPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const l = await load(getLandlord(actor, id));
  const write = can(actor, "landlords.write");
  const totalBilled = l.properties.reduce((s, p) => s + p.invoices.reduce((is, i) => is + i.amount, 0), 0);
  const totalCollected = l.properties.reduce((s, p) => s + p.invoices.reduce((is, i) => is + i.amountPaid, 0), 0);

  const outstandingRent = l.properties.reduce((s, p) => s + p.invoices.filter((i) => i.status !== "REFUNDED").reduce((is, i) => is + outstanding(i), 0), 0);
  const maintenance = l.properties.flatMap((p) => p.maintenance.map((m) => ({ ...m, property: p.name }))).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 10);

  return (
    <>
      <PageHeader
        title={l.companyName ?? l.contactName}
        description={l.email}
        crumbs={[{ label: "Landlords", href: `${base}/landlords` }, { label: l.contactName }]}
        actions={
          <>
            <LinkButton variant="outline" href={`${base}/documents`}>Create Landlord Agreement</LinkButton>
            {write && (
              <ActionButton action={archiveLandlord} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Archive this landlord?", description: "Landlords who still own properties cannot be archived.", label: "Archive" }}>
                Archive
              </ActionButton>
            )}
          </>
        }
      />
      <div className="grid gap-4">
        <AccessLinkPanel subjectType={AccessSubjectType.LANDLORD} subjectId={l.id} activeToken={l.accessTokens[0] ?? null} canManage={write} />

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Profile & Contact">
            <Facts
              items={[
                ["Contact", l.contactName],
                ["Email", l.email],
                ["Phone", l.phone],
                ["Address", [l.addressLine, l.city, l.postcode, l.country].filter(Boolean).join(", ")],
                ["Tax number", l.taxNumber],
              ]}
            />
          </Panel>
          <Panel title="Bank / Payment Details & Financial Summary">
            <Facts
              items={[
                ["Bank name", l.bankName],
                ["Account holder", l.bankAccountHolder],
                ["IBAN / Account", l.bankIban],
                ["BIC / Routing", l.bankBic],
                ["Total billed (properties)", formatMoney(totalBilled)],
                ["Total collected (properties)", formatMoney(totalCollected)],
                ["Outstanding (properties)", formatMoney(outstandingRent)],
              ]}
            />
            {l.paymentNotes && <p className="mt-3 text-xs text-muted-foreground">{l.paymentNotes}</p>}
          </Panel>
        </div>

        <Panel title="Assigned Properties" flush>
          {l.properties.length === 0 ? (
            <EmptyState title="No properties" />
          ) : (
            <ul>
              {l.properties.map((p) => (
                <li key={p.id} className="flex justify-between border-b border-border px-4 py-2.5 text-sm last:border-0">
                  <Link href={`${base}/properties/${p.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{p.name}</Link>
                  <span className="tabular text-muted-foreground">{p.rooms.length} rooms · {p.rooms.reduce((s, r) => s + r.beds.length, 0)} beds</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Landlord Agreements" flush>
          {l.contracts.length === 0 ? (
            <EmptyState title="No landlord agreements yet" />
          ) : (
            <ul>
              {l.contracts.map((c) => (
                <li key={c.id} className="flex items-center justify-between border-b border-border px-4 py-2.5 text-sm last:border-0">
                  <Link href={`${base}/contracts/${c.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">
                    {c.title} {c.reference ? `(${c.reference})` : ""}
                  </Link>
                  <StatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent maintenance" flush>
          {maintenance.length === 0 ? (
            <EmptyState title="No maintenance requests" />
          ) : (
            <ul>
              {maintenance.map((m) => (
                <li key={m.id}><ListRow href={`${base}/maintenance/${m.id}`} title={m.title} meta={`${m.property} · ${formatDate(m.createdAt)}`} trailing={<StatusBadge status={m.status} />} /></li>
              ))}
            </ul>
          )}
        </Panel>

        {l.documents.length > 0 && (
          <Panel title="Documents">
            <ul className="space-y-1 text-sm">
              {l.documents.map((d) => (
                <li key={d.id}><a href={`/api/documents/${d.id}/download`} className="text-brand-ink hover:underline">{d.title}</a></li>
              ))}
            </ul>
          </Panel>
        )}

        {write && (
          <Panel title="Edit Landlord" className="max-w-3xl">
            <ActionForm action={updateLandlord} submit="Save changes" className="sm:grid-cols-2">
              <input type="hidden" name="id" value={id} />
              <LandlordFields values={l} />
            </ActionForm>
          </Panel>
        )}
        {actor.role === "ADMIN" && <PrivacyPanel person="landlord" id={id} erasedAt={l.erasedAt} />}
      </div>
    </>
  );
}
