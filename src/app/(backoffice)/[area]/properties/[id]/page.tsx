import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { EmptyState, Facts, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { PropertyMap } from "@/components/layout/shared-lists";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney, moneyInput, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { archiveProperty, archiveRoom, createRoom, removePropertyImage, restoreProperty, setBedStatus, setRoomStatus, updateRoom, uploadPropertyImage } from "@/modules/properties/actions";
import { effectiveRoomStatus, getProperty, propertyHistory, propertyStays } from "@/modules/properties/service";
import { RoomStatus, RoomType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Property" };

export default async function PropertyPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const p = await load(getProperty(actor, id));
  const [stays, history] = await Promise.all([propertyStays(actor, id), propertyHistory(actor, id)]);
  const roomTypes = enumOptions(RoomType, titleCase);
  const roomStatuses = enumOptions(RoomStatus, titleCase);

  return (
    <>
      <PageHeader
        title={p.name}
        description={`${p.addressLine1}, ${p.postcode} ${p.city}`}
        crumbs={[{ label: "Properties", href: `${base}/properties` }, { label: p.name }]}
        actions={
          <>
            <LinkButton variant="outline" href={`${base}/properties/${id}/operations`}>Operations</LinkButton>
            <LinkButton variant="outline" href={`${base}/properties/${id}/edit`}>Edit</LinkButton>
            {p.archivedAt ? <ActionButton action={restoreProperty} fields={{ id }} size="lg">Restore</ActionButton> : (
              <ActionButton action={archiveProperty} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Archive this property?", description: "It will be hidden from applications and lists. Properties with live allocations cannot be archived.", label: "Archive" }}>Archive</ActionButton>
            )}
          </>
        }
      />
      <KpiGrid>
        <Kpi label="Rooms" value={p.stats.rooms} />
        <Kpi label="Beds" value={p.stats.beds} />
        <Kpi label="Available beds" value={p.stats.available} />
        <Kpi label="Occupancy" value={`${p.stats.occupancy}%`} hint={`${p.stats.occupied} occupied`} />
      </KpiGrid>
      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Panel title="Details" className="lg:col-span-2">
          <Facts
            items={[
              ["Type", titleCase(p.type)],
              ["Landlord", <Link key="l" className="text-brand-ink hover:underline" href={`${base}/landlords/${p.landlordId}`}>{p.landlord.companyName ?? p.landlord.contactName}</Link>],
              ["Public Availability", p.isListed ? "Listed on application form" : "Hidden"],
              ["Monthly rates", p.rent ? `${formatMoney(p.rent.min)} – ${formatMoney(p.rent.max)}` : null],
              ["Standard deposit", p.depositAmount ? formatMoney(p.depositAmount) : null],
              ["Rent details", p.rentDetails],
              ["Facilities", p.amenities.join(", ")],
              ["Assigned Managers", p.staff.map((s) => s.user.name).join(", ")],
            ]}
          />
          {p.description && <p className="mt-4 text-sm text-muted-foreground">{p.description}</p>}
        </Panel>
        <Panel title="Location"><PropertyMap name={p.name} address={`${p.addressLine1}, ${p.postcode} ${p.city}, ${p.country}`} /></Panel>
      </div>
      <Panel title="Rooms and beds" flush className="mb-4">
        {p.rooms.length === 0 ? <EmptyState title="No rooms yet" description="Add the first room below." /> : (
          <ul>
            {p.rooms.map((room) => {
              const eff = effectiveRoomStatus(room);
              return (
                <li key={room.id} className="border-b border-border px-4 py-3 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-primary">Room {room.roomNumber} <span className="font-normal text-muted-foreground">· {titleCase(room.type)} · {formatMoney(room.monthlyRent)}/month</span></p>
                      <StatusBadge status={eff} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <ActionButton action={setRoomStatus} fields={{ id: room.id, status: room.status === "MAINTENANCE" ? "AVAILABLE" : "MAINTENANCE" }} size="sm" variant="ghost">
                        {room.status === "MAINTENANCE" ? "Mark Available" : "Maintenance"}
                      </ActionButton>
                      <details className="relative">
                        <summary className="cursor-pointer rounded px-2 py-1 text-xs text-brand-ink hover:bg-muted">Edit</summary>
                        <div className="mt-2 ml-auto w-72 max-w-full whitespace-normal rounded-md border border-border bg-card p-3 shadow-md">
                          <ActionForm action={updateRoom} submit="Save room">
                            <input type="hidden" name="id" value={room.id} />
                            <Field name="roomNumber" label="Room number" defaultValue={room.roomNumber} required />
                            <Field name="type" label="Type" options={roomTypes} defaultValue={room.type} required />
                            <Field name="status" label="Availability Status" options={roomStatuses} defaultValue={room.status} required />
                            <Field name="capacity" label="Beds" type="number" min={1} defaultValue={room.capacity} required />
                            <Field name="monthlyRent" label="Monthly rent" defaultValue={moneyInput(room.monthlyRent)} required />
                            <Field name="amenities" label="Amenities" defaultValue={room.amenities.join(", ")} />
                          </ActionForm>
                        </div>
                      </details>
                      <ActionButton action={archiveRoom} fields={{ id: room.id }} size="sm" variant="ghost" confirm={{ title: `Archive room ${room.roomNumber}?`, description: "Rooms with live allocations cannot be archived.", label: "Archive" }}>Archive</ActionButton>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {room.beds.map((bed) => {
                      const held = bed.allocations.length > 0;
                      const occ = bed.allocations[0];
                      return (
                        <div key={bed.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-xs">
                          <span className="font-medium">{bed.label}</span>
                          <StatusBadge
                            status={bed.status === "OUT_OF_SERVICE" ? "OUT_OF_SERVICE" : held ? (occ.status === "RESERVED" ? "RESERVED" : "OCCUPIED") : "AVAILABLE"}
                            label={bed.status === "OUT_OF_SERVICE" ? "Out of service" : held ? `${occ.status === "RESERVED" ? "Reserved" : "Occupied"} (${occ.student.name})` : "Available"}
                          />
                          {!held && <ActionButton action={setBedStatus} fields={{ id: bed.id, status: bed.status === "IN_SERVICE" ? "OUT_OF_SERVICE" : "IN_SERVICE" }} size="sm" variant="ghost">{bed.status === "IN_SERVICE" ? "Disable" : "Enable"}</ActionButton>}
                        </div>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Add room">
          <ActionForm action={createRoom} submit="Add room" reset className="sm:grid-cols-2">
            <input type="hidden" name="propertyId" value={id} />
            <Field name="roomNumber" label="Room number" required />
            <Field name="type" label="Type" options={roomTypes} required />
            <Field name="capacity" label="Number of beds" type="number" min={1} defaultValue={1} required />
            <Field name="monthlyRent" label="Monthly rent" placeholder="650.00" required />
            <Field name="amenities" label="Amenities" hint="Separate with commas" className="sm:col-span-2" />
          </ActionForm>
        </Panel>
        <Panel title="Photographs">
          {p.images.length > 0 && (
            <div className="mb-4 grid grid-cols-3 gap-2">
              {p.images.map((image) => (
                <div key={image.id} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/photos/property/${image.id}`} alt={image.altText ?? p.name} className="aspect-[4/3] w-full rounded-md object-cover" />
                  <div className="mt-1"><ActionButton action={removePropertyImage} fields={{ id: image.id }} size="sm" variant="ghost">Remove</ActionButton></div>
                </div>
              ))}
            </div>
          )}
          <ActionForm action={uploadPropertyImage} submit="Upload photo" reset>
            <input type="hidden" name="id" value={id} />
            <Field name="file" label="Image" type="file" accept="image/png,image/jpeg,image/webp" required />
            <Field name="altText" label="Description" />
          </ActionForm>
        </Panel>
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Stays" flush>
          {stays.length === 0 ? <EmptyState title="No stays yet" /> : (
            <ul>
              {stays.map((a) => (
                <li key={a.id}><ListRow href={`${base}/allocations/${a.id}`} title={a.student.name} meta={`Room ${a.bed.room.roomNumber}, ${a.bed.label} · ${formatDate(a.startDate)} – ${formatDate(a.endDate)}`} trailing={<StatusBadge status={a.status} />} /></li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="History of changes" flush>
          {history.length === 0 ? <EmptyState title="No changes yet" /> : (
            <ul>
              {history.map((h) => (
                <li key={h.id}><ListRow title={titleCase(h.action.replace(/[._]/g, " "))} meta={[h.detail, h.actorLabel, formatDateTime(h.at)].filter(Boolean).join(" · ")} /></li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
