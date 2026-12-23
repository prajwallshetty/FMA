import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, isoDate } from "@/lib/format";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { notifyManagers } from "@/modules/notifications/service";

const AHEAD_DAYS = 14;

/** Creates upcoming duties from the schedule in Settings. Safe to repeat: one duty per student per day. */
export async function generateCleaningDuties(today: Date) {
  const { studentCleaning: cfg } = await getSettings();
  if (!cfg.enabled) return { created: 0, skipped: "disabled" as const };
  const stays = await db.roomAllocation.findMany({
    where: { status: "ACTIVE", ...(cfg.propertyIds.length ? { bed: { room: { propertyId: { in: cfg.propertyIds } } } } : {}) },
    select: { studentId: true, startDate: true, endDate: true, bed: { select: { roomId: true, room: { select: { propertyId: true } } } } },
  });
  const data: { studentId: string; propertyId: string; roomId: string; dueDate: Date }[] = [];
  for (let i = 0; i <= AHEAD_DAYS; i++) {
    const day = addDays(today, i);
    if (day.getUTCDay() !== cfg.weekday) continue;
    for (const s of stays) {
      if (day < s.startDate || day > s.endDate) continue;
      // Every N weeks, counted from the student's first full week.
      const weeks = Math.floor((day.getTime() - s.startDate.getTime()) / (7 * 86_400_000));
      if (weeks % Math.max(1, cfg.everyWeeks) !== 0) continue;
      data.push({ studentId: s.studentId, propertyId: s.bed.room.propertyId, roomId: s.bed.roomId, dueDate: day });
    }
  }
  const { count } = await db.cleaningDuty.createMany({ data, skipDuplicates: true });
  return { created: count };
}

/** Flags duties whose day has passed, and warns managers when a student keeps missing them. */
export async function markMissedDuties(today: Date) {
  const { studentCleaning: cfg } = await getSettings();
  const overdue = await db.cleaningDuty.findMany({ where: { status: "PENDING", dueDate: { lt: today } }, select: { id: true, studentId: true, propertyId: true } });
  if (overdue.length === 0) return { missed: 0, alerts: 0 };
  await db.cleaningDuty.updateMany({ where: { id: { in: overdue.map((d) => d.id) } }, data: { status: "MISSED" } });
  let alerts = 0;
  const seen = new Set<string>();
  for (const d of overdue) {
    if (seen.has(d.studentId)) continue;
    seen.add(d.studentId);
    const count = await db.cleaningDuty.count({ where: { studentId: d.studentId, status: "MISSED", dueDate: { gte: addDays(today, -60) } } });
    if (count < cfg.missedAlertAfter) continue;
    const student = await db.student.findUnique({ where: { id: d.studentId }, select: { user: { select: { name: true } } } });
    await notifyManagers(d.propertyId, {
      type: "cleaning.missed_repeatedly",
      title: "Cleaning repeatedly missed",
      body: `${student?.user.name ?? "A student"} has missed ${count} cleaning turns in the last 60 days.`,
      link: `/bo/students/${d.studentId}/cleaning`,
      // One alert per student per new miss, never one per job run.
      dedupeKey: `duty-missed:${d.studentId}:${count}:${isoDate(today).slice(0, 7)}`,
    });
    alerts++;
  }
  return { missed: overdue.length, alerts };
}

/** A student's own cleaning turns, soonest first. */
export async function ownDuties(actor: Actor) {
  if (!actor.studentId) throw new NotFoundError();
  return db.cleaningDuty.findMany({ where: { studentId: actor.studentId }, orderBy: { dueDate: "desc" }, take: 40 });
}

export async function dutiesForStudent(actor: Actor, studentId: string) {
  assertCan(actor, "students.read");
  if (!(await db.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(actor)] }, select: { id: true } }))) throw new NotFoundError();
  return db.cleaningDuty.findMany({ where: { studentId }, orderBy: { dueDate: "desc" }, take: 60 });
}

/** Students complete their own; staff who manage cleaning may complete any they can see. */
export async function completeDuty(actor: Actor, id: string) {
  const duty = await db.cleaningDuty.findUnique({ where: { id } });
  if (!duty) throw new NotFoundError();
  const own = actor.studentId === duty.studentId;
  if (!own) {
    assertCan(actor, "cleaning.manage");
    if (!(await db.student.findFirst({ where: { AND: [{ id: duty.studentId }, studentScope(actor)] }, select: { id: true } }))) throw new NotFoundError();
  }
  if (duty.status === "DONE") throw new ConflictError("This cleaning turn is already marked as done.");
  await db.cleaningDuty.update({ where: { id }, data: { status: "DONE", completedAt: new Date() } });
  await audit(actor, { action: "cleaning_duty.completed", entityType: "CleaningDuty", entityId: id, metadata: { date: formatDate(duty.dueDate) } });
}
