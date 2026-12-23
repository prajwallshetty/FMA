import "server-only";
import { db } from "@/lib/database/client";
import { addDays, formatDate, formatMoney, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { outstanding } from "@/modules/rent/status";

export type Facts = {
  subject: string;
  studentId?: string;
  landlordId?: string;
  propertyId: string | null;
  link: string;
  /** What conditions compare against. */
  values: Record<string, string | number>;
  vars: Record<string, string>;
  /** Set when there is nothing left to do, whatever the rule says. */
  settled?: string;
};

const room = { select: { roomNumber: true, property: { select: { id: true, name: true, landlordId: true, landlord: { select: { companyName: true, contactName: true } } } } } } as const;
type Place = { id: string; name: string; landlordId: string; landlord: { companyName: string | null; contactName: string } };
const placeVars = (property: Place | null | undefined, roomNumber?: string | null) => ({
  property: property?.name ?? "",
  room: roomNumber ?? "",
  landlord: property ? (property.landlord.companyName ?? property.landlord.contactName) : "",
});
const property = room.select.property;

async function liveRoom(studentId: string, propertyId: string) {
  const stay = await db.roomAllocation.findFirst({ where: { studentId, bed: { room: { propertyId } }, status: { in: ["RESERVED", "ACTIVE", "ENDED"] } }, orderBy: { startDate: "desc" }, select: { bed: { select: { room: { select: { roomNumber: true } } } } } });
  return stay?.bed.room.roomNumber;
}

async function application(id: string): Promise<Facts | null> {
  const a = await db.studentApplication.findUnique({ where: { id }, include: { student: { select: { name: true } }, property } });
  return a && { subject: a.student.name, studentId: a.studentId, propertyId: a.propertyId, link: `/bo/applications/${id}`, values: {}, vars: { student: a.student.name, ...placeVars(a.property) } };
}

async function stay(id: string, today: Date, currency: string): Promise<Facts | null> {
  const s = await db.roomAllocation.findUnique({ where: { id }, include: { student: { select: { name: true } }, bed: { select: { room } } } });
  if (!s) return null;
  const owed = await db.invoice.aggregate({ where: { studentId: s.studentId, status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }, _sum: { amount: true, amountPaid: true } });
  const unpaid = (owed._sum.amount ?? 0) - (owed._sum.amountPaid ?? 0);
  const left = Math.max(Math.round((s.endDate.getTime() - today.getTime()) / 86_400_000), 0);
  const place = s.bed.room.property;
  return {
    subject: s.student.name, studentId: s.studentId, landlordId: place.landlordId, propertyId: place.id, link: `/bo/allocations/${id}`,
    values: { days_left: left, outstanding: unpaid },
    vars: { student: s.student.name, ...placeVars(place, s.bed.room.roomNumber), start_date: formatDate(s.startDate), end_date: formatDate(s.endDate), days_left: String(left), outstanding: formatMoney(unpaid, currency) },
    settled: s.status === "CANCELLED" ? "The room allocation was cancelled." : undefined,
  };
}

/** What is true about the event's record right now, not when it happened. Null when it no longer exists. */
export async function loadFacts(type: string, id: string, now = new Date()): Promise<Facts | null> {
  const { timeZone, currency } = await getSettings();
  const today = todayIn(timeZone, now);

  switch (type) {
    case "rent.overdue": {
      const i = await db.invoice.findUnique({ where: { id }, include: { student: { select: { name: true } }, property } });
      if (!i) return null;
      const open = outstanding(i);
      const days = Math.max(Math.round((today.getTime() - i.dueDate.getTime()) / 86_400_000), 0);
      return {
        subject: `${i.number}, ${i.student.name}`, studentId: i.studentId, landlordId: i.property.landlordId, propertyId: i.propertyId, link: `/bo/rent?q=${i.number}`,
        values: { outstanding: open, days_overdue: days },
        vars: { student: i.student.name, ...placeVars(i.property, await liveRoom(i.studentId, i.propertyId)), invoice: i.number, due_date: formatDate(i.dueDate), outstanding: formatMoney(open, i.currency), days_overdue: String(days) },
        settled: open <= 0 || !["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"].includes(i.status) ? "The invoice has been settled." : undefined,
      };
    }
    case "payment.received": {
      const p = await db.payment.findUnique({ where: { id }, include: { student: { select: { name: true } }, invoice: { include: { property } } } });
      if (!p) return null;
      const open = outstanding(p.invoice);
      return {
        subject: `${p.invoice.number}, ${p.student.name}`, studentId: p.studentId, landlordId: p.invoice.property.landlordId, propertyId: p.invoice.propertyId, link: `/bo/payments`,
        values: { amount: p.amount, outstanding: open },
        vars: { student: p.student.name, ...placeVars(p.invoice.property, await liveRoom(p.studentId, p.invoice.propertyId)), invoice: p.invoice.number, amount: formatMoney(p.amount, p.currency), outstanding: formatMoney(open, p.currency) },
      };
    }
    case "application.submitted":
    case "application.approved":
      return application(id);
    case "allocation.created":
    case "checkin.completed":
    case "checkout.completed":
    case "stay.ending":
      return stay(id, today, currency);
    case "contract.signed": {
      const c = await db.contract.findUnique({ where: { id }, include: { student: { select: { name: true } }, landlord: { select: { contactName: true, companyName: true } }, property, agreement: { select: { property } } } });
      if (!c) return null;
      const place = c.property ?? c.agreement?.property;
      return {
        subject: c.title, studentId: c.studentId ?? undefined, landlordId: c.landlordId ?? place?.landlordId, propertyId: place?.id ?? null, link: `/bo/contracts/${id}`, values: {},
        vars: { student: c.student?.name ?? "", ...placeVars(place, c.studentId && place ? await liveRoom(c.studentId, place.id) : null), ...(c.landlord ? { landlord: c.landlord.companyName ?? c.landlord.contactName } : {}), agreement: c.title },
      };
    }
    case "cleaning.missed": {
      const t = await db.cleaningTask.findUnique({ where: { id }, include: { student: { select: { name: true } }, room: { select: { roomNumber: true } }, property } });
      if (!t) return null;
      const missed = t.studentId ? await db.cleaningTask.count({ where: { studentId: t.studentId, status: "MISSED", scheduledFor: { gte: addDays(now, -60) } } }) : 0;
      return {
        subject: `${t.title}, ${t.student?.name ?? "nobody assigned"}`, studentId: t.studentId ?? undefined, propertyId: t.propertyId, link: `/bo/cleaning/${id}`, values: { missed },
        vars: { student: t.student?.name ?? "", ...placeVars(t.property, t.room?.roomNumber), task: t.title, date: formatDate(todayIn(timeZone, t.scheduledFor)), missed: String(missed) },
        settled: t.status !== "MISSED" ? "The cleaning was done after all." : undefined,
      };
    }
    case "maintenance.created":
    case "maintenance.resolved": {
      const m = await db.maintenanceRequest.findUnique({ where: { id }, include: { student: { select: { name: true } }, room: { select: { roomNumber: true } }, property } });
      return m && {
        subject: m.title, studentId: m.studentId ?? undefined, landlordId: m.property.landlordId, propertyId: m.propertyId, link: `/bo/maintenance/${id}`,
        values: { priority: m.priority, category: m.category, status: m.status },
        vars: { student: m.student?.name ?? "", ...placeVars(m.property, m.room?.roomNumber), problem: m.title },
      };
    }
    case "inspection.action_needed": {
      const r = await db.roomInspection.findUnique({ where: { id }, include: { room: { select: { roomNumber: true } }, property } });
      return r && {
        subject: `${r.property.name}${r.room ? `, room ${r.room.roomNumber}` : ""}`, landlordId: r.property.landlordId, propertyId: r.propertyId, link: `/bo/inspections/${id}`, values: { type: r.type },
        vars: { ...placeVars(r.property, r.room?.roomNumber), findings: r.findings ?? "" },
      };
    }
    case "message.failed": {
      const m = await db.messageLog.findUnique({ where: { id }, include: { student: { select: { name: true } } } });
      if (!m?.studentId) return null;
      const home = await db.roomAllocation.findFirst({ where: { studentId: m.studentId, status: { in: ["RESERVED", "ACTIVE"] } }, select: { bed: { select: { room: { select: { propertyId: true } } } } } });
      return {
        subject: m.student?.name ?? "", studentId: m.studentId, propertyId: home?.bed.room.propertyId ?? null, link: `/bo/students/${m.studentId}/communication`, values: {},
        vars: { student: m.student?.name ?? "", reason: m.error ?? "No reason was given." },
        settled: m.status !== "FAILED" ? "The message was sent after all." : undefined,
      };
    }
    default:
      return null;
  }
}

/** The newest record a trigger could be about, for trying out a rule. */
export async function latestExample(type: string): Promise<string | null> {
  const newest = { orderBy: { createdAt: "desc" }, select: { id: true } } as const;
  const found =
    type === "rent.overdue" ? await db.invoice.findFirst({ ...newest, where: { status: "OVERDUE" } })
    : type === "payment.received" ? await db.payment.findFirst(newest)
    : type === "application.submitted" ? await db.studentApplication.findFirst(newest)
    : type === "application.approved" ? await db.studentApplication.findFirst({ ...newest, where: { decidedAt: { not: null }, status: { notIn: ["REJECTED", "CANCELLED"] } } })
    : type === "allocation.created" ? await db.roomAllocation.findFirst({ ...newest, where: { status: { not: "CANCELLED" } } })
    : type === "checkin.completed" ? await db.roomAllocation.findFirst({ ...newest, where: { checkIn: { isNot: null } } })
    : type === "checkout.completed" ? await db.roomAllocation.findFirst({ ...newest, where: { checkOut: { isNot: null } } })
    : type === "stay.ending" ? await db.roomAllocation.findFirst({ where: { status: "ACTIVE" }, orderBy: { endDate: "asc" }, select: { id: true } })
    : type === "contract.signed" ? await db.contract.findFirst({ ...newest, where: { status: "SIGNED" } })
    : type === "cleaning.missed" ? await db.cleaningTask.findFirst({ ...newest, where: { status: "MISSED" } })
    : type === "maintenance.created" ? await db.maintenanceRequest.findFirst(newest)
    : type === "maintenance.resolved" ? await db.maintenanceRequest.findFirst({ ...newest, where: { resolvedAt: { not: null } } })
    : type === "inspection.action_needed" ? await db.roomInspection.findFirst({ ...newest, where: { result: "ACTION_NEEDED" } })
    : type === "message.failed" ? await db.messageLog.findFirst({ ...newest, where: { status: "FAILED", studentId: { not: null } } })
    : null;
  return found?.id ?? null;
}
