import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm } from "@/components/forms/form";
import { LandlordFields } from "@/components/forms/landlord-fields";
import { EmptyState, Facts, PageHeader, Panel } from "@/components/layout/page";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { archiveLandlord, updateLandlord } from "@/modules/landlords/actions";
import { getLandlord } from "@/modules/landlords/service";
import { InvitationPanel } from "@/components/layout/invitation-panel";

export const metadata: Metadata = { title: "Landlord" };

export default async function LandlordPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const l = await load(getLandlord(actor, id));
  const write = can(actor, "landlords.write");
  return (
    <>
      <PageHeader
        title={l.companyName ?? l.contactName}
        description={l.email}
        crumbs={[{ label: "Landlords", href: `${base}/landlords` }, { label: l.contactName }]}
        actions={write ? <ActionButton action={archiveLandlord} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Archive this landlord?", description: "Landlords who still own properties cannot be archived.", label: "Archive" }}>Archive</ActionButton> : undefined}
      />
      <div className="grid gap-4">
        <InvitationPanel actor={actor} userId={l.userId} />
        <Panel title="Profile"><Facts items={[["Contact", l.contactName], ["Phone", l.phone], ["Address", [l.addressLine, l.city, l.postcode, l.country].filter(Boolean).join(", ")], ["Tax number", l.taxNumber]]} /></Panel>
        <Panel title="Properties" flush>
          {l.properties.length === 0 ? <EmptyState title="No properties" /> : (
            <ul>{l.properties.map((p) => (
              <li key={p.id} className="flex justify-between border-b border-border px-4 py-2.5 text-sm last:border-0">
                <Link href={`${base}/properties/${p.id}`} className="font-medium text-primary hover:underline">{p.name}</Link>
                <span className="tabular text-muted-foreground">{p.rooms.reduce((s, r) => s + r.beds.length, 0)} beds</span>
              </li>
            ))}</ul>
          )}
        </Panel>
        {l.documents.length > 0 && <Panel title="Documents"><ul className="space-y-1 text-sm">{l.documents.map((d) => <li key={d.id}><a href={`/api/documents/${d.id}/download`} className="text-brand-ink hover:underline">{d.title}</a></li>)}</ul></Panel>}
        {write && <Panel title="Edit" className="max-w-3xl"><ActionForm action={updateLandlord} submit="Save changes" className="sm:grid-cols-2"><input type="hidden" name="id" value={id} /><LandlordFields values={l} lockEmail /></ActionForm></Panel>}
      </div>
    </>
  );
}
