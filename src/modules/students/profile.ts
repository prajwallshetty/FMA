import "server-only";
import { cache } from "react";
import { db } from "@/lib/database/client";
import { NotFoundError } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { netPaid } from "@/modules/rent/status";
import { paymentState } from "./overview";

const isOpen = (status: string) => ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"].includes(status);

// Every tab starts from `studentCore`, so each one applies the same access rule
// and an out-of-scope student is simply "not found".
const STAY = { status: { in: ["ACTIVE", "RESERVED"] as ("ACTIVE" | "RESERVED")[] } };

export const studentCore = cache(async (actor: Actor, id: string) => {
  assertCan(actor, "students.read");
  const student = await db.student.findFirst({
    where: { AND: [{ id }, studentScope(actor)] },
    include: {
      accessTokens: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 1 },
      allocations: {
        where: STAY,
        orderBy: { startDate: "desc" },
        take: 1,
        include: {
          bed: { include: { room: { include: { property: { select: { id: true, name: true, addressLine1: true, city: true } } } } } },
          agreement: true,
        },
      },
    },
  });
  if (!student) throw new NotFoundError();
  return student;
});
export type StudentCore = Awaited<ReturnType<typeof studentCore>>;

export async function overviewData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const [application, invoices, contract, notes] = await Promise.all([
    db.studentApplication.findFirst({ where: { studentId: id, submittedAt: { not: null } }, orderBy: { createdAt: "desc" }, include: { property: { select: { name: true } } } }),
    db.invoice.findMany({ where: { studentId: id }, orderBy: { dueDate: "desc" }, take: 24, select: { id: true, status: true, dueDate: true, amount: true, amountPaid: true, currency: true } }),
    db.contract.findFirst({ where: { studentId: id }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, expiresAt: true } }),
    db.studentNote.findMany({ where: { studentId: id }, orderBy: { createdAt: "desc" }, take: 3, include: { author: { select: { name: true } } } }),
  ]);
  const open = invoices.filter((i) => isOpen(i.status));
  const nextDue = open.length ? open.reduce((a, b) => (a.dueDate <= b.dueDate ? a : b)) : null;
  return {
    core,
    application,
    contract,
    notes,
    nextDue,
    payment: paymentState(invoices),
    outstanding: open.reduce((sum, i) => sum + (i.amount - i.amountPaid), 0),
    currency: invoices[0]?.currency ?? "EUR",
  };
}

export async function accommodationData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const history = await db.roomAllocation.findMany({
    where: { studentId: id },
    orderBy: { startDate: "desc" },
    include: {
      bed: { include: { room: { include: { property: { select: { id: true, name: true, city: true } } } } } },
      agreement: { select: { id: true, reference: true, status: true, monthlyRent: true, depositAmount: true, currency: true } },
    },
  });
  return { core, history };
}

export async function financialData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const [invoices, payments, agreement] = await Promise.all([
    db.invoice.findMany({ where: { studentId: id }, orderBy: { dueDate: "desc" }, take: 60 }),
    db.payment.findMany({ where: { studentId: id }, orderBy: { paidAt: "desc" }, take: 60, include: { invoice: { select: { number: true } } } }),
    db.rentalAgreement.findFirst({ where: { studentId: id, status: { in: ["ACTIVE", "DRAFT"] } }, orderBy: { createdAt: "desc" }, include: { deposit: true } }),
  ]);
  const today = new Date();
  const open = invoices.filter((i) => isOpen(i.status));
  const overdue = open.filter((i) => i.status === "OVERDUE" || i.dueDate < today);
  const sum = (list: typeof open) => list.reduce((total, i) => total + (i.amount - i.amountPaid), 0);
  return { core, invoices, payments, agreement, pending: sum(open), overdue: sum(overdue), overdueCount: overdue.length, paid: payments.filter((p) => p.status === "COMPLETED").reduce((t, p) => t + netPaid(p), 0) };
}

export async function documentData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const [documents, contracts] = await Promise.all([
    db.document.findMany({ where: { studentId: id, deletedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, title: true, category: true, currentVersion: true, createdAt: true } }),
    db.contract.findMany({ where: { studentId: id }, orderBy: { createdAt: "desc" }, include: { agreement: { select: { reference: true } } } }),
  ]);
  return { core, documents, contracts };
}

export async function cleaningData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const tasks = await db.cleaningTask.findMany({
    where: { studentId: id },
    orderBy: { scheduledFor: "desc" },
    take: 60,
    include: { property: { select: { name: true } }, room: { select: { roomNumber: true } } },
  });
  return { core, tasks };
}

export async function maintenanceData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const requests = await db.maintenanceRequest.findMany({
    where: { studentId: id },
    orderBy: { createdAt: "desc" },
    take: 60,
    include: { property: { select: { name: true } } },
  });
  return { core, requests };
}

export async function communicationData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const [notifications, messages, notes] = await Promise.all([
    // WhatsApp has its own log with delivery receipts, so it is read from there.
    db.notification.findMany({ where: { studentId: id, channel: { not: "WHATSAPP" } }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.messageLog.findMany({ where: { studentId: id }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.studentNote.findMany({ where: { studentId: id }, orderBy: { createdAt: "desc" }, take: 50, include: { author: { select: { name: true } } } }),
  ]);
  const sent = [
    ...notifications.map((n) => ({ id: n.id, channel: n.channel, title: n.title, status: n.status as string, at: n.sentAt ?? n.createdAt, error: n.lastError })),
    ...messages.map((m) => ({ id: m.id, channel: m.channel, title: m.body, status: m.status as string, at: m.sentAt ?? m.createdAt, error: m.error })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return { core, messages: sent.slice(0, 80), notes };
}

export type TimelineEvent = { at: Date; kind: "application" | "allocation" | "payment" | "contract" | "stay" | "account" | "note"; title: string; detail?: string };

// One chronological feed assembled from the records themselves, so it can never
// disagree with them, plus the audit entries recorded against the student.
export async function activityData(actor: Actor, id: string) {
  const core = await studentCore(actor, id);
  const [applications, allocations, payments, contracts, audits] = await Promise.all([
    db.studentApplication.findMany({ where: { studentId: id, submittedAt: { not: null } }, include: { property: { select: { name: true } } } }),
    db.roomAllocation.findMany({ where: { studentId: id }, include: { checkIn: true, checkOut: true, bed: { include: { room: { include: { property: { select: { name: true } } } } } } } }),
    db.payment.findMany({ where: { studentId: id }, include: { invoice: { select: { number: true } } } }),
    db.contract.findMany({ where: { studentId: id } }),
    db.auditLog.findMany({ where: { entityType: "Student", entityId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const events: TimelineEvent[] = [];
  for (const a of applications) {
    events.push({ at: a.submittedAt ?? a.createdAt, kind: "application", title: "Application submitted", detail: a.property?.name });
    if (a.decidedAt) events.push({ at: a.decidedAt, kind: "application", title: `Application ${a.status.toLowerCase().replace(/_/g, " ")}`, detail: a.property?.name });
  }
  for (const a of allocations) {
    const where = `${a.bed.room.property.name}, room ${a.bed.room.roomNumber}`;
    events.push({ at: a.createdAt, kind: "allocation", title: "Room allocated", detail: where });
    if (a.checkIn) events.push({ at: a.checkIn.createdAt, kind: "stay", title: "Checked in", detail: where });
    if (a.checkOut) events.push({ at: a.checkOut.createdAt, kind: "stay", title: "Checked out", detail: where });
    if (a.status === "CANCELLED") events.push({ at: a.updatedAt, kind: "allocation", title: "Allocation cancelled", detail: where });
  }
  for (const p of payments) events.push({ at: p.paidAt, kind: "payment", title: p.status === "REFUNDED" ? "Payment refunded" : "Payment received", detail: `${p.invoice.number} · receipt ${p.receiptNumber}` });
  for (const c of contracts) {
    if (c.sentAt) events.push({ at: c.sentAt, kind: "contract", title: "Agreement sent for signature" });
    if (c.signedAt) events.push({ at: c.signedAt, kind: "contract", title: "Agreement signed" });
  }
  for (const log of audits) events.push({ at: log.createdAt, kind: log.action.includes("note") ? "note" : "account", title: log.action.replace(/^student\./, "").replace(/[._]/g, " "), detail: log.actorLabel });
  events.sort((a, b) => b.at.getTime() - a.at.getTime());
  return { core, events: events.slice(0, 200) };
}
