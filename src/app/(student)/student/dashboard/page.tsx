import type { Metadata } from "next";
import { Bell, BedDouble, CalendarDays, ClipboardList, CreditCard, Wallet, Wrench } from "lucide-react";
import { EmptyState, Facts, HeroStat, Kpi, KpiGrid, LinkButton, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { db } from "@/lib/database/client";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { currentAllocation } from "@/modules/allocations/service";
import { recentNotifications } from "@/modules/notifications/service";
import { studentFinancials } from "@/modules/rent/service";

export const metadata: Metadata = { title: "Dashboard" };

export default async function StudentDashboard() {
  const actor = await requireActor("STUDENT");
  const studentId = actor.studentId!;
  const [allocation, money, application, maintenance, notices] = await Promise.all([
    currentAllocation(studentId),
    studentFinancials(actor),
    db.studentApplication.findFirst({ where: { studentId }, orderBy: { createdAt: "desc" }, include: { property: { select: { name: true } } } }),
    db.maintenanceRequest.findMany({ where: { studentId, status: { notIn: ["CLOSED"] } }, orderBy: { createdAt: "desc" }, take: 4 }),
    recentNotifications(actor),
  ]);
  const room = allocation?.bed.room;
  return (
    <>
      <PageHeader title={`Welcome, ${actor.name.split(" ")[0]}`} description="Your room, your rent and your requests." />

      <div className="mb-4 grid gap-3 sm:gap-4 lg:grid-cols-12">
        <HeroStat
          className="lg:col-span-5"
          label={money.outstanding ? "Outstanding balance" : "Your balance"}
          value={formatMoney(money.outstanding)}
          hint={money.next ? `Next payment due ${formatDate(money.next.dueDate)}` : "Nothing due right now"}
          action={<LinkButton href="/student/payments" variant="secondary" size="sm" className="bg-white/15 text-white hover:bg-white/25">Payments</LinkButton>}
        >
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white/12 px-3.5 py-3">
              <dt className="text-xs font-medium text-white/70">Your room</dt>
              <dd className="mt-0.5 truncate text-sm font-semibold">{room ? `${room.property.name} · ${room.roomNumber}` : "Not allocated"}</dd>
            </div>
            <div className="rounded-2xl bg-white/12 px-3.5 py-3">
              <dt className="text-xs font-medium text-white/70">Next amount</dt>
              <dd className="tabular mt-0.5 truncate text-sm font-semibold">{money.next ? formatMoney(money.next.amount, money.next.currency) : "—"}</dd>
            </div>
          </dl>
        </HeroStat>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:col-span-7">
          <Kpi
            label="Monthly rent"
            value={allocation?.agreement ? formatMoney(allocation.agreement.monthlyRent, allocation.agreement.currency) : "—"}
            hint={room ? `Room ${room.roomNumber}` : "No room allocated yet"}
            icon={Wallet}
            tone="navy"
          />
          <Kpi label="Next payment" value={money.next ? formatDate(money.next.dueDate) : "—"} hint={money.next ? formatMoney(money.next.amount, money.next.currency) : "Nothing scheduled"} href="/student/payments" icon={CreditCard} tone="brand" />
          <Kpi label="Stay ends" value={allocation ? formatDate(allocation.endDate) : "—"} hint={allocation ? `From ${formatDate(allocation.startDate)}` : "No allocation"} href="/student/agreement" icon={CalendarDays} tone="success" />
          <Kpi label="Open requests" value={maintenance.length} hint="Maintenance you reported" href="/student/maintenance" icon={Wrench} tone={maintenance.length ? "warning" : "default"} />
        </div>
      </div>

      {application && (
        <KpiGrid className="lg:grid-cols-2">
          <Kpi label="Latest application" value={<StatusBadge status={application.status} />} hint={application.property?.name ?? "No property chosen"} href="/student/applications" icon={ClipboardList} tone="brand" />
          <Kpi label="Unread notifications" value={notices.filter((n) => !n.readAt).length} hint="From your accommodation team" href="/student/notifications" icon={Bell} tone="navy" />
        </KpiGrid>
      )}

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Your accommodation" actions={room ? <LinkButton href="/student/agreement" variant="ghost" size="sm">Agreement</LinkButton> : undefined}>
          {room ? (
            <Facts
              items={[
                ["Property", room.property.name],
                ["Room", `${room.roomNumber}, ${allocation.bed.label}`],
                ["Address", `${room.property.addressLine1}, ${room.property.city}`],
                ["Stay", `${formatDate(allocation.startDate)} to ${formatDate(allocation.endDate)}`],
              ]}
            />
          ) : (
            <EmptyState icon={BedDouble} title="No room yet" description="Browse accommodation and apply." action={<LinkButton href="/student/accommodation">Find accommodation</LinkButton>} />
          )}
        </Panel>

        <Panel title="Maintenance requests" flush actions={<LinkButton href="/student/maintenance/new" variant="ghost" size="sm">Report an issue</LinkButton>}>
          {maintenance.length === 0 ? (
            <EmptyState icon={Wrench} title="No open requests" description="Report anything that needs fixing and track it here." />
          ) : (
            <ul>
              {maintenance.map((m) => (
                <ListRow key={m.id} href={`/student/maintenance/${m.id}`} title={m.title} meta={formatDate(m.createdAt)} trailing={<StatusBadge status={m.status} />} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent notifications" flush className="lg:col-span-2" actions={<LinkButton href="/student/notifications" variant="ghost" size="sm">See all</LinkButton>}>
          {notices.length === 0 ? (
            <EmptyState icon={Bell} title="Nothing yet" />
          ) : (
            <ul>
              {notices.map((n) => (
                <ListRow
                  key={n.id}
                  icon={<span className="flex size-9 items-center justify-center rounded-full bg-brand-soft text-brand-ink" aria-hidden><Bell className="size-4" /></span>}
                  title={n.title}
                  meta={formatDateTime(n.createdAt)}
                  trailing={!n.readAt ? <span className="inline-block size-2 rounded-full bg-brand" aria-label="Unread" /> : undefined}
                />
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
