import "server-only";
import { db } from "@/lib/database/client";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { addDays, addMonths, formatDate, formatMoney, isoDate, monthLabel, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { can, assertCan, type Actor } from "@/lib/permissions/actor";
import type { Permission } from "@/lib/permissions/matrix";
import { agreementScope, allocationScope, applicationScope, cleaningScope, invoiceScope, maintenanceScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { outstanding } from "@/modules/rent/status";
import { RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type ReportFilters = { from: Date; to: Date; propertyId?: string };
export type Column = { key: string; label: string; align?: "right" };
export type ReportResult = {
  key: string;
  title: string;
  columns: Column[];
  rows: Record<string, string | number>[];
  summary: { label: string; value: string }[];
  chart?: { label: string; value: number; format?: "money" | "percent" | "number" }[];
};

export const REPORTS: { key: string; title: string; permission: Permission; audience?: RoleName[] }[] = [
  { key: "occupancy", title: "Occupancy", permission: "reports.read" },
  { key: "property-performance", title: "Property performance", permission: "reports.read" },
  { key: "registrations", title: "Student registrations", permission: "students.read" },
  { key: "applications", title: "Applications", permission: "applications.review" },
  { key: "revenue", title: "Rental revenue", permission: "reports.financial" },
  { key: "outstanding", title: "Outstanding payments", permission: "reports.financial" },
  { key: "overdue", title: "Overdue payments", permission: "rent.read" },
  { key: "cleaning", title: "Cleaning performance", permission: "cleaning.manage" },
  { key: "maintenance", title: "Maintenance performance", permission: "maintenance.read" },
  { key: "landlord-summary", title: "Landlord financial summary", permission: "reports.financial" },
];

export const availableReports = (actor: Actor) => REPORTS.filter((r) => can(actor, r.permission));

const scopedProperties = (actor: Actor, filters: ReportFilters): Prisma.PropertyWhereInput => ({
  ...propertyScope(actor),
  ...(filters.propertyId ? { id: filters.propertyId } : {}),
});

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

async function occupancyRows(actor: Actor, filters: ReportFilters) {
  const on = todayIn((await getSettings()).timeZone);
  const properties = await db.property.findMany({
    where: { ...scopedProperties(actor, filters), archivedAt: null },
    include: {
      rooms: {
        where: { archivedAt: null },
        include: { beds: { include: { allocations: { where: { status: { in: ["RESERVED", "ACTIVE"] }, startDate: { lte: on }, endDate: { gt: on } }, select: { id: true } } } } },
      },
    },
    orderBy: { name: "asc" },
  });
  return properties.map((p) => {
    const beds = p.rooms.flatMap((r) => r.beds).filter((b) => b.status === "IN_SERVICE");
    const occupied = beds.filter((b) => b.allocations.length > 0).length;
    return { id: p.id, property: p.name, rooms: p.rooms.length, beds: beds.length, occupied, vacant: beds.length - occupied, occupancy: pct(occupied, beds.length) };
  });
}

async function revenueByProperty(actor: Actor, filters: ReportFilters) {
  const payments = await db.payment.findMany({
    where: { status: "COMPLETED", paidAt: { gte: filters.from, lt: addDays(filters.to, 1) }, invoice: { property: scopedProperties(actor, filters) } },
    select: { amount: true, invoice: { select: { propertyId: true } } },
  });
  const totals = new Map<string, number>();
  for (const p of payments) totals.set(p.invoice.propertyId, (totals.get(p.invoice.propertyId) ?? 0) + p.amount);
  return totals;
}

async function billed(actor: Actor, filters: ReportFilters) {
  return db.invoice.findMany({
    where: { dueDate: { gte: filters.from, lte: filters.to }, property: scopedProperties(actor, filters) },
    select: { amount: true, amountPaid: true, propertyId: true },
  });
}

const builders: Record<string, (actor: Actor, f: ReportFilters, currency: string) => Promise<Omit<ReportResult, "key" | "title">>> = {
  async occupancy(actor, filters) {
    const rows = await occupancyRows(actor, filters);
    const beds = rows.reduce((s, r) => s + r.beds, 0);
    const occupied = rows.reduce((s, r) => s + r.occupied, 0);
    return {
      columns: [
        { key: "property", label: "Property" },
        { key: "rooms", label: "Rooms", align: "right" },
        { key: "beds", label: "Beds", align: "right" },
        { key: "occupied", label: "Occupied", align: "right" },
        { key: "vacant", label: "Vacant", align: "right" },
        { key: "occupancyLabel", label: "Occupancy", align: "right" },
      ],
      rows: rows.map((r) => ({ ...r, occupancyLabel: `${r.occupancy}%` })),
      summary: [
        { label: "Beds", value: String(beds) },
        { label: "Occupied", value: String(occupied) },
        { label: "Occupancy", value: `${pct(occupied, beds)}%` },
      ],
      chart: rows.map((r) => ({ label: r.property, value: r.occupancy, format: "percent" })),
    };
  },
  async "property-performance"(actor, filters, currency) {
    const showMoney = can(actor, "reports.financial");
    const [rows, revenue, invoices] = await Promise.all([occupancyRows(actor, filters), revenueByProperty(actor, filters), billed(actor, filters)]);
    return {
      columns: [
        { key: "property", label: "Property" },
        { key: "occupancyLabel", label: "Occupancy", align: "right" },
        { key: "open", label: "Open maintenance", align: "right" },
        ...(showMoney ? [{ key: "collected", label: "Collected", align: "right" as const }, { key: "billed", label: "Billed", align: "right" as const }] : []),
      ],
      rows: await Promise.all(
        rows.map(async (r) => ({
          property: r.property,
          occupancyLabel: `${r.occupancy}%`,
          open: await db.maintenanceRequest.count({ where: { propertyId: r.id, status: { notIn: ["RESOLVED", "CLOSED"] } } }),
          collected: formatMoney(revenue.get(r.id) ?? 0, currency),
          billed: formatMoney(invoices.filter((i) => i.propertyId === r.id).reduce((s, i) => s + i.amount, 0), currency),
        })),
      ),
      summary: [{ label: "Properties", value: String(rows.length) }],
    };
  },
  async registrations(actor, filters) {
    const students = await db.student.findMany({
      where: { AND: [studentScope(actor), { createdAt: { gte: filters.from, lt: addDays(filters.to, 1) } }] },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    return {
      columns: [{ key: "name", label: "Student" }, { key: "email", label: "Email" }, { key: "institution", label: "Institution" }, { key: "status", label: "Status" }, { key: "registered", label: "Registered" }],
      rows: students.map((s) => ({ name: s.user.name, email: s.user.email, institution: s.institution ?? "—", status: titleCase(s.status), registered: formatDate(s.createdAt) })),
      summary: [{ label: "Registered", value: String(students.length) }],
    };
  },
  async applications(actor, filters) {
    const rows = await db.studentApplication.groupBy({
      by: ["status"],
      where: { AND: [applicationScope(actor), { createdAt: { gte: filters.from, lt: addDays(filters.to, 1) } }, filters.propertyId ? { propertyId: filters.propertyId } : {}] },
      _count: true,
    });
    const total = rows.reduce((s, r) => s + r._count, 0);
    return {
      columns: [{ key: "status", label: "Status" }, { key: "count", label: "Applications", align: "right" }],
      rows: rows.map((r) => ({ status: titleCase(r.status), count: r._count })),
      summary: [{ label: "Total", value: String(total) }],
      chart: rows.map((r) => ({ label: titleCase(r.status), value: r._count })),
    };
  },
  async revenue(actor, filters, currency) {
    const payments = await db.payment.findMany({
      where: { status: "COMPLETED", paidAt: { gte: filters.from, lt: addDays(filters.to, 1) }, invoice: { property: scopedProperties(actor, filters) } },
      select: { amount: true, paidAt: true },
    });
    const months = new Map<string, number>();
    for (let m = startOfMonth(filters.from); m <= filters.to; m = addMonths(m, 1)) months.set(monthLabel(m), 0);
    for (const p of payments) months.set(monthLabel(p.paidAt), (months.get(monthLabel(p.paidAt)) ?? 0) + p.amount);
    const total = payments.reduce((s, p) => s + p.amount, 0);
    return {
      columns: [{ key: "month", label: "Month" }, { key: "collected", label: "Collected", align: "right" }],
      rows: [...months].map(([month, value]) => ({ month, collected: formatMoney(value, currency) })),
      summary: [{ label: "Collected", value: formatMoney(total, currency) }, { label: "Payments", value: String(payments.length) }],
      chart: [...months].map(([label, value]) => ({ label, value: value / 100, format: "money" })),
    };
  },
  outstanding: (actor, filters, currency) => unpaidReport(actor, filters, currency, false),
  overdue: (actor, filters, currency) => unpaidReport(actor, filters, currency, true),
  async cleaning(actor, filters) {
    const tasks = await db.cleaningTask.findMany({
      where: { AND: [cleaningScope(actor), { scheduledFor: { gte: filters.from, lt: addDays(filters.to, 1) } }, filters.propertyId ? { propertyId: filters.propertyId } : {}] },
      include: { assignedTo: { select: { name: true } } },
    });
    const byCleaner = new Map<string, { total: number; done: number; attention: number }>();
    for (const t of tasks) {
      const row = byCleaner.get(t.assignedTo.name) ?? { total: 0, done: 0, attention: 0 };
      row.total++;
      if (t.status === "COMPLETED") row.done++;
      if (t.status === "REQUIRES_ATTENTION") row.attention++;
      byCleaner.set(t.assignedTo.name, row);
    }
    const done = tasks.filter((t) => t.status === "COMPLETED").length;
    return {
      columns: [{ key: "cleaner", label: "Cleaner" }, { key: "total", label: "Tasks", align: "right" }, { key: "done", label: "Completed", align: "right" }, { key: "attention", label: "Needs attention", align: "right" }, { key: "rate", label: "Completion", align: "right" }],
      rows: [...byCleaner].map(([cleaner, r]) => ({ cleaner, ...r, rate: `${pct(r.done, r.total)}%` })),
      summary: [{ label: "Tasks", value: String(tasks.length) }, { label: "Completion", value: `${pct(done, tasks.length)}%` }],
    };
  },
  async maintenance(actor, filters) {
    const requests = await db.maintenanceRequest.findMany({
      where: { AND: [maintenanceScope(actor), { createdAt: { gte: filters.from, lt: addDays(filters.to, 1) } }, filters.propertyId ? { propertyId: filters.propertyId } : {}] },
      select: { category: true, status: true, createdAt: true, resolvedAt: true },
    });
    const byCategory = new Map<string, { total: number; open: number; hours: number; resolved: number }>();
    for (const r of requests) {
      const row = byCategory.get(r.category) ?? { total: 0, open: 0, hours: 0, resolved: 0 };
      row.total++;
      if (r.resolvedAt) {
        row.resolved++;
        row.hours += (r.resolvedAt.getTime() - r.createdAt.getTime()) / 3_600_000;
      } else row.open++;
      byCategory.set(r.category, row);
    }
    return {
      columns: [{ key: "category", label: "Category" }, { key: "total", label: "Requests", align: "right" }, { key: "open", label: "Open", align: "right" }, { key: "avg", label: "Avg. hours to resolve", align: "right" }],
      rows: [...byCategory].map(([category, r]) => ({ category: titleCase(category), total: r.total, open: r.open, avg: r.resolved ? Math.round(r.hours / r.resolved) : "—" })),
      summary: [{ label: "Requests", value: String(requests.length) }, { label: "Open", value: String(requests.filter((r) => !r.resolvedAt).length) }],
      chart: [...byCategory].map(([category, r]) => ({ label: titleCase(category), value: r.total })),
    };
  },
  async "landlord-summary"(actor, filters, currency) {
    const properties = await db.property.findMany({ where: scopedProperties(actor, filters), include: { landlord: true } });
    const [revenue, invoices, occupancy] = await Promise.all([revenueByProperty(actor, filters), billed(actor, filters), occupancyRows(actor, filters)]);
    const rows = new Map<string, { landlord: string; properties: number; collected: number; billed: number; beds: number; occupied: number }>();
    for (const p of properties) {
      const name = p.landlord.companyName ?? p.landlord.contactName;
      const row = rows.get(p.landlordId) ?? { landlord: name, properties: 0, collected: 0, billed: 0, beds: 0, occupied: 0 };
      const o = occupancy.find((r) => r.id === p.id);
      row.properties++;
      row.collected += revenue.get(p.id) ?? 0;
      row.billed += invoices.filter((i) => i.propertyId === p.id).reduce((s, i) => s + i.amount, 0);
      row.beds += o?.beds ?? 0;
      row.occupied += o?.occupied ?? 0;
      rows.set(p.landlordId, row);
    }
    const all = [...rows.values()];
    return {
      columns: [{ key: "landlord", label: "Landlord" }, { key: "properties", label: "Properties", align: "right" }, { key: "occupancy", label: "Occupancy", align: "right" }, { key: "billed", label: "Billed", align: "right" }, { key: "collected", label: "Collected", align: "right" }],
      rows: all.map((r) => ({ landlord: r.landlord, properties: r.properties, occupancy: `${pct(r.occupied, r.beds)}%`, billed: formatMoney(r.billed, currency), collected: formatMoney(r.collected, currency) })),
      summary: [{ label: "Collected", value: formatMoney(all.reduce((s, r) => s + r.collected, 0), currency) }],
    };
  },
};

async function unpaidReport(actor: Actor, filters: ReportFilters, currency: string, overdueOnly: boolean) {
  const landlord = actor.role === RoleName.LANDLORD;
  const invoices = await db.invoice.findMany({
    where: {
      AND: [
        invoiceScope(actor),
        { status: overdueOnly ? "OVERDUE" : { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } },
        { dueDate: { gte: filters.from, lte: filters.to } },
        filters.propertyId ? { propertyId: filters.propertyId } : {},
      ],
    },
    include: { property: { select: { name: true } }, student: { include: { user: { select: { name: true } } } } },
    orderBy: { dueDate: "asc" },
    take: 1000,
  });
  const total = invoices.reduce((s, i) => s + outstanding(i), 0);
  return {
    columns: [
      { key: "number", label: "Invoice" },
      // Landlords see property totals, never who owes the money.
      ...(landlord ? [] : [{ key: "student", label: "Student" }]),
      { key: "property", label: "Property" },
      { key: "due", label: "Due" },
      { key: "status", label: "Status" },
      { key: "balance", label: "Outstanding", align: "right" as const },
    ],
    rows: invoices.map((i) => ({
      number: i.number,
      ...(landlord ? {} : { student: i.student.user.name }),
      property: i.property.name,
      due: formatDate(i.dueDate),
      status: titleCase(i.status),
      balance: formatMoney(outstanding(i), i.currency),
    })),
    summary: [{ label: "Invoices", value: String(invoices.length) }, { label: "Outstanding", value: formatMoney(total, currency) }],
  };
}

export async function runReport(actor: Actor, key: string, filters: ReportFilters): Promise<ReportResult> {
  const definition = REPORTS.find((r) => r.key === key);
  if (!definition) throw new NotFoundError();
  if (!can(actor, definition.permission)) throw new ForbiddenError();
  if (filters.propertyId && !(await db.property.findFirst({ where: { id: filters.propertyId, ...propertyScope(actor) } }))) throw new NotFoundError();
  const settings = await getSettings();
  const result = await builders[key](actor, filters, settings.currency);
  return { key, title: definition.title, ...result };
}

export function csvCell(value: string | number) {
  const text = String(value);
  // Spreadsheet apps execute cells beginning with these characters.
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export const toCsv = (report: ReportResult) =>
  [report.columns.map((c) => csvCell(c.label)).join(","), ...report.rows.map((row) => report.columns.map((c) => csvCell(row[c.key] ?? "")).join(","))].join("\r\n");

// ------------------------------------------------------------------ Dashboards

export type DashboardFilters = { from: Date; to: Date; propertyId?: string; landlordId?: string; status?: string };

export async function backOfficeDashboard(actor: Actor, filters: DashboardFilters) {
  assertCan(actor, "properties.read");
  const settings = await getSettings();
  const today = todayIn(settings.timeZone);
  const property: Prisma.PropertyWhereInput = {
    ...propertyScope(actor),
    archivedAt: null,
    ...(filters.propertyId ? { id: filters.propertyId } : {}),
    ...(filters.landlordId ? { landlordId: filters.landlordId } : {}),
  };
  const statusFilter = filters.status ? { status: filters.status as never } : {};
  const live = { status: { in: ["RESERVED", "ACTIVE"] as ("RESERVED" | "ACTIVE")[] } };
  const paidWindow = { paidAt: { gte: filters.from, lt: addDays(filters.to, 1) } };

  const [properties, rooms, beds, occupied, students, pendingApps, newApps, windowPayments, unpaid, statusGroups, maintenanceOpen, urgent, cleaningAll, cleaningDone, recentPayments, activity, approvals] = await Promise.all([
    db.property.count({ where: property }),
    db.room.count({ where: { archivedAt: null, property } }),
    db.bed.count({ where: { status: "IN_SERVICE", room: { archivedAt: null, property } } }),
    db.bed.count({ where: { status: "IN_SERVICE", room: { archivedAt: null, property }, allocations: { some: { ...live, startDate: { lte: today }, endDate: { gt: today } } } } }),
    db.student.count({ where: studentScope(actor) }),
    db.studentApplication.count({ where: { AND: [applicationScope(actor), { status: { in: ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"] } }, filters.propertyId ? { propertyId: filters.propertyId } : {}] } }),
    db.studentApplication.count({ where: { AND: [applicationScope(actor), { submittedAt: { gte: filters.from, lt: addDays(filters.to, 1) } }] } }),
    db.payment.findMany({ where: { status: "COMPLETED", ...paidWindow, invoice: { property } }, select: { amount: true } }),
    db.invoice.findMany({ where: { status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] }, property, ...statusFilter }, select: { amount: true, amountPaid: true, status: true } }),
    db.invoice.groupBy({ by: ["status"], where: { property, dueDate: { gte: filters.from, lte: filters.to } }, _count: true }),
    db.maintenanceRequest.count({ where: { property, status: { notIn: ["RESOLVED", "CLOSED"] } } }),
    db.maintenanceRequest.count({ where: { property, status: { notIn: ["RESOLVED", "CLOSED"] }, priority: { in: ["HIGH", "URGENT"] } } }),
    db.cleaningTask.count({ where: { property, scheduledFor: { gte: filters.from, lt: addDays(filters.to, 1) } } }),
    db.cleaningTask.count({ where: { property, status: "COMPLETED", scheduledFor: { gte: filters.from, lt: addDays(filters.to, 1) } } }),
    db.payment.findMany({
      where: { invoice: { property } },
      include: { student: { include: { user: { select: { name: true } } } }, invoice: { select: { number: true } } },
      orderBy: { paidAt: "desc" },
      take: 6,
    }),
    actor.role === RoleName.ADMIN ? db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8 }) : db.auditLog.findMany({ where: { actorId: actor.userId }, orderBy: { createdAt: "desc" }, take: 8 }),
    db.studentApplication.findMany({
      where: { AND: [applicationScope(actor), { status: { in: ["SUBMITTED", "UNDER_REVIEW"] } }] },
      include: { student: { include: { user: { select: { name: true } } } }, property: { select: { name: true } } },
      orderBy: { submittedAt: "asc" },
      take: 5,
    }),
  ]);

  const trendStart = addMonths(startOfMonth(today), -11);
  const [trendPayments, trendAllocations] = await Promise.all([
    db.payment.findMany({ where: { status: "COMPLETED", paidAt: { gte: trendStart }, invoice: { property } }, select: { amount: true, paidAt: true } }),
    db.roomAllocation.findMany({
      where: { status: { in: ["RESERVED", "ACTIVE", "ENDED"] }, endDate: { gte: trendStart }, bed: { room: { property } } },
      select: { startDate: true, endDate: true },
    }),
  ]);
  // Operational detail the dashboard needs on top of the headline figures: the
  // last seven days of registrations, the next fortnight of arrivals and
  // departures, the open work queues and where applications are landing.
  const weekStart = addDays(today, -6);
  const fortnight = addDays(today, 14);
  const occupiedBed = { status: "IN_SERVICE" as const, allocations: { some: { ...live, startDate: { lte: today }, endDate: { gt: today } } } };
  const freeBed = { status: "IN_SERVICE" as const, allocations: { none: { ...live, startDate: { lte: today }, endDate: { gt: today } } } };
  const allocationInclude = {
    student: { include: { user: { select: { name: true } } } },
    bed: { select: { label: true, room: { select: { roomNumber: true, property: { select: { name: true } } } } } },
  };
  const arriving = { AND: [allocationScope(actor), { status: { in: ["RESERVED", "ACTIVE"] as ("RESERVED" | "ACTIVE")[] }, bed: { room: { property } } }] };

  const [weekStudents, checkIns, checkOuts, cleaningOpen, awaitingSignature, roomsAvailable, roomsOccupied, applicationsByProperty] = await Promise.all([
    db.student.findMany({ where: { AND: [studentScope(actor), { createdAt: { gte: weekStart } }] }, select: { createdAt: true } }),
    db.roomAllocation.findMany({ where: { AND: [...arriving.AND, { startDate: { gte: today, lt: fortnight } }] }, include: allocationInclude, orderBy: { startDate: "asc" }, take: 5 }),
    db.roomAllocation.findMany({ where: { AND: [...arriving.AND, { endDate: { gte: today, lt: fortnight } }] }, include: allocationInclude, orderBy: { endDate: "asc" }, take: 5 }),
    db.cleaningTask.count({ where: { property, status: { notIn: ["COMPLETED", "REJECTED"] } } }),
    db.contract.count({ where: { student: studentScope(actor), status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } } }),
    db.room.count({ where: { archivedAt: null, property, beds: { some: freeBed } } }),
    db.room.count({ where: { archivedAt: null, property, beds: { some: occupiedBed, none: freeBed } } }),
    db.studentApplication.groupBy({ by: ["propertyId"], where: { AND: [applicationScope(actor), { submittedAt: { gte: filters.from, lt: addDays(filters.to, 1) } }] }, _count: true }),
  ]);

  const dayOf = (date: Date) => isoDate(todayIn(settings.timeZone, date));
  const weeklyStudents = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(weekStart, i);
    return {
      label: new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(day),
      value: weekStudents.filter((s) => dayOf(s.createdAt) === isoDate(day)).length,
    };
  });

  const topIds = applicationsByProperty
    .filter((g) => g.propertyId)
    .sort((a, b) => b._count - a._count)
    .slice(0, 5);
  const topNames = topIds.length
    ? await db.property.findMany({ where: { id: { in: topIds.map((g) => g.propertyId as string) } }, select: { id: true, name: true } })
    : [];
  const applicationsByPropertyRows = topIds.map((g) => ({
    key: g.propertyId as string,
    label: topNames.find((p) => p.id === g.propertyId)?.name ?? "Unassigned",
    value: g._count,
  }));

  const months = Array.from({ length: 12 }, (_, i) => addMonths(trendStart, i));
  const revenueTrend = months.map((m) => ({
    month: monthLabel(m),
    revenue: trendPayments.filter((p) => monthLabel(p.paidAt) === monthLabel(m)).reduce((s, p) => s + p.amount, 0) / 100,
  }));
  const occupancyTrend = months.map((m) => {
    const point = m.getTime() === startOfMonth(today).getTime() ? today : addDays(addMonths(m, 1), -1);
    const held = trendAllocations.filter((a) => a.startDate <= point && a.endDate > point).length;
    return { month: monthLabel(m), occupancy: pct(held, beds) };
  });

  return {
    currency: settings.currency,
    kpis: {
      properties,
      rooms,
      beds,
      occupied,
      available: beds - occupied,
      occupancy: pct(occupied, beds),
      students,
      pendingApps,
      newApps,
      revenue: windowPayments.reduce((s, p) => s + p.amount, 0),
      outstanding: unpaid.reduce((s, i) => s + outstanding(i), 0),
      overdueCount: unpaid.filter((i) => i.status === "OVERDUE").length,
      maintenanceOpen,
      urgent,
      cleaningAll,
      cleaningDone,
      cleaningRate: pct(cleaningDone, cleaningAll),
      cleaningOpen,
      awaitingSignature,
      roomsAvailable,
      roomsOccupied,
    },
    revenueTrend,
    occupancyTrend,
    paymentStatus: statusGroups.map((g) => ({ status: g.status, label: titleCase(g.status), count: g._count })),
    recentPayments,
    activity,
    approvals,
    weeklyStudents,
    checkIns,
    checkOuts,
    applicationsByProperty: applicationsByPropertyRows,
  };
}

export async function landlordDashboard(actor: Actor) {
  const settings = await getSettings();
  const today = todayIn(settings.timeZone);
  const from = addMonths(startOfMonth(today), -5);
  const filters = { from, to: today };
  const rows = await occupancyRows(actor, filters);
  const [revenue, unpaid, maintenance, agreements, signatures, documents, trendPayments] = await Promise.all([
    revenueByProperty(actor, filters),
    db.invoice.findMany({ where: { AND: [invoiceScope(actor), { status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }] }, select: { amount: true, amountPaid: true } }),
    db.maintenanceRequest.findMany({
      where: { AND: [maintenanceScope(actor), { status: { notIn: ["RESOLVED", "CLOSED"] } }] },
      include: { property: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    db.rentalAgreement.findMany({
      where: agreementScope(actor),
      include: { property: { select: { name: true } }, student: { include: { user: { select: { name: true } } } } },
      orderBy: { startDate: "desc" },
      take: 5,
    }),
    db.contract.count({ where: { agreement: agreementScope(actor), status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } } }),
    db.document.count({ where: { property: propertyScope(actor) } }),
    db.payment.findMany({ where: { status: "COMPLETED", paidAt: { gte: from }, invoice: { property: propertyScope(actor) } }, select: { amount: true, paidAt: true } }),
  ]);
  const beds = rows.reduce((s, r) => s + r.beds, 0);
  const occupied = rows.reduce((s, r) => s + r.occupied, 0);
  const trendMonths = Array.from({ length: 6 }, (_, i) => addMonths(startOfMonth(from), i));
  const revenueTrend = trendMonths.map((m) => ({
    month: monthLabel(m),
    revenue: trendPayments.filter((p) => monthLabel(p.paidAt) === monthLabel(m)).reduce((sum, p) => sum + p.amount, 0) / 100,
  }));
  return {
    currency: settings.currency,
    properties: rows.map((r) => ({ ...r, collected: revenue.get(r.id) ?? 0 })),
    beds,
    occupied,
    available: beds - occupied,
    occupancy: pct(occupied, beds),
    collected: [...revenue.values()].reduce((s, v) => s + v, 0),
    outstanding: unpaid.reduce((s, i) => s + outstanding(i), 0),
    maintenance,
    agreements,
    signatures,
    documents,
    revenueTrend,
  };
}

export async function globalSearch(actor: Actor, q: string) {
  const term = { contains: q, mode: "insensitive" as const };
  const [students, properties, invoices] = await Promise.all([
    can(actor, "students.read")
      ? db.student.findMany({ where: { AND: [studentScope(actor), { OR: [{ user: { name: term } }, { user: { email: term } }] }] }, include: { user: { select: { name: true, email: true } } }, take: 8 })
      : [],
    db.property.findMany({ where: { ...propertyScope(actor), OR: [{ name: term }, { city: term }] }, select: { id: true, name: true, city: true }, take: 8 }),
    can(actor, "rent.read") ? db.invoice.findMany({ where: { AND: [invoiceScope(actor), { number: term }] }, select: { id: true, number: true, status: true }, take: 8 }) : [],
  ]);
  return { students, properties, invoices };
}
