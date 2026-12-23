import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, CreditCard, Sparkles, Wrench } from "lucide-react";
import { EmptyState, Facts, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { inspectionState } from "@/modules/inspections/state";
import { propertyOperations } from "@/modules/operations/service";

export const metadata: Metadata = { title: "Property operations" };

export default async function PropertyOperationsPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const o = await load(propertyOperations(actor, id));
  const { property: p, figures: f } = o;
  const landlord = p.landlord;
  const bed = (b: { label: string; room: { roomNumber: string } }) => `Room ${b.room.roomNumber}, ${b.label}`;
  const moves = [
    ...(o.arrivals ?? []).map((a) => ({ id: a.id, name: a.student.name, at: a.startDate, what: "Moves in", late: a.startDate < o.today, meta: bed(a.bed), href: `${base}/check-in-out?tab=checkin&stay=${a.id}` })),
    ...(o.departures ?? []).map((a) => ({ id: a.id, name: a.student.name, at: a.endDate, what: "Moves out", late: a.endDate < o.today, meta: bed(a.bed), href: `${base}/check-in-out?tab=checkout&stay=${a.id}` })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  return (
    <>
      <PageHeader
        title={p.name}
        description={`Operations today · ${p.addressLine1}, ${p.postcode} ${p.city}`}
        crumbs={[{ label: "Operations centre", href: `${base}/operations` }, { label: p.name }]}
        actions={
          <>
            <LinkButton variant="outline" href={`${base}/properties/${id}`}>Property details</LinkButton>
            {can(actor, "checkin.write") && <LinkButton href={`${base}/inspections/new?property=${id}`}>Plan an inspection</LinkButton>}
          </>
        }
      />
      <KpiGrid>
        <Kpi icon={BedDouble} tone="navy" label="Occupancy" value={`${f.occupancy}%`} hint={`${f.occupied} of ${f.beds} beds`} />
        {f.overdue !== null && <Kpi icon={CreditCard} label="Overdue rent" value={formatMoney(f.overdue, o.currency)} hint={`${formatMoney(f.unpaid!, o.currency)} unpaid in total`} tone={f.overdue > 0 ? "warning" : "success"} href={`${base}/rent?property=${id}&status=OVERDUE`} />}
        {f.cleaning && <Kpi icon={Sparkles} label="Cleaning done" value={f.cleaning.rate === null ? "No tasks" : `${f.cleaning.rate}%`} hint={`${f.cleaning.done} of ${f.cleaning.due} in 30 days`} href={`${base}/cleaning?property=${id}`} />}
        {f.repairs && <Kpi icon={Wrench} label="Open repairs" value={f.repairs.open} hint={f.repairs.urgent > 0 ? `${f.repairs.urgent} pressing` : "None pressing"} tone={f.repairs.urgent > 0 ? "warning" : undefined} href={`${base}/maintenance?property=${id}`} />}
      </KpiGrid>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Panel title="Rooms and residents" flush className="lg:col-span-2">
          {o.rooms.length === 0 ? <EmptyState title="No rooms yet" /> : (
            <ul>
              {o.rooms.map((r) => (
                <li key={r.id} className="border-b border-border px-4 py-3 last:border-0 sm:px-5">
                  <p className="flex items-center gap-2 text-sm font-semibold text-primary">Room {r.roomNumber}{r.status === "MAINTENANCE" && <StatusBadge status="MAINTENANCE" label="Under maintenance" />}</p>
                  <ul className="mt-1.5 grid gap-1.5">
                    {r.beds.map((b) => (
                      <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                        <span className="min-w-0">
                          <span className="text-muted-foreground">{b.label}: </span>
                          {!b.stay ? (b.status === "OUT_OF_SERVICE" ? "Out of service" : "Free") : b.stay.student ? <Link href={`${base}/students/${b.stay.student.id}`} className="font-medium text-primary hover:text-brand-ink">{b.stay.student.name}</Link> : "Occupied"}
                          {b.stay && <span className="text-muted-foreground"> · {b.stay.startDate > o.today ? `from ${formatDate(b.stay.startDate)}` : `until ${formatDate(b.stay.endDate)}`}</span>}
                        </span>
                        {b.stay && b.stay.owed !== null && b.stay.startDate <= o.today && (b.stay.owed > 0 ? <StatusBadge status="OVERDUE" label={`${formatMoney(b.stay.owed, o.currency)} overdue`} /> : <StatusBadge status="PAID" label="Rent up to date" />)}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <div className="grid gap-4">
          {(o.arrivals || o.departures) && (
            <Panel title="Moving in and out" description="Next 14 days" flush>
              {moves.length === 0 ? <EmptyState title="Nobody is moving" /> : <ul>{moves.map((m) => <li key={m.what + m.id}><ListRow href={m.href} title={m.name} meta={`${m.what} ${formatDate(m.at)} · ${m.meta}`} trailing={m.late ? <StatusBadge status="OVERDUE" /> : undefined} /></li>)}</ul>}
            </Panel>
          )}
          {landlord && (
            <Panel title="Landlord">
              <Facts items={[["Name", <Link key="l" href={`${base}/landlords/${landlord.id}`} className="font-medium text-primary underline underline-offset-2 hover:text-brand-ink">{landlord.companyName ?? landlord.contactName}</Link>], ["Contact", landlord.contactName], ["Email", landlord.email], ["Phone", landlord.phone]]} />
            </Panel>
          )}
        </div>
        {o.repairs && (
          <Panel title="Open repairs" flush>
            {o.repairs.length === 0 ? <EmptyState title="No open repairs" /> : <ul>{o.repairs.map((r) => <li key={r.id}><ListRow href={`${base}/maintenance/${r.id}`} title={r.title} meta={`${r.room ? `Room ${r.room.roomNumber} · ` : ""}${titleCase(r.status)} · since ${formatDate(r.createdAt)}`} trailing={<StatusBadge status={r.priority} />} /></li>)}</ul>}
          </Panel>
        )}
        {o.cleaning && (
          <Panel title="Cleaning this week" flush>
            {o.cleaning.length === 0 ? <EmptyState title="Nothing due" /> : <ul>{o.cleaning.map((t) => <li key={t.id}><ListRow href={`${base}/cleaning/${t.id}`} title={t.title} meta={`${t.student?.name ?? "Nobody assigned"} · ${formatDateTime(t.scheduledFor)}`} trailing={<StatusBadge status={t.status} />} /></li>)}</ul>}
          </Panel>
        )}
        {o.inspections && (
          <Panel title="Inspections" flush>
            {o.inspections.length === 0 ? <EmptyState title="None planned" /> : <ul>{o.inspections.map((r) => <li key={r.id}><ListRow href={`${base}/inspections/${r.id}`} title={`${titleCase(r.type)}${r.room ? `, room ${r.room.roomNumber}` : ""}`} meta={formatDateTime(r.scheduledFor)} trailing={<StatusBadge status={inspectionState(r)} />} /></li>)}</ul>}
          </Panel>
        )}
      </div>
    </>
  );
}
