import "server-only";
import { landlordContracts } from "@/modules/contracts/service";
import { db } from "@/lib/database/client";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { addDays, addMonths, formatDate, formatMoney, monthLabel, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { can, assertCan, type Actor } from "@/lib/permissions/actor";
import type { Permission } from "@/lib/permissions/matrix";
import { applicationScope, cleaningScope, contractScope, invoiceScope, landlordScope, maintenanceScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { netPaid, outstanding } from "@/modules/rent/status";
import { RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type ReportFilters = { from: Date; to: Date; propertyId?: string };
export type Column = { key: string; label: string; align?: "right" };
export type ReportResult = {
  key: string;
  title: string;
  /** How the figures are worked out, where that is not obvious. */
  note?: string;
  columns: Column[];
  rows: Record<string, string | number>[];
  summary: { label: string; value: string }[];
  chart?: { label: string; value: number; format?: "money" | "percent" | "number" }[];
};

export const REPORTS: { key: string; title: string; permission: Permission }[] = [
  { key: "occupancy", title: "Occupancy", permission: "reports.read" },
  { key: "property-performance", title: "Property performance", permission: "reports.read" },
  { key: "upcoming-vacancies", title: "Upcoming vacancies", permission: "reports.read" },
  { key: "retention", title: "Student retention", permission: "reports.read" },
  { key: "registrations", title: "Student registrations", permission: "students.read" },
  { key: "applications", title: "Applications", permission: "applications.review" },
  { key: "revenue", title: "Rental revenue", permission: "reports.financial" },
  { key: "property-financials", title: "Property financials", permission: "reports.financial" },
  { key: "outstanding", title: "Outstanding payments", permission: "reports.financial" },
  { key: "overdue", title: "Overdue payments", permission: "rent.read" },
  { key: "cleaning", title: "Cleaning performance", permission: "cleaning.manage" },
  { key: "cleaning-properties", title: "Cleaning compliance by property", permission: "cleaning.manage" },
  { key: "maintenance", title: "Maintenance performance", permission: "maintenance.read" },
  { key: "maintenance-frequency", title: "Maintenance frequency", permission: "maintenance.read" },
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
  async "upcoming-vacancies"(actor, filters) {
    const today = todayIn((await getSettings()).timeZone);
    // The usual period of a report ends today, which would leave nothing to look forward to.
    const until = new Date(Math.max(filters.to.getTime(), addDays(today, 90).getTime()));
    const beds = await db.bed.findMany({
      where: { status: "IN_SERVICE", room: { archivedAt: null, property: { ...scopedProperties(actor, filters), archivedAt: null } } },
      select: {
        label: true,
        room: { select: { roomNumber: true, monthlyRent: true, property: { select: { name: true } } } },
        allocations: { where: { status: { in: ["RESERVED", "ACTIVE"] }, endDate: { gt: today } }, orderBy: { startDate: "asc" }, select: { startDate: true, endDate: true } },
      },
    });
    const free = beds.flatMap((b) => {
      // Walks through stays that follow each other directly to the first gap.
      let from = today;
      let next: Date | null = null;
      for (const stay of b.allocations) {
        if (stay.startDate > from) {
          next = stay.startDate;
          break;
        }
        if (stay.endDate > from) from = stay.endDate;
      }
      return from <= until ? [{ from, next, bed: b }] : [];
    }).sort((a, b) => a.from.getTime() - b.from.getTime() || a.bed.room.property.name.localeCompare(b.bed.room.property.name));
    const now = free.filter((f) => f.from.getTime() === today.getTime()).length;
    return {
      note: `Beds that are free now or become free by ${formatDate(until)}, counting bookings already made.`,
      columns: [{ key: "property", label: "Property" }, { key: "room", label: "Room" }, { key: "from", label: "Free from" }, { key: "until", label: "Booked again from" }, { key: "rent", label: "Monthly rent", align: "right" }],
      rows: free.map((f) => ({ property: f.bed.room.property.name, room: `${f.bed.room.roomNumber}, ${f.bed.label}`, from: f.from.getTime() === today.getTime() ? "Now" : formatDate(f.from), until: f.next ? formatDate(f.next) : "—", rent: formatMoney(f.bed.room.monthlyRent) })),
      summary: [{ label: "Free now", value: String(now) }, { label: "Becoming free", value: String(free.length - now) }, { label: "Beds in service", value: String(beds.length) }],
    };
  },
  async retention(actor, filters) {
    const today = todayIn((await getSettings()).timeZone);
    const to = new Date(Math.min(filters.to.getTime(), today.getTime()));
    const ended = await db.roomAllocation.findMany({
      where: { status: { in: ["ACTIVE", "ENDED"] }, endDate: { gte: filters.from, lte: to }, bed: { room: { property: scopedProperties(actor, filters) } } },
      select: { studentId: true, startDate: true, endDate: true, bed: { select: { room: { select: { property: { select: { id: true, name: true } } } } } } },
    });
    const others = await db.roomAllocation.findMany({ where: { studentId: { in: ended.map((e) => e.studentId) }, status: { in: ["RESERVED", "ACTIVE", "ENDED"] } }, select: { studentId: true, startDate: true, endDate: true } });
    const rows = new Map<string, { property: string; ended: number; stayed: number; days: number }>();
    for (const e of ended) {
      const property = e.bed.room.property;
      const row = rows.get(property.id) ?? { property: property.name, ended: 0, stayed: 0, days: 0 };
      row.ended++;
      row.days += (e.endDate.getTime() - e.startDate.getTime()) / 86_400_000;
      if (others.some((o) => o.studentId === e.studentId && o.endDate > e.endDate && o.startDate <= addDays(e.endDate, 60))) row.stayed++;
      rows.set(property.id, row);
    }
    const all = [...rows.values()].sort((a, b) => a.property.localeCompare(b.property));
    const total = all.reduce((s, r) => ({ ended: s.ended + r.ended, stayed: s.stayed + r.stayed, days: s.days + r.days }), { ended: 0, stayed: 0, days: 0 });
    const months = (days: number, count: number) => (count ? (days / count / 30.44).toFixed(1) : "—");
    return {
      note: "Stays that ended in this period. A student counts as staying when another stay with you starts within 60 days. A stay that was simply extended has not ended.",
      columns: [{ key: "property", label: "Property" }, { key: "ended", label: "Stays ended", align: "right" }, { key: "stayed", label: "Stayed with you", align: "right" }, { key: "left", label: "Left", align: "right" }, { key: "rate", label: "Retention", align: "right" }, { key: "length", label: "Average stay in months", align: "right" }],
      rows: all.map((r) => ({ ...r, left: r.ended - r.stayed, rate: `${pct(r.stayed, r.ended)}%`, length: months(r.days, r.ended) })),
      summary: [{ label: "Stays ended", value: String(total.ended) }, { label: "Retention", value: total.ended ? `${pct(total.stayed, total.ended)}%` : "—" }, { label: "Average stay in months", value: months(total.days, total.ended) }],
      chart: all.map((r) => ({ label: r.property, value: pct(r.stayed, r.ended), format: "percent" })),
    };
  },
  async "property-financials"(actor, filters, currency) {
    const property = scopedProperties(actor, filters);
    const [properties, billed, collected, unpaid, deposits] = await Promise.all([
      db.property.findMany({ where: property, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      billedByProperty(actor, filters),
      revenueByProperty(actor, filters),
      db.invoice.groupBy({ by: ["propertyId", "status"], where: { property, status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }, _sum: { amount: true, amountPaid: true } }),
      db.deposit.groupBy({ by: ["propertyId"], where: { property, status: "HELD" }, _sum: { amountPaid: true } }),
    ]);
    const open = (id: string, overdue: boolean) => unpaid.filter((u) => u.propertyId === id && (!overdue || u.status === "OVERDUE")).reduce((s, u) => s + (u._sum.amount ?? 0) - (u._sum.amountPaid ?? 0), 0);
    const rows = properties.map((p) => ({ property: p.name, billed: billed.get(p.id) ?? 0, collected: collected.get(p.id) ?? 0, open: open(p.id, false), overdue: open(p.id, true), deposits: deposits.find((d) => d.propertyId === p.id)?._sum.amountPaid ?? 0 }));
    const sum = (key: "billed" | "collected" | "open" | "overdue" | "deposits") => formatMoney(rows.reduce((s, r) => s + r[key], 0), currency);
    return {
      note: "Billed is what fell due in this period, collected is what was paid in it, less refunds. Unpaid, overdue and deposits held are as of today.",
      columns: [{ key: "property", label: "Property" }, { key: "billed", label: "Billed", align: "right" }, { key: "collected", label: "Collected", align: "right" }, { key: "open", label: "Unpaid", align: "right" }, { key: "overdue", label: "Overdue", align: "right" }, { key: "deposits", label: "Deposits held", align: "right" }],
      rows: rows.map((r) => ({ property: r.property, billed: formatMoney(r.billed, currency), collected: formatMoney(r.collected, currency), open: formatMoney(r.open, currency), overdue: formatMoney(r.overdue, currency), deposits: formatMoney(r.deposits, currency) })),
      summary: [{ label: "Billed", value: sum("billed") }, { label: "Collected", value: sum("collected") }, { label: "Overdue", value: sum("overdue") }, { label: "Deposits held", value: sum("deposits") }],
      chart: rows.map((r) => ({ label: r.property, value: r.collected / 100, format: "money" })),
    };
  },
  async "cleaning-properties"(actor, filters) {
    const end = new Date(Math.min(addDays(filters.to, 1).getTime(), Date.now()));
    const property = scopedProperties(actor, filters);
    const [properties, tasks] = await Promise.all([
      db.property.findMany({ where: { ...property, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      db.cleaningTask.groupBy({ by: ["propertyId", "status"], where: { property, studentId: { not: null }, scheduledFor: { gte: filters.from, lt: end } }, _count: true }),
    ]);
    const count = (id: string, ...statuses: string[]) => tasks.filter((t) => t.propertyId === id && (statuses.length === 0 || statuses.includes(t.status))).reduce((s, t) => s + t._count, 0);
    const rows = properties.map((p) => ({ property: p.name, due: count(p.id), done: count(p.id, "COMPLETED", "VERIFIED"), missed: count(p.id, "MISSED") }));
    const due = rows.reduce((s, r) => s + r.due, 0);
    return {
      note: "Turns that were due in this period and had a student assigned.",
      columns: [{ key: "property", label: "Property" }, { key: "due", label: "Turns due", align: "right" }, { key: "done", label: "Done", align: "right" }, { key: "missed", label: "Missed", align: "right" }, { key: "rate", label: "Compliance", align: "right" }],
      rows: rows.map((r) => ({ ...r, rate: r.due ? `${pct(r.done, r.due)}%` : "—" })),
      summary: [{ label: "Turns due", value: String(due) }, { label: "Compliance", value: due ? `${pct(rows.reduce((s, r) => s + r.done, 0), due)}%` : "—" }],
      chart: rows.filter((r) => r.due > 0).map((r) => ({ label: r.property, value: pct(r.done, r.due), format: "percent" })),
    };
  },
  async "maintenance-frequency"(actor, filters) {
    const property = scopedProperties(actor, filters);
    const [properties, requests, beds] = await Promise.all([
      db.property.findMany({ where: property, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      db.maintenanceRequest.findMany({ where: { property, createdAt: { gte: filters.from, lt: addDays(filters.to, 1) } }, select: { propertyId: true, roomId: true, category: true } }),
      occupancyRows(actor, filters),
    ]);
    const tally = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
    const rows = properties.map((p) => {
      const mine = requests.filter((r) => r.propertyId === p.id);
      const top = [...tally(mine.map((r) => r.category))].sort((a, b) => b[1] - a[1])[0];
      const repeats = [...tally(mine.filter((r) => r.roomId).map((r) => `${r.roomId}:${r.category}`)).values()].filter((n) => n > 1).length;
      const size = beds.find((b) => b.id === p.id)?.beds ?? 0;
      return { property: p.name, requests: mine.length, per: size ? ((mine.length / size) * 10).toFixed(1) : "—", top: top ? `${titleCase(top[0])} (${top[1]})` : "—", repeats };
    });
    return {
      note: "Repeat problems are rooms that reported the same kind of problem more than once in this period.",
      columns: [{ key: "property", label: "Property" }, { key: "requests", label: "Requests", align: "right" }, { key: "per", label: "Per 10 beds", align: "right" }, { key: "top", label: "Most common" }, { key: "repeats", label: "Repeat problems", align: "right" }],
      rows,
      summary: [{ label: "Requests", value: String(requests.length) }, { label: "Repeat problems", value: String(rows.reduce((s, r) => s + r.repeats, 0)) }],
      chart: rows.map((r) => ({ label: r.property, value: r.requests })),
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
      today,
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

export type SearchGroup = { title: string; items: { id: string; href: string; label: string; detail: string }[] };

/** Every group is limited to what this person may open anyway. Links use /bo and are resolved by the page. */
export async function globalSearch(actor: Actor, q: string): Promise<SearchGroup[]> {
  const term = { contains: q, mode: "insensitive" as const };
  const take = 8;
  const property = propertyScope(actor);
  const digits = q.replace(/\D/g, "").replace(/^0+/, "");
  const see = (permission: Permission) => can(actor, permission);
  const [students, landlords, properties, rooms, agreements, invoices, payments, repairs] = await Promise.all([
    see("students.read") ? db.student.findMany({ where: { AND: [studentScope(actor), { OR: [{ name: term }, { email: term }, ...(digits.length >= 5 ? [{ phone: { contains: digits } }] : [])] }] }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" }, take }) : [],
    see("landlords.read") ? db.landlord.findMany({ where: { AND: [landlordScope(actor), { OR: [{ contactName: term }, { companyName: term }, { email: term }] }] }, select: { id: true, contactName: true, companyName: true, email: true }, take }) : [],
    see("properties.read") ? db.property.findMany({ where: { ...property, OR: [{ name: term }, { city: term }, { addressLine1: term }, { postcode: term }] }, select: { id: true, name: true, city: true }, orderBy: { name: "asc" }, take }) : [],
    see("properties.read") ? db.room.findMany({ where: { archivedAt: null, property, roomNumber: term }, select: { id: true, roomNumber: true, propertyId: true, property: { select: { name: true } } }, orderBy: { roomNumber: "asc" }, take }) : [],
    see("agreements.read") ? db.contract.findMany({ where: { AND: [contractScope(actor), { OR: [{ title: term }, { reference: term }, { student: { name: term } }] }] }, select: { id: true, title: true, reference: true, status: true }, orderBy: { createdAt: "desc" }, take }) : [],
    see("rent.read") ? db.invoice.findMany({ where: { AND: [invoiceScope(actor), { OR: [{ number: term }, { description: term }] }] }, select: { id: true, number: true, status: true, student: { select: { name: true } } }, orderBy: { dueDate: "desc" }, take }) : [],
    see("rent.read") ? db.payment.findMany({ where: { invoice: invoiceScope(actor), OR: [{ receiptNumber: term }, { reference: term }] }, select: { id: true, receiptNumber: true, amount: true, currency: true, student: { select: { name: true } } }, orderBy: { paidAt: "desc" }, take }) : [],
    see("maintenance.read") ? db.maintenanceRequest.findMany({ where: { AND: [maintenanceScope(actor), { OR: [{ title: term }, { description: term }] }] }, select: { id: true, title: true, status: true, property: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take }) : [],
  ]);
  return [
    { title: "Students", items: students.map((s) => ({ id: s.id, href: `/bo/students/${s.id}`, label: s.name, detail: s.email })) },
    { title: "Landlords", items: landlords.map((l) => ({ id: l.id, href: `/bo/landlords/${l.id}`, label: l.companyName ?? l.contactName, detail: l.email })) },
    { title: "Properties", items: properties.map((p) => ({ id: p.id, href: `/bo/properties/${p.id}`, label: p.name, detail: p.city })) },
    { title: "Rooms", items: rooms.map((r) => ({ id: r.id, href: `/bo/properties/${r.propertyId}/operations`, label: `Room ${r.roomNumber}`, detail: r.property.name })) },
    { title: "Agreements", items: agreements.map((a) => ({ id: a.id, href: `/bo/contracts/${a.id}`, label: a.title, detail: [a.reference, titleCase(a.status)].filter(Boolean).join(" · ") })) },
    { title: "Invoices", items: invoices.map((i) => ({ id: i.id, href: `/bo/rent?q=${encodeURIComponent(i.number)}`, label: i.number, detail: `${i.student.name} · ${titleCase(i.status)}` })) },
    { title: "Payments", items: payments.map((p) => ({ id: p.id, href: `/bo/payments?q=${encodeURIComponent(p.receiptNumber)}`, label: p.receiptNumber, detail: `${p.student.name} · ${formatMoney(p.amount, p.currency)}` })) },
    { title: "Maintenance", items: repairs.map((m) => ({ id: m.id, href: `/bo/maintenance/${m.id}`, label: m.title, detail: `${m.property.name} · ${titleCase(m.status)}` })) },
  ].filter((g) => g.items.length > 0);
}
