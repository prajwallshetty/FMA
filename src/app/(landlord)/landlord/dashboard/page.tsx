import type { Metadata } from "next";
import { Building2, FileSignature, FolderOpen, PenLine, Wallet, Wrench } from "lucide-react";
import { TrendChart, DonutChart } from "@/components/charts/charts";
import { WeekBars } from "@/components/charts/bars";
import { EmptyState, HeroStat, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, formatMoney } from "@/lib/format";
import { landlordDashboard } from "@/modules/reports/service";

export const metadata: Metadata = { title: "Dashboard" };

export default async function LandlordDashboard() {
  const actor = await requireActor("LANDLORD");
  const d = await landlordDashboard(actor);
  return (
    <>
      <PageHeader title="Dashboard" description={`Your portfolio at a glance, ${actor.name.split(" ")[0]}.`} />

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-12">
        <HeroStat
          className="lg:col-span-5"
          label="Rent collected"
          value={formatMoney(d.collected, d.currency)}
          hint={`Last 6 months · ${formatMoney(d.outstanding, d.currency)} still outstanding`}
          action={<span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">6 months</span>}
        >
          <WeekBars data={d.revenueTrend.map((r) => ({ label: r.month, value: r.revenue }))} />
        </HeroStat>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:col-span-7">
          <Kpi label="Properties" value={d.properties.length} hint={`${d.beds} beds in service`} href="/landlord/properties" icon={Building2} tone="navy" />
          <Kpi label="Occupancy" value={`${d.occupancy}%`} hint={`${d.occupied} of ${d.beds} beds`} href="/landlord/properties" icon={Building2} tone="success" />
          <Kpi label="Open maintenance" value={d.maintenance.length} hint="Awaiting resolution" href="/landlord/maintenance" icon={Wrench} tone={d.maintenance.length ? "warning" : "default"} />
          <Kpi label="Awaiting signature" value={d.signatures} hint="E-signature requests" href="/landlord/agreements" icon={PenLine} tone="brand" />
        </div>
      </div>

      <KpiGrid>
        <Kpi label="Outstanding rent" value={formatMoney(d.outstanding, d.currency)} href="/landlord/finance" icon={Wallet} tone={d.outstanding ? "danger" : "default"} />
        <Kpi label="Agreements" value={d.agreements.length} hint="Most recent shown below" href="/landlord/agreements" icon={FileSignature} tone="navy" />
        <Kpi label="Documents" value={d.documents} hint="Shared with you" href="/landlord/documents" icon={FolderOpen} tone="brand" />
        <Kpi label="Available beds" value={d.available} hint="Ready to allocate" href="/landlord/properties" icon={Building2} tone="success" />
      </KpiGrid>

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Rent collected" description="Last 6 months" className="lg:col-span-2">
          <TrendChart data={d.revenueTrend} dataKey="revenue" kind={{ type: "money", currency: d.currency }} />
        </Panel>
        <Panel title="Occupancy" description="Beds in service right now">
          <DonutChart
            centerValue={`${d.occupancy}%`}
            centerLabel="Occupancy"
            slices={[
              { key: "occupied", label: "Occupied", value: d.occupied },
              { key: "available", label: "Available", value: d.available },
            ]}
          />
        </Panel>
      </div>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Properties" flush actions={<LinkButton href="/landlord/properties" variant="ghost" size="sm">See all</LinkButton>}>
          {d.properties.length === 0 ? (
            <EmptyState title="No properties yet" icon={Building2} />
          ) : (
            <ul>
              {d.properties.map((p) => (
                <ListRow
                  key={p.id}
                  href={`/landlord/properties/${p.id}`}
                  title={p.property}
                  meta={`${p.rooms} rooms · ${p.beds} beds`}
                  trailing={<span className="tabular text-sm font-bold text-primary">{p.occupancy}%</span>}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Agreements" flush actions={<LinkButton href="/landlord/agreements" variant="ghost" size="sm">See all</LinkButton>}>
          {d.agreements.length === 0 ? (
            <EmptyState title="No agreements yet" icon={FileSignature} />
          ) : (
            <ul>
              {d.agreements.map((a) => (
                <ListRow
                  key={a.id}
                  title={a.student.user.name}
                  meta={`${a.property.name} · from ${formatDate(a.startDate)}`}
                  trailing={<StatusBadge status={a.status} />}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Open maintenance" flush actions={<LinkButton href="/landlord/maintenance" variant="ghost" size="sm">See all</LinkButton>}>
          {d.maintenance.length === 0 ? (
            <EmptyState title="Nothing open" description="No maintenance requests need your attention." icon={Wrench} />
          ) : (
            <ul>
              {d.maintenance.map((m) => (
                <ListRow key={m.id} href={`/landlord/maintenance/${m.id}`} title={m.title} meta={m.property.name} trailing={<StatusBadge status={m.status} />} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
