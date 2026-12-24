import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BedDouble, ClipboardList, CreditCard, DoorOpen, FileSignature, LogIn, LogOut, Sparkles, TriangleAlert, Wallet, Wrench } from "lucide-react";
import { AutoSubmitSelect, ActionButton } from "@/components/forms/form";
import { DonutChart, StatusBars, TrendChart } from "@/components/charts/lazy";
import { WeekBars } from "@/components/charts/bars";
import { FilterBar } from "@/components/layout/filter-bar";
import { Avatar, EmptyState, HeroStat, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { dateOnly, endOfMonth, formatDate, formatDateTime, formatMoney, isoDate, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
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
  const { kpis, currency, todayActivities } = data;
  const weekTotal = data.weeklyStudents.reduce((sum, d) => sum + d.value, 0);
  const alerts = [
    kpis.overdueCount > 0 && { label: `${kpis.overdueCount} overdue ${kpis.overdueCount === 1 ? "invoice" : "invoices"}`, href: `${base}/rent?status=OVERDUE` },
    kpis.urgent > 0 && { label: `${kpis.urgent} high-priority ${kpis.urgent === 1 ? "repair" : "repairs"}`, href: `${base}/maintenance` },
    kpis.pendingApps > 0 && { label: `${kpis.pendingApps} ${kpis.pendingApps === 1 ? "application" : "applications"} to review`, href: `${base}/applications` },
    todayActivities.awaitingContracts.length > 0 && { label: "Agreements awaiting signature", href: `${base}/documents` },
  ].filter(Boolean) as { label: string; href: string }[];
  const rentDue = [...todayActivities.overdueInvoicesList, ...todayActivities.dueTodayInvoices].slice(0, 5);

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Welcome back, ${actor.name.split(" ")[0]}.`}
        actions={
          <>
            {can(actor, "applications.read") && <LinkButton href={`${base}/applications?status=SUBMITTED`} variant="outline">Review applications</LinkButton>}
            {can(actor, "rent.write") && <ActionButton action={generateInvoices} size="lg" variant="default">Generate invoices</ActionButton>}
          </>
        }
      />

      {alerts.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3">
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="text-sm font-semibold text-warning">Needs attention</span>
          <span className="flex flex-wrap gap-2">
            {alerts.map((alert) => (
              <Link key={alert.label} href={alert.href} className="inline-flex min-h-8 items-center rounded-full bg-card px-3 text-xs font-medium text-primary transition-colors hover:text-brand-ink">{alert.label}</Link>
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
          label="Total students"
          value={kpis.students}
          hint={`${kpis.activeStudents} living with us now${weekTotal > 0 ? ` · ${weekTotal} registered in the last 7 days` : ""}`}
          action={<Link href={`${base}/students`} className="inline-flex min-h-8 items-center rounded-full bg-white/15 px-3 text-xs font-semibold hover:bg-white/25">View all</Link>}
        >
          <WeekBars data={data.weeklyStudents} />
        </HeroStat>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:col-span-7">
          <Kpi label="New applications" value={kpis.newApps} hint={`${kpis.pendingApps} awaiting review`} href={`${base}/applications`} icon={ClipboardList} tone="brand" />
          <Kpi label="Available rooms" value={kpis.availableRooms} hint={`${kpis.available} free beds`} href={`${base}/rooms?status=AVAILABLE`} icon={DoorOpen} tone="success" />
          <Kpi label="Occupied rooms" value={kpis.occupiedRooms} hint={`${kpis.occupied} of ${kpis.beds} beds`} href={`${base}/rooms?status=OCCUPIED`} icon={BedDouble} tone="navy" />
          <Kpi label="Outstanding rent" value={formatMoney(kpis.outstanding, currency)} hint={`${formatMoney(kpis.overdueRent, currency)} overdue`} href={`${base}/rent?status=${kpis.overdueCount ? "OVERDUE" : "PENDING"}`} icon={CreditCard} tone={kpis.overdueCount ? "danger" : "default"} />
        </div>
      </div>

      {/* Each section becomes interactive on its own. In one piece, that work
          freezes a slow phone for half a second. */}
      <Suspense>
        <KpiGrid>
          <Kpi label="Rent collected" value={formatMoney(kpis.revenue, currency)} hint="In the selected period" href={`${base}/payments`} icon={Wallet} tone="success" />
          <Kpi label="Maintenance requests" value={kpis.maintenanceOpen} hint={`${kpis.urgent} high priority`} href={`${base}/maintenance`} icon={Wrench} tone={kpis.urgent ? "warning" : "default"} />
          <Kpi label="Cleaning done" value={`${kpis.cleaningDone}/${kpis.cleaningAll}`} hint={`${kpis.cleaningRate}% in the selected period`} href={`${base}/cleaning`} icon={Sparkles} tone="brand" />
          <Kpi label="Open agreements" value={kpis.pendingAgreements} hint="Drafted or awaiting signature" href={`${base}/documents`} icon={FileSignature} tone="navy" />
        </KpiGrid>
      </Suspense>

      <Suspense>
        <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
          <Panel title="Rent collected" description="Last 12 months" className="lg:col-span-2">
            <TrendChart data={data.revenueTrend} dataKey="revenue" kind={{ type: "money", currency }} />
          </Panel>
          <Panel title="Occupancy today" description={`${kpis.properties} ${kpis.properties === 1 ? "property" : "properties"}, ${kpis.rooms} rooms`}>
            <DonutChart
              centerValue={`${kpis.occupancy}%`}
              centerLabel="Occupied"
              slices={[
                { key: "occupied", label: "Occupied beds", value: kpis.occupied },
                { key: "available", label: "Free beds", value: kpis.available },
              ]}
            />
          </Panel>
        </div>
      </Suspense>

      <Suspense>
        <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
          <Panel title="Applications to review" flush actions={<LinkButton href={`${base}/applications`} variant="ghost" size="sm">See all</LinkButton>}>
            {todayActivities.approvals.length === 0 ? <EmptyState title="Nothing waiting" icon={ClipboardList} /> : (
              <ul>
                {todayActivities.approvals.map((a) => (
                  <li key={a.id}><ListRow href={`${base}/applications/${a.id}`} icon={<Avatar name={a.student.name} />} title={a.student.name} meta={a.property?.name ?? "Any property"} trailing={<StatusBadge status={a.status} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Check-ins due" description="Late and next 7 days" flush actions={<LinkButton href={`${base}/check-in-out`} variant="ghost" size="sm">See all</LinkButton>}>
            {todayActivities.upcomingCheckIns.length === 0 ? <EmptyState title="No arrivals" icon={LogIn} /> : (
              <ul>
                {todayActivities.upcomingCheckIns.map((a) => (
                  <li key={a.id}><ListRow href={`${base}/check-in-out?tab=checkin&stay=${a.id}`} icon={<Avatar name={a.student.name} />} title={a.student.name} meta={`${a.bed.room.property.name} · Room ${a.bed.room.roomNumber}`} trailing={<DueDay date={a.startDate} late={a.startDate < todayActivities.today} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Check-outs due" description="Late and next 7 days" flush actions={<LinkButton href={`${base}/check-in-out`} variant="ghost" size="sm">See all</LinkButton>}>
            {todayActivities.upcomingCheckOuts.length === 0 ? <EmptyState title="No departures" icon={LogOut} /> : (
              <ul>
                {todayActivities.upcomingCheckOuts.map((a) => (
                  <li key={a.id}><ListRow href={`${base}/check-in-out?tab=checkout&stay=${a.id}`} icon={<Avatar name={a.student.name} />} title={a.student.name} meta={`${a.bed.room.property.name} · Room ${a.bed.room.roomNumber}`} trailing={<DueDay date={a.endDate} late={a.endDate < todayActivities.today} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </Suspense>

      <Suspense>
        <div className="mb-4 grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Panel title="Rent due and overdue" flush>
            {rentDue.length === 0 ? <EmptyState title="No rent due this week" icon={CreditCard} /> : (
              <ul>
                {rentDue.map((inv) => (
                  <li key={inv.id}><ListRow href={`${base}/rent?q=${inv.number}`} title={inv.student.name} meta={`${formatMoney(inv.amount - inv.amountPaid, inv.currency)} · due ${formatDate(inv.dueDate)}`} trailing={<StatusBadge status={inv.status} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Awaiting signature" flush>
            {todayActivities.awaitingContracts.length === 0 ? <EmptyState title="Nothing to sign" icon={FileSignature} /> : (
              <ul>
                {todayActivities.awaitingContracts.map((c) => (
                  <li key={c.id}><ListRow href={`${base}/contracts/${c.id}`} title={c.student?.name ?? c.landlord?.contactName ?? c.title} meta={c.title} trailing={<StatusBadge status={c.status} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Cleaning due" flush>
            {todayActivities.todaysCleaning.length === 0 ? <EmptyState title="No cleaning due" icon={Sparkles} /> : (
              <ul>
                {todayActivities.todaysCleaning.map((t) => (
                  <li key={t.id}><ListRow href={`${base}/cleaning/${t.id}`} title={t.title} meta={`${t.student?.name ?? "Unassigned"} · ${t.property.name}`} trailing={<StatusBadge status={t.status} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Open maintenance" flush>
            {todayActivities.openMaintenanceList.length === 0 ? <EmptyState title="No open requests" icon={Wrench} /> : (
              <ul>
                {todayActivities.openMaintenanceList.map((m) => (
                  <li key={m.id}><ListRow href={`${base}/maintenance/${m.id}`} title={m.title} meta={m.property.name} trailing={<StatusBadge status={m.priority} />} /></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </Suspense>

      <Suspense>
        <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
          <Panel title="Occupancy trend" description="Month end, last 12 months" className="lg:col-span-2"><TrendChart data={data.occupancyTrend} dataKey="occupancy" kind={{ type: "percent" }} /></Panel>
          <Panel title="Invoices by status" description="Due in the selected period">
            {data.paymentStatus.length ? <StatusBars data={data.paymentStatus} /> : <EmptyState title="No invoices in this period" />}
          </Panel>
        </div>
      </Suspense>

      <Suspense>
        <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
          <Panel title="Recent payments" flush actions={<LinkButton href={`${base}/payments`} variant="ghost" size="sm">See all</LinkButton>}>
            {data.recentPayments.length === 0 ? <EmptyState title="No payments yet" icon={CreditCard} /> : (
              <ul>
                {data.recentPayments.map((p) => (
                  <li key={p.id}><ListRow icon={<Avatar name={p.student.name} />} title={p.student.name} meta={p.invoice.number} trailing={<span className="tabular text-sm font-bold text-primary">{formatMoney(p.amount, p.currency)}</span>} /></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Recent activity" flush>
            {data.activity.length === 0 ? <EmptyState title="No activity yet" /> : (
              <ul>
                {data.activity.map((a) => (
                  <li key={a.id}><ListRow title={titleCase(a.action.replace(/[._]/g, " "))} meta={`${a.actorLabel} · ${formatDateTime(a.createdAt, settings.timeZone)}`} /></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </Suspense>
    </>
  );
}

function DueDay({ date, late }: { date: Date; late: boolean }) {
  return (
    <span className="text-right text-xs font-semibold text-primary">
      {formatDate(date)}
      {late && <span className="block">Late</span>}
    </span>
  );
}
