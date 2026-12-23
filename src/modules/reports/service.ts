import "server-only";
import { landlordContracts } from "@/modules/contracts/service";
import { db } from "@/lib/database/client";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { addDays, addMonths, formatDate, formatMoney, monthLabel, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { can, assertCan, type Actor } from "@/lib/permissions/actor";
import type { Permission } from "@/lib/permissions/matrix";
import { applicationScope, cleaningScope, invoiceScope, maintenanceScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { netPaid, outstanding } from "@/modules/rent/status";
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

export const REPORTS: { key: string; title: string; permission: Permission }[] = [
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
    select: { amount: true, refundedAmount: true, invoice: { select: { propertyId: true } } },
  });
  const totals = new Map<string, number>();
  for (const p of payments) totals.set(p.invoice.propertyId, (totals.get(p.invoice.propertyId) ?? 0) + netPaid(p));
  return totals;
}

async function billedByProperty(actor: Actor, filters: ReportFilters) {
  const rows = await db.invoice.groupBy({ by: ["propertyId"], where: { dueDate: { gte: filters.from, lte: filters.to }, property: scopedProperties(actor, filters) }, _sum: { amount: true } });
  return new Map(rows.map((r) => [r.propertyId, r._sum.amount ?? 0]));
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
    const [rows, revenue, invoices, repairs] = await Promise.all([
      occupancyRows(actor, filters),
      revenueByProperty(actor, filters),
      billedByProperty(actor, filters),
      db.maintenanceRequest.groupBy({ by: ["propertyId"], where: { property: scopedProperties(actor, filters), status: { notIn: ["RESOLVED", "CLOSED"] } }, _count: true }),
    ]);
    const open = new Map(repairs.map((r) => [r.propertyId, r._count]));
    return {
      columns: [
        { key: "property", label: "Property" },
        { key: "occupancyLabel", label: "Occupancy", align: "right" },
        { key: "open", label: "Open maintenance", align: "right" },
        ...(showMoney ? [{ key: "collected", label: "Collected", align: "right" as const }, { key: "billed", label: "Billed", align: "right" as const }] : []),
      ],
      rows: rows.map((r) => ({
        property: r.property,
        occupancyLabel: `${r.occupancy}%`,
        open: open.get(r.id) ?? 0,
        collected: formatMoney(revenue.get(r.id) ?? 0, currency),
        billed: formatMoney(invoices.get(r.id) ?? 0, currency),
      })),
      summary: [{ label: "Properties", value: String(rows.length) }],
    };
  },
  async registrations(actor, filters) {
    const where = { AND: [studentScope(actor), { createdAt: { gte: filters.from, lt: addDays(filters.to, 1) } }] };
    const [students, total] = await Promise.all([db.student.findMany({ where, orderBy: { createdAt: "desc" }, take: MAX_ROWS }), db.student.count({ where })]);
    return {
      columns: [{ key: "name", label: "Student" }, { key: "email", label: "Email" }, { key: "institution", label: "Institution" }, { key: "status", label: "Status" }, { key: "registered", label: "Registered" }],
      rows: students.map((s) => ({ name: s.name, email: s.email, institution: s.institution ?? "—", status: titleCase(s.status), registered: formatDate(s.createdAt) })),
      summary: [{ label: "Registered", value: String(total) }, ...cutNote(students.length, total)],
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
      select: { amount: true, refundedAmount: true, paidAt: true },
    });
    const months = new Map<string, number>();
    for (let m = startOfMonth(filters.from); m <= filters.to; m = addMonths(m, 1)) months.set(monthLabel(m), 0);
    for (const p of payments) months.set(monthLabel(p.paidAt), (months.get(monthLabel(p.paidAt)) ?? 0) + netPaid(p));
    const total = payments.reduce((s, p) => s + netPaid(p), 0);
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
      include: { student: { select: { name: true } } },
    });
    const byStudent = new Map<string, { student: string; total: number; done: number; missed: number }>();
    for (const t of tasks) {
      // By person, not by name: two students can share a name.
      const key = t.studentId ?? "";
      const row = byStudent.get(key) ?? { student: t.student?.name ?? "Unassigned", total: 0, done: 0, missed: 0 };
      row.total++;
      if (t.status === "COMPLETED" || t.status === "VERIFIED") row.done++;
      if (t.status === "MISSED") row.missed++;
      byStudent.set(key, row);
    }
    const done = tasks.filter((t) => t.status === "COMPLETED" || t.status === "VERIFIED").length;
    return {
      columns: [
        { key: "student", label: "Assigned Student" },
        { key: "total", label: "Tasks", align: "right" },
        { key: "done", label: "Completed / Verified", align: "right" },
        { key: "missed", label: "Missed", align: "right" },
        { key: "rate", label: "Completion", align: "right" },
      ],
      rows: [...byStudent.values()].map((r) => ({ ...r, rate: `${pct(r.done, r.total)}%` })),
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
    const [revenue, invoices, occupancy] = await Promise.all([revenueByProperty(actor, filters), billedByProperty(actor, filters), occupancyRows(actor, filters)]);
    const rows = new Map<string, { landlord: string; properties: number; collected: number; billed: number; beds: number; occupied: number }>();
    for (const p of properties) {
      const name = p.landlord.companyName ?? p.landlord.contactName;
      const row = rows.get(p.landlordId) ?? { landlord: name, properties: 0, collected: 0, billed: 0, beds: 0, occupied: 0 };
      const o = occupancy.find((r) => r.id === p.id);
      row.properties++;
      row.collected += revenue.get(p.id) ?? 0;
      row.billed += invoices.get(p.id) ?? 0;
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

const MAX_ROWS = 1000;
const cutNote = (shown: number, total: number) => (total > shown ? [{ label: "Rows shown", value: `First ${shown} of ${total}. Choose a shorter period to see the rest.` }] : []);

async function unpaidReport(actor: Actor, filters: ReportFilters, currency: string, overdueOnly: boolean) {
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      invoiceScope(actor),
      { status: overdueOnly ? "OVERDUE" : { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } },
      { dueDate: { gte: filters.from, lte: filters.to } },
      filters.propertyId ? { propertyId: filters.propertyId } : {},
    ],
  };
  const [invoices, all] = await Promise.all([
    db.invoice.findMany({ where, include: { property: { select: { name: true } }, student: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: MAX_ROWS }),
    db.invoice.aggregate({ where, _count: true, _sum: { amount: true, amountPaid: true } }),
  ]);
  // Totals cover every invoice, also when the list is cut at MAX_ROWS.
  const total = (all._sum.amount ?? 0) - (all._sum.amountPaid ?? 0);
  return {
    columns: [
      { key: "number", label: "Invoice" },
      { key: "student", label: "Student" },
      { key: "property", label: "Property" },
      { key: "due", label: "Due" },
      { key: "status", label: "Status" },
      { key: "balance", label: "Outstanding", align: "right" as const },
    ],
    rows: invoices.map((i) => ({
      number: i.number,
      student: i.student.name,
      property: i.property.name,
      due: formatDate(i.dueDate),
      status: titleCase(i.status),
      balance: formatMoney(outstanding(i), i.currency),
    })),
    summary: [{ label: "Invoices", value: String(all._count) }, { label: "Outstanding", value: formatMoney(total, currency) }, ...cutNote(invoices.length, all._count)],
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
  const nextWeek = addDays(today, 7);
  const property: Prisma.PropertyWhereInput = {
    ...propertyScope(actor),
    archivedAt: null,
    ...(filters.propertyId ? { id: filters.propertyId } : {}),
    ...(filters.landlordId ? { landlordId: filters.landlordId } : {}),
  };
  const statusFilter = filters.status ? { status: filters.status as never } : {};
  const live = { status: { in: ["RESERVED", "ACTIVE"] as ("RESERVED" | "ACTIVE")[] } };
  const held = { ...live, startDate: { lte: today }, endDate: { gt: today } };
  const paidWindow = { paidAt: { gte: filters.from, lt: addDays(filters.to, 1) } };

  const [
    properties,
    rooms,
    occupiedRooms,
    availableRooms,
    beds,
    occupied,
    students,
    activeStudents,
    pendingApps,
    newApps,
    windowPayments,
    unpaid,
    statusGroups,
    pendingAgreements,
    maintenanceOpen,
    urgent,
    cleaningAll,
    cleaningDone,
    recentPayments,
    activity,
    approvals,
    upcomingCheckIns,
    upcomingCheckOuts,
    dueTodayInvoices,
    overdueInvoicesList,
    awaitingContracts,
    todaysCleaning,
    openMaintenanceList,
  ] = await Promise.all([
    db.property.count({ where: property }),
    db.room.count({ where: { archivedAt: null, property } }),
    db.room.count({ where: { archivedAt: null, property, beds: { some: { allocations: { some: held } } } } }),
    db.room.count({ where: { archivedAt: null, property, status: "AVAILABLE", beds: { some: { status: "IN_SERVICE", allocations: { none: held } } } } }),
    db.bed.count({ where: { status: "IN_SERVICE", room: { archivedAt: null, property } } }),
    db.bed.count({ where: { status: "IN_SERVICE", room: { archivedAt: null, property }, allocations: { some: held } } }),
    db.student.count({ where: studentScope(actor) }),
    db.student.count({ where: { AND: [studentScope(actor), { status: "ACTIVE" }] } }),
    db.studentApplication.count({ where: { AND: [applicationScope(actor), { status: { in: ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"] } }, filters.propertyId ? { propertyId: filters.propertyId } : {}] } }),
    db.studentApplication.count({ where: { AND: [applicationScope(actor), { submittedAt: { gte: filters.from, lt: addDays(filters.to, 1) } }] } }),
    db.payment.aggregate({ where: { status: "COMPLETED", ...paidWindow, invoice: { property } }, _sum: { amount: true, refundedAmount: true } }),
    db.invoice.groupBy({ by: ["status"], where: { status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] }, property, ...statusFilter }, _sum: { amount: true, amountPaid: true }, _count: true }),
    db.invoice.groupBy({ by: ["status"], where: { property, dueDate: { gte: filters.from, lte: filters.to } }, _count: true }),
    db.contract.count({ where: { status: { in: ["DRAFT", "SENT", "VIEWED", "PARTIALLY_SIGNED"] }, OR: [{ property }, { agreement: { property } }] } }),
    db.maintenanceRequest.count({ where: { property, status: { notIn: ["RESOLVED", "CLOSED"] } } }),
    db.maintenanceRequest.count({ where: { property, status: { notIn: ["RESOLVED", "CLOSED"] }, priority: { in: ["HIGH", "URGENT"] } } }),
    db.cleaningTask.count({ where: { property, scheduledFor: { gte: filters.from, lt: addDays(filters.to, 1) } } }),
    db.cleaningTask.count({ where: { property, status: { in: ["COMPLETED", "VERIFIED"] }, scheduledFor: { gte: filters.from, lt: addDays(filters.to, 1) } } }),
    db.payment.findMany({
      where: { invoice: { property } },
      include: { student: { select: { name: true } }, invoice: { select: { number: true } } },
      orderBy: { paidAt: "desc" },
      take: 6,
    }),
    actor.role === RoleName.ADMIN ? db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8 }) : db.auditLog.findMany({ where: { actorId: actor.userId }, orderBy: { createdAt: "desc" }, take: 8 }),
    db.studentApplication.findMany({
      where: { AND: [applicationScope(actor), { status: { in: ["SUBMITTED", "UNDER_REVIEW"] } }] },
      include: { student: { select: { name: true } }, property: { select: { name: true } } },
      orderBy: { submittedAt: "asc" },
      take: 5,
    }),
    // Today's Activities (PDF Section 4)
    db.roomAllocation.findMany({
      where: { status: { in: ["RESERVED", "ACTIVE"] }, checkIn: null, startDate: { lte: nextWeek }, bed: { room: { property } } },
      include: { student: { select: { name: true } }, bed: { include: { room: { include: { property: { select: { name: true } } } } } } },
      orderBy: { startDate: "asc" },
      take: 5,
    }),
    db.roomAllocation.findMany({
      where: { status: "ACTIVE", checkOut: null, endDate: { lte: nextWeek }, bed: { room: { property } } },
      include: { student: { select: { name: true } }, bed: { include: { room: { include: { property: { select: { name: true } } } } } } },
      orderBy: { endDate: "asc" },
      take: 5,
    }),
    db.invoice.findMany({
      where: { property, status: { in: ["PENDING", "PARTIALLY_PAID"] }, dueDate: { gte: today, lte: nextWeek } },
      include: { student: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: 5,
    }),
    db.invoice.findMany({
      where: { property, status: "OVERDUE" },
      include: { student: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: 5,
    }),
    db.contract.findMany({
      where: { status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] }, OR: [{ property }, { agreement: { property } }] },
      include: { student: { select: { name: true } }, landlord: { select: { contactName: true } } },
      orderBy: { sentAt: "asc" },
      take: 5,
    }),
    db.cleaningTask.findMany({
      where: { property, status: { in: ["SCHEDULED", "ASSIGNED", "COMPLETED"] }, scheduledFor: { lte: addDays(today, 2) } },
      include: { property: { select: { name: true } }, student: { select: { name: true } } },
      orderBy: { scheduledFor: "asc" },
      take: 5,
    }),
    db.maintenanceRequest.findMany({
      where: { property, status: { notIn: ["RESOLVED", "CLOSED"] } },
      include: { property: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);

  const balance = (rows: typeof unpaid) => rows.reduce((sum, r) => sum + (r._sum.amount ?? 0) - (r._sum.amountPaid ?? 0), 0);
  const pendingRent = balance(unpaid.filter((i) => i.status !== "OVERDUE"));
  const overdueRent = balance(unpaid.filter((i) => i.status === "OVERDUE"));

  const trendStart = addMonths(startOfMonth(today), -11);
  const weekStart = addDays(today, -6);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(trendStart, i));
  // Added up by the database: a year of payments is far too much to load here.
  const [newStudents, revenueTrend, occupancyTrend] = await Promise.all([
    db.student.findMany({ where: { AND: [studentScope(actor), { createdAt: { gte: weekStart } }] }, select: { createdAt: true } }),
    Promise.all(months.map(async (m) => {
      const { _sum } = await db.payment.aggregate({ where: { status: "COMPLETED", paidAt: { gte: m, lt: addMonths(m, 1) }, invoice: { property } }, _sum: { amount: true, refundedAmount: true } });
      return { month: monthLabel(m), revenue: ((_sum.amount ?? 0) - (_sum.refundedAmount ?? 0)) / 100 };
    })),
    Promise.all(months.map(async (m) => {
      const point = m.getTime() === startOfMonth(today).getTime() ? today : addDays(addMonths(m, 1), -1);
      const count = await db.roomAllocation.count({ where: { status: { in: ["RESERVED", "ACTIVE", "ENDED"] }, startDate: { lte: point }, endDate: { gt: point }, bed: { room: { property } } } });
      return { month: monthLabel(m), occupancy: pct(count, beds) };
    })),
  ]);

  const weeklyStudents = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(weekStart, i);
    return {
      label: new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(day),
      value: newStudents.filter((s) => todayIn(settings.timeZone, s.createdAt).getTime() === day.getTime()).length,
    };
  });

  return {
    currency: settings.currency,
    weeklyStudents,
    kpis: {
      properties,
      rooms,
      availableRooms,
      occupiedRooms,
      beds,
      occupied,
      available: beds - occupied,
      occupancy: pct(occupied, beds),
      students,
      activeStudents,
      pendingApps,
      newApps,
      pendingAgreements,
      revenue: (windowPayments._sum.amount ?? 0) - (windowPayments._sum.refundedAmount ?? 0),
      pendingRent,
      overdueRent,
      outstanding: pendingRent + overdueRent,
      overdueCount: unpaid.find((i) => i.status === "OVERDUE")?._count ?? 0,
      maintenanceOpen,
      urgent,
      cleaningAll,
      cleaningDone,
      cleaningRate: pct(cleaningDone, cleaningAll),
    },
    todayActivities: {
      approvals,
      upcomingCheckIns,
      upcomingCheckOuts,
      dueTodayInvoices,
      overdueInvoicesList,
      awaitingContracts,
      todaysCleaning,
      openMaintenanceList,
    },
    revenueTrend,
    occupancyTrend,
    paymentStatus: statusGroups.map((g) => ({ status: g.status, label: titleCase(g.status), count: g._count })),
    recentPayments,
    activity,
  };
}

export async function landlordPortalData(landlordId: string) {
  const settings = await getSettings();
  const today = todayIn(settings.timeZone);
  const properties = await db.property.findMany({
    where: { landlordId, archivedAt: null },
    include: {
      images: { orderBy: { position: "asc" }, take: 3 },
      rooms: {
        where: { archivedAt: null },
        orderBy: { roomNumber: "asc" },
        include: {
          beds: {
            include: {
              allocations: {
                where: { status: { in: ["RESERVED", "ACTIVE"] }, startDate: { lte: today }, endDate: { gt: today } },
                include: { student: { select: { id: true, name: true, institution: true, status: true } } },
              },
            },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const [invoices, payments, maintenance, contracts, documents] = await Promise.all([
    db.invoice.findMany({ where: { property: { landlordId } }, include: { property: { select: { name: true } } }, orderBy: { dueDate: "desc" }, take: 50 }),
    db.payment.findMany({ where: { status: "COMPLETED", invoice: { property: { landlordId } } }, include: { invoice: { select: { number: true, property: { select: { name: true } } } } }, orderBy: { paidAt: "desc" }, take: 50 }),
    db.maintenanceRequest.findMany({
      where: { property: { landlordId } },
      include: { property: { select: { name: true } }, room: { select: { roomNumber: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    landlordContracts(landlordId),
    db.document.findMany({
      where: { deletedAt: null, category: { in: ["PROPERTY", "LANDLORD_AGREEMENT"] }, OR: [{ landlordId }, { property: { landlordId } }] },
      orderBy: { updatedAt: "desc" },
    }),
  ]);

  const totalBeds = properties.reduce((s, p) => s + p.rooms.reduce((rs, r) => rs + r.beds.filter((b) => b.status === "IN_SERVICE").length, 0), 0);
  const occupiedBeds = properties.reduce(
    (s, p) => s + p.rooms.reduce((rs, r) => rs + r.beds.filter((b) => b.status === "IN_SERVICE" && b.allocations.length > 0).length, 0),
    0,
  );
  // Totals come from the database, not from the 50 most recent rows shown in the lists.
  const [paid, open] = await Promise.all([
    db.payment.aggregate({ where: { status: "COMPLETED", invoice: { property: { landlordId } } }, _sum: { amount: true, refundedAmount: true } }),
    db.invoice.aggregate({ where: { property: { landlordId }, status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }, _sum: { amount: true, amountPaid: true } }),
  ]);
  const collected = (paid._sum.amount ?? 0) - (paid._sum.refundedAmount ?? 0);
  const totalOutstanding = (open._sum.amount ?? 0) - (open._sum.amountPaid ?? 0);

  return {
    currency: settings.currency,
    properties,
    totalBeds,
    occupiedBeds,
    occupancy: pct(occupiedBeds, totalBeds),
    collected,
    outstanding: totalOutstanding,
    invoices,
    payments,
    maintenance,
    contracts,
    documents,
  };
}

export async function globalSearch(actor: Actor, q: string) {
  const term = { contains: q, mode: "insensitive" as const };
  const [students, properties, invoices] = await Promise.all([
    can(actor, "students.read")
      ? db.student.findMany({ where: { AND: [studentScope(actor), { OR: [{ name: term }, { email: term }] }] }, take: 8 })
      : [],
    db.property.findMany({ where: { ...propertyScope(actor), OR: [{ name: term }, { city: term }] }, select: { id: true, name: true, city: true }, take: 8 }),
    can(actor, "rent.read") ? db.invoice.findMany({ where: { AND: [invoiceScope(actor), { number: term }] }, select: { id: true, number: true, status: true }, take: 8 }) : [],
  ]);
  return { students, properties, invoices };
}
