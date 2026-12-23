import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, ClipboardList, CreditCard, DoorOpen, FileSignature, LogIn, LogOut, Sparkles, TriangleAlert, Wallet, Wrench } from "lucide-react";
import { AutoSubmitSelect, ActionButton } from "@/components/forms/form";
import { TrendChart, StatusBars, DonutChart } from "@/components/charts/charts";
import { RankBars, WeekBars } from "@/components/charts/bars";
import { Avatar, EmptyState, HeroStat, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { FilterBar } from "@/components/layout/filter-bar";
import { enumOptions } from "@/components/tables/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { dateOnly, endOfMonth, formatDate, formatDateTime, formatMoney, isoDate, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { parseList } from "@/lib/list";
import { getSettings } from "@/lib/settings";
import { landlordOptions } from "@/modules/landlords/service";
import { propertyOptions } from "@/modules/properties/service";
import { generateInvoices } from "@/modules/rent/actions";
import { backOfficeDashboard } from "@/modules/reports/service";
import { InvoiceStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = await searchParams;
  const list = parseList(raw, { sortable: [], defaultSort: "" });
  const settings = await getSettings();
  const today = todayIn(settings.timeZone);
  const from = list.filter("from") ?? isoDate(startOfMonth(today));
  const to = list.filter("to") ?? isoDate(endOfMonth(today));
  const [data, properties, landlords] = await Promise.all([
    backOfficeDashboard(actor, { from: dateOnly(from), to: dateOnly(to), propertyId: list.filter("property"), landlordId: list.filter("landlord"), status: list.filter("status") }),
    propertyOptions(actor),
    landlordOptions(actor),
  ]);
  const { kpis, currency } = data;
  const weekTotal = data.weeklyStudents.reduce((sum, d) => sum + d.value, 0);
  const alerts = [
    kpis.overdueCount > 0 && { label: `${kpis.overdueCount} overdue ${kpis.overdueCount === 1 ? "invoice" : "invoices"}`, href: `${base}/rent?status=OVERDUE` },
    kpis.urgent > 0 && { label: `${kpis.urgent} high-priority maintenance`, href: `${base}/maintenance?priority=URGENT` },
    kpis.pendingApps > 0 && { label: `${kpis.pendingApps} ${kpis.pendingApps === 1 ? "application" : "applications"} waiting for review`, href: `${base}/applications?status=SUBMITTED` },
  ].filter(Boolean) as { label: string; href: string }[];

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Good to see you, ${actor.name.split(" ")[0]}.`}
        actions={
          <>
            <LinkButton href={`${base}/applications?status=SUBMITTED`} variant="outline">Review applications</LinkButton>
            <ActionButton action={generateInvoices} size="lg" variant="default">Generate invoices</ActionButton>
          </>
        }
      />

      {alerts.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3">
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="text-sm font-semibold text-warning">Needs attention</span>
          <span className="flex flex-wrap gap-2">
            {alerts.map((alert) => (
              <Link key={alert.href} href={alert.href} className="rounded-full bg-card px-3 py-1 text-xs font-medium text-primary transition-colors hover:text-brand-ink">
                {alert.label}
              </Link>
            ))}
          </span>
        </div>
      )}

      <FilterBar action={`${base}/dashboard`} summary={`${formatDate(dateOnly(from))} – ${formatDate(dateOnly(to))}`}>
        <Input type="date" name="from" defaultValue={from} aria-label="From date" className="h-10 w-auto" />
        <Input type="date" name="to" defaultValue={to} aria-label="To date" className="h-10 w-auto" />
        <AutoSubmitSelect name="property" label="Property" value={list.filter("property")} options={properties.map((p) => ({ value: p.id, label: p.name }))} />
        {actor.role === "ADMIN" && <AutoSubmitSelect name="landlord" label="Landlord" value={list.filter("landlord")} options={landlords.map((l) => ({ value: l.id, label: l.companyName ?? l.contactName }))} />}
        <AutoSubmitSelect name="status" label="Payment status" value={list.filter("status")} options={enumOptions(InvoiceStatus, titleCase)} />
        <Button type="submit" variant="outline" size="lg">Apply</Button>
      </FilterBar>

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-12">
        <HeroStat
          className="lg:col-span-5"
          label="Total Students"
          value={kpis.students}
          hint={weekTotal > 0 ? `+${weekTotal} registered in the last 7 days` : "No new registrations this week"}
          action={<span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">This week</span>}
        >
          <WeekBars data={data.weeklyStudents} />
        </HeroStat>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:col-span-7">
          <Kpi label="New Applications" value={kpis.newApps} hint={`${kpis.pendingApps} awaiting review`} href={`${base}/applications`} icon={ClipboardList} tone="brand" />
          <Kpi label="Available Rooms" value={kpis.roomsAvailable} hint={`${kpis.available} free beds`} href={`${base}/rooms`} icon={DoorOpen} tone="success" />
          <Kpi label="Occupied Rooms" value={kpis.roomsOccupied} hint={`${kpis.occupied} of ${kpis.beds} beds`} href={`${base}/allocations`} icon={BedDouble} tone="navy" />
          <Kpi
            label="Pending Payments"
            value={formatMoney(kpis.outstanding, currency)}
            hint={`${kpis.overdueCount} overdue`}
            href={`${base}/rent?status=OVERDUE`}
            icon={CreditCard}
            tone={kpis.overdueCount ? "danger" : "default"}
          />
        </div>
      </div>

      <KpiGrid>
        <Kpi label="Total Revenue" value={formatMoney(kpis.revenue, currency)} hint="Collected in the selected period" href={`${base}/payments`} icon={Wallet} tone="success" />
        <Kpi label="Maintenance Requests" value={kpis.maintenanceOpen} hint={`${kpis.urgent} high priority`} href={`${base}/maintenance`} icon={Wrench} tone={kpis.urgent ? "warning" : "default"} />
        <Kpi label="Cleaning Tasks" value={kpis.cleaningOpen} hint={`${kpis.cleaningRate}% completed this period`} href={`${base}/cleaning`} icon={Sparkles} tone="brand" />
        <Kpi label="Awaiting Signature" value={kpis.awaitingSignature} hint="Contracts sent, not signed" href={`${base}/contracts`} icon={FileSignature} tone="navy" />
      </KpiGrid>

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Revenue analytics" description="Rent collected, last 12 months" className="lg:col-span-2">
          <TrendChart data={data.revenueTrend} dataKey="revenue" kind={{ type: "money", currency }} />
        </Panel>
        <Panel title="Accommodation overview" description="Beds in service right now">
          <DonutChart
            centerValue={`${kpis.occupancy}%`}
            centerLabel="Occupancy"
            slices={[
              { key: "occupied", label: "Occupied", value: kpis.occupied },
              { key: "available", label: "Available", value: kpis.available },
            ]}
          />
        </Panel>
      </div>

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Occupancy" description="Month end, last 12 months" className="lg:col-span-2">
          <TrendChart data={data.occupancyTrend} dataKey="occupancy" kind={{ type: "percent" }} />
        </Panel>
        <Panel title="Invoices by status" description="Due in the selected period">
          {data.paymentStatus.length ? <StatusBars data={data.paymentStatus} /> : <EmptyState title="No invoices in this period" />}
        </Panel>
      </div>

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Pending approvals" description="Oldest first" flush actions={<LinkButton href={`${base}/applications?status=SUBMITTED`} variant="ghost" size="sm">See all</LinkButton>}>
          {data.approvals.length === 0 ? (
            <EmptyState title="Nothing waiting" description="Every application has been reviewed." icon={ClipboardList} />
          ) : (
            <ul>
              {data.approvals.map((a) => (
                <ListRow
                  key={a.id}
                  href={`${base}/applications/${a.id}`}
                  icon={<Avatar name={a.student.user.name} />}
                  title={a.student.user.name}
                  meta={a.property?.name ?? "No property chosen"}
                  trailing={<StatusBadge status={a.status} />}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Upcoming check-ins" description="Next 14 days" flush actions={<LinkButton href={`${base}/allocations`} variant="ghost" size="sm">See all</LinkButton>}>
          {data.checkIns.length === 0 ? (
            <EmptyState title="No arrivals scheduled" icon={LogIn} />
          ) : (
            <ul>
              {data.checkIns.map((a) => (
                <ListRow
                  key={a.id}
                  href={`${base}/allocations/${a.id}`}
                  icon={<span className="flex size-9 items-center justify-center rounded-full bg-success-soft text-success" aria-hidden><LogIn className="size-4" /></span>}
                  title={a.student.user.name}
                  meta={`${a.bed.room.property.name} · Room ${a.bed.room.roomNumber}`}
                  trailing={<span className="text-xs font-semibold text-primary">{formatDate(a.startDate)}</span>}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Upcoming check-outs" description="Next 14 days" flush actions={<LinkButton href={`${base}/allocations`} variant="ghost" size="sm">See all</LinkButton>}>
          {data.checkOuts.length === 0 ? (
            <EmptyState title="No departures scheduled" icon={LogOut} />
          ) : (
            <ul>
              {data.checkOuts.map((a) => (
                <ListRow
                  key={a.id}
                  href={`${base}/allocations/${a.id}`}
                  icon={<span className="flex size-9 items-center justify-center rounded-full bg-warning-soft text-warning" aria-hidden><LogOut className="size-4" /></span>}
                  title={a.student.user.name}
                  meta={`${a.bed.room.property.name} · Room ${a.bed.room.roomNumber}`}
                  trailing={<span className="text-xs font-semibold text-primary">{formatDate(a.endDate)}</span>}
                />
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Recent transactions" flush actions={<LinkButton href={`${base}/payments`} variant="ghost" size="sm">See all</LinkButton>}>
          {data.recentPayments.length === 0 ? (
            <EmptyState title="No payments yet" icon={CreditCard} />
          ) : (
            <ul>
              {data.recentPayments.map((p) => (
                <ListRow
                  key={p.id}
                  icon={<Avatar name={p.student.user.name} />}
                  title={p.student.user.name}
                  meta={p.invoice.number}
                  trailing={<span className="tabular text-sm font-bold text-primary">{formatMoney(p.amount, p.currency)}</span>}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent activity" flush>
          {data.activity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul>
              {data.activity.map((a) => (
                <ListRow key={a.id} title={titleCase(a.action.replace(".", " "))} meta={`${a.actorLabel} · ${formatDateTime(a.createdAt, settings.timeZone)}`} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Applications by property" description="Submitted in the selected period">
          {data.applicationsByProperty.length === 0 ? (
            <EmptyState title="No applications in this period" icon={ClipboardList} />
          ) : (
            <RankBars data={data.applicationsByProperty} suffix="" />
          )}
        </Panel>
      </div>
    </>
  );
}
