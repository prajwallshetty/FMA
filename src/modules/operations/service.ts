import "server-only";
import { db } from "@/lib/database/client";
import { addDays, todayIn } from "@/lib/format";
import { contains, type ListParams } from "@/lib/list";
import { assertCan, can, type Actor } from "@/lib/permissions/actor";
import { propertyScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { assertPropertyAccess } from "@/modules/properties/service";
import type { Prisma } from "@/generated/prisma/client";

// Everything happening in a property, read from the live records. Each part is
// left out (null) when the person may not see that kind of record elsewhere.
const CLEANING_DAYS = 30;
const MOVE_DAYS = 14;
const OPEN = { notIn: ["RESOLVED", "CLOSED"] as ("RESOLVED" | "CLOSED")[] };
const UNPAID = ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] as const;

type Figures = {
  beds: number; occupied: number; occupancy: number;
  overdue: number | null; unpaid: number | null;
  cleaning: { due: number; done: number; rate: number | null } | null;
  repairs: { open: number; urgent: number } | null;
  arrivals: number | null; departures: number | null; inspections: number | null;
};

async function figures(actor: Actor, ids: string[], today: Date): Promise<Map<string, Figures>> {
  const propertyId = { in: ids };
  const soon = addDays(today, MOVE_DAYS);
  const now = new Date();
  const since = addDays(now, -CLEANING_DAYS);
  const bed: Prisma.BedWhereInput = { status: "IN_SERVICE", room: { archivedAt: null, propertyId } };
  const see = { rent: can(actor, "rent.read"), cleaning: can(actor, "cleaning.read"), repairs: can(actor, "maintenance.read"), moves: can(actor, "checkin.read") };
  const stay = { bed: { select: { room: { select: { propertyId: true } } } } };
  const [beds, unpaid, cleaning, repairs, arrivals, departures, inspections] = await Promise.all([
    db.bed.findMany({
      where: bed,
      select: { room: { select: { propertyId: true } }, _count: { select: { allocations: { where: { status: { in: ["RESERVED", "ACTIVE"] }, startDate: { lte: today }, endDate: { gt: today } } } } } },
    }),
    see.rent ? db.invoice.groupBy({ by: ["propertyId", "status"], where: { propertyId, status: { in: [...UNPAID] } }, _sum: { amount: true, amountPaid: true } }) : [],
    // Only work that is already due says anything about how well it is done.
    see.cleaning ? db.cleaningTask.groupBy({ by: ["propertyId", "status"], where: { propertyId, studentId: { not: null }, scheduledFor: { gte: since, lte: now } }, _count: true }) : [],
    see.repairs ? db.maintenanceRequest.groupBy({ by: ["propertyId", "priority"], where: { propertyId, status: OPEN }, _count: true }) : [],
    see.moves ? db.roomAllocation.findMany({ where: { status: { in: ["RESERVED", "ACTIVE"] }, checkIn: null, startDate: { lte: soon }, endDate: { gt: today }, bed: { room: { propertyId } } }, select: stay }) : [],
    see.moves ? db.roomAllocation.findMany({ where: { status: "ACTIVE", checkOut: null, endDate: { lte: soon }, bed: { room: { propertyId } } }, select: stay }) : [],
    see.moves ? db.roomInspection.groupBy({ by: ["propertyId"], where: { propertyId, status: "SCHEDULED", scheduledFor: { lte: soon } }, _count: true }) : [],
  ]);
  return new Map(ids.map((id) => {
    const mine = beds.filter((b) => b.room.propertyId === id);
    const occupied = mine.filter((b) => b._count.allocations > 0).length;
    const money = (overdueOnly: boolean) => unpaid.filter((u) => u.propertyId === id && (!overdueOnly || u.status === "OVERDUE")).reduce((s, u) => s + (u._sum.amount ?? 0) - (u._sum.amountPaid ?? 0), 0);
    const tasks = cleaning.filter((c) => c.propertyId === id);
    const due = tasks.reduce((s, t) => s + t._count, 0);
    const done = tasks.filter((t) => t.status === "COMPLETED" || t.status === "VERIFIED").reduce((s, t) => s + t._count, 0);
    const open = repairs.filter((r) => r.propertyId === id);
    const stays = (rows: { bed: { room: { propertyId: string } } }[]) => (see.moves ? rows.filter((r) => r.bed.room.propertyId === id).length : null);
    return [id, {
      beds: mine.length, occupied, occupancy: mine.length ? Math.round((occupied / mine.length) * 100) : 0,
      overdue: see.rent ? money(true) : null, unpaid: see.rent ? money(false) : null,
      cleaning: see.cleaning ? { due, done, rate: due ? Math.round((done / due) * 100) : null } : null,
      repairs: see.repairs ? { open: open.reduce((s, r) => s + r._count, 0), urgent: open.filter((r) => r.priority === "URGENT" || r.priority === "HIGH").reduce((s, r) => s + r._count, 0) } : null,
      arrivals: stays(arrivals), departures: stays(departures),
      inspections: see.moves ? (inspections.find((i) => i.propertyId === id)?._count ?? 0) : null,
    }];
  }));
}

export async function portfolioOperations(actor: Actor, params: ListParams) {
  assertCan(actor, "properties.read");
  const { currency, timeZone } = await getSettings();
  const where: Prisma.PropertyWhereInput = { ...propertyScope(actor), archivedAt: null, ...(params.q ? { OR: [{ name: contains(params.q) }, { city: contains(params.q) }] } : {}) };
  const [properties, total] = await Promise.all([
    db.property.findMany({ where, select: { id: true, name: true, city: true }, orderBy: { name: "asc" }, skip: params.skip, take: params.pageSize }),
    db.property.count({ where }),
  ]);
  const all = await figures(actor, properties.map((p) => p.id), todayIn(timeZone));
  return { rows: properties.map((p) => ({ ...p, ...all.get(p.id)! })), total, currency };
}

export async function propertyOperations(actor: Actor, id: string) {
  assertCan(actor, "properties.read");
  await assertPropertyAccess(actor, id);
  const { currency, timeZone } = await getSettings();
  const today = todayIn(timeZone);
  const soon = addDays(today, MOVE_DAYS);
  const now = new Date();
  const students = can(actor, "students.read");
  const place = { student: { select: { id: true, name: true } }, bed: { select: { label: true, room: { select: { roomNumber: true } } } } };
  const inHouse = { bed: { room: { propertyId: id } } };
  const [property, all, rooms, debts, arrivals, departures, cleaning, repairs, inspections] = await Promise.all([
    db.property.findUniqueOrThrow({
      where: { id },
      select: { id: true, name: true, addressLine1: true, postcode: true, city: true, archivedAt: true, landlord: { select: { id: true, companyName: true, contactName: true, email: true, phone: true } }, staff: { select: { user: { select: { name: true } } } } },
    }),
    figures(actor, [id], today),
    db.room.findMany({
      where: { propertyId: id, archivedAt: null },
      orderBy: { roomNumber: "asc" },
      select: {
        id: true, roomNumber: true, status: true,
        beds: { orderBy: { label: "asc" }, select: { id: true, label: true, status: true, allocations: { where: { status: { in: ["RESERVED", "ACTIVE"] }, endDate: { gt: today } }, orderBy: { startDate: "asc" }, take: 1, select: { id: true, status: true, startDate: true, endDate: true, student: { select: { id: true, name: true } } } } } },
      },
    }),
    can(actor, "rent.read") ? db.invoice.groupBy({ by: ["studentId"], where: { propertyId: id, status: "OVERDUE" }, _sum: { amount: true, amountPaid: true } }) : null,
    can(actor, "checkin.read") ? db.roomAllocation.findMany({ where: { status: { in: ["RESERVED", "ACTIVE"] }, checkIn: null, startDate: { lte: soon }, endDate: { gt: today }, ...inHouse }, select: { id: true, startDate: true, ...place }, orderBy: { startDate: "asc" }, take: 10 }) : null,
    can(actor, "checkin.read") ? db.roomAllocation.findMany({ where: { status: "ACTIVE", checkOut: null, endDate: { lte: soon }, ...inHouse }, select: { id: true, endDate: true, ...place }, orderBy: { endDate: "asc" }, take: 10 }) : null,
    can(actor, "cleaning.read") ? db.cleaningTask.findMany({ where: { propertyId: id, OR: [{ status: { in: ["SCHEDULED", "ASSIGNED"] }, scheduledFor: { lte: addDays(now, 7) } }, { status: "COMPLETED" }, { status: "MISSED", scheduledFor: { gte: addDays(now, -7) } }] }, select: { id: true, title: true, status: true, scheduledFor: true, student: { select: { name: true } }, room: { select: { roomNumber: true } } }, orderBy: { scheduledFor: "asc" }, take: 8 }) : null,
    can(actor, "maintenance.read") ? db.maintenanceRequest.findMany({ where: { propertyId: id, status: OPEN }, select: { id: true, title: true, status: true, priority: true, createdAt: true, room: { select: { roomNumber: true } } }, orderBy: [{ priority: "desc" }, { createdAt: "asc" }], take: 8 }) : null,
    can(actor, "checkin.read") ? db.roomInspection.findMany({ where: { propertyId: id, OR: [{ status: "SCHEDULED" }, { result: "ACTION_NEEDED", maintenanceRequestId: null }] }, select: { id: true, type: true, status: true, result: true, scheduledFor: true, room: { select: { roomNumber: true } } }, orderBy: { scheduledFor: "asc" }, take: 8 }) : null,
  ]);
  const owed = new Map(debts?.map((d) => [d.studentId, (d._sum.amount ?? 0) - (d._sum.amountPaid ?? 0)]));
  return {
    currency, today, figures: all.get(id)!,
    property: { ...property, landlord: can(actor, "landlords.read") ? property.landlord : null },
    rooms: rooms.map((r) => ({ ...r, beds: r.beds.map(({ allocations: [stay], ...b }) => ({ ...b, stay: stay ? { ...stay, student: students ? stay.student : null, owed: debts ? (owed.get(stay.student.id) ?? 0) : null } : null })) })),
    arrivals, departures, cleaning, repairs, inspections,
  };
}
