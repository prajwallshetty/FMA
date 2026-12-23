import "server-only";
import { audit, auditStudent } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { addDays, addMonths, endOfMonth, formatDate, formatDateTime, isoDate, todayIn, zonedDateTime } from "@/lib/format";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { cleaningScheduleScope, cleaningScope, studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { assertPropertyAccess } from "@/modules/properties/service";
import { CleaningFrequency, CleaningStatus, PhotoStage } from "@/generated/prisma/enums";
import type { CleaningSchedule, Prisma } from "@/generated/prisma/client";

export type CleaningInput = {
  propertyId: string;
  roomId?: string;
  studentId?: string;
  scheduleId?: string;
  title: string;
  instructions?: string;
  scheduledFor: Date;
  checklist: string[];
};

export type CleaningScheduleInput = {
  propertyId: string;
  roomId?: string;
  studentId?: string;
  title: string;
  instructions?: string;
  frequency: CleaningFrequency;
  nextDueAt: Date;
  checklist: string[];
};

const include = {
  property: { select: { id: true, name: true, addressLine1: true, city: true, postcode: true } },
  room: { select: { id: true, roomNumber: true } },
  student: { select: { id: true, name: true, email: true } },
  verifiedBy: { select: { id: true, name: true } },
  checklist: { orderBy: { position: "asc" as const } },
  photos: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.CleaningTaskInclude;

export async function listCleaningTasks(actor: Actor, params: ListParams) {
  assertCan(actor, "cleaning.read");
  const status = enumFilter(params.filter("status"), CleaningStatus);
  const propertyId = params.filter("property");
  const where: Prisma.CleaningTaskWhereInput = {
    AND: [
      cleaningScope(actor),
      status ? { status } : {},
      propertyId ? { propertyId } : {},
      params.q ? { OR: [{ title: contains(params.q) }, { property: { name: contains(params.q) } }, { student: { name: contains(params.q) } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.cleaningTask.findMany({ where, include, orderBy: { scheduledFor: params.dir }, skip: params.skip, take: params.pageSize }),
    db.cleaningTask.count({ where }),
  ]);
  return { rows, total };
}

export async function listCleaningSchedules(actor: Actor) {
  assertCan(actor, "cleaning.read");
  return db.cleaningSchedule.findMany({
    where: cleaningScheduleScope(actor),
    include: {
      property: { select: { id: true, name: true } },
      room: { select: { id: true, roomNumber: true } },
      student: { select: { id: true, name: true } },
    },
    orderBy: { nextDueAt: "asc" },
  });
}

export async function getCleaningTask(actor: Actor, id: string) {
  assertCan(actor, "cleaning.read");
  const task = await db.cleaningTask.findFirst({ where: { AND: [{ id }, cleaningScope(actor)] }, include });
  if (!task) throw new NotFoundError();
  return task;
}

async function assertAssignedStudent(actor: Actor, studentId?: string) {
  if (!studentId) return null;
  const student = await db.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(actor)] } });
  if (!student) throw new DomainError("Choose a valid student.", { studentId: "Choose a student." });
  return student;
}

export async function createCleaningSchedule(actor: Actor, input: CleaningScheduleInput) {
  assertCan(actor, "cleaning.manage");
  await assertPropertyAccess(actor, input.propertyId);
  await assertAssignedStudent(actor, input.studentId);
  if (input.roomId) {
    const room = await db.room.findFirst({ where: { id: input.roomId, propertyId: input.propertyId } });
    if (!room) throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  }
  const settings = await getSettings();
  const checklist = input.checklist.length > 0 ? input.checklist : settings.cleaningChecklist;
  const schedule = await db.cleaningSchedule.create({
    data: {
      propertyId: input.propertyId,
      roomId: input.roomId || null,
      studentId: input.studentId || null,
      title: input.title,
      instructions: input.instructions,
      frequency: input.frequency,
      nextDueAt: input.nextDueAt,
      dayOfMonth: input.frequency === "MONTHLY" ? todayIn(settings.timeZone, input.nextDueAt).getUTCDate() : null,
      checklist,
      createdById: actor.userId,
    },
    include: { property: { select: { name: true } } },
  });
  await audit(actor, { action: "cleaning_schedule.created", entityType: "CleaningSchedule", entityId: schedule.id });
  // The first turn appears right away, however far off it is.
  await createTurns(schedule, new Date(), settings.timeZone, input.nextDueAt);
  if (schedule.studentId) {
    await notify({
      studentId: schedule.studentId,
      type: "cleaning.assigned",
      title: "Cleaning schedule assigned",
      body: `${schedule.title} at ${schedule.property.name}, first due ${formatDateTime(input.nextDueAt, settings.timeZone)}${schedule.frequency === "ONCE" ? "" : `, then ${schedule.frequency.toLowerCase()}`}. View instructions in your student portal.`,
      dedupeKey: `cleaning-schedule:${schedule.id}`,
    });
  }
  return schedule;
}

/** Pausing keeps every past turn. Resuming continues with the next turn that is still ahead. */
export async function setCleaningScheduleActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "cleaning.manage");
  const schedule = await db.cleaningSchedule.findFirst({ where: { AND: [{ id }, cleaningScheduleScope(actor)] } });
  if (!schedule) throw new NotFoundError();
  if (isActive && schedule.frequency === "ONCE") throw new ConflictError("A one-time schedule cannot be resumed. Create a new task instead.");
  await db.cleaningSchedule.update({ where: { id }, data: { isActive } });
  await audit(actor, { action: isActive ? "cleaning_schedule.resumed" : "cleaning_schedule.paused", entityType: "CleaningSchedule", entityId: id });
}

export async function createCleaningTask(actor: Actor, input: CleaningInput) {
  assertCan(actor, "cleaning.manage");
  const property = await assertPropertyAccess(actor, input.propertyId);
  const student = await assertAssignedStudent(actor, input.studentId);
  if (input.roomId) {
    const room = await db.room.findFirst({ where: { id: input.roomId, propertyId: input.propertyId } });
    if (!room) throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  }
  const settings = await getSettings();
  const labels = input.checklist.length > 0 ? input.checklist : settings.cleaningChecklist;
  const status = student ? CleaningStatus.ASSIGNED : CleaningStatus.SCHEDULED;

  const task = await db.cleaningTask.create({
    data: {
      scheduleId: input.scheduleId || null,
      propertyId: input.propertyId,
      roomId: input.roomId || null,
      studentId: student?.id ?? null,
      createdById: actor.userId,
      title: input.title,
      instructions: input.instructions,
      scheduledFor: input.scheduledFor,
      status,
      checklist: { create: labels.map((label, position) => ({ label, position })) },
    },
  });
  await audit(actor, { action: "cleaning.created", entityType: "CleaningTask", entityId: task.id, metadata: { studentId: student?.id, status } });

  if (student) {
    await notify({
      studentId: student.id,
      type: "cleaning.assigned",
      title: "Cleaning schedule assigned",
      body: `${input.title} at ${property.name}, due ${formatDateTime(input.scheduledFor, settings.timeZone)}. View instructions in your student portal.`,
      dedupeKey: `cleaning:${task.id}:${student.id}`,
    });
  }
  return task;
}

export async function assignCleaningStudent(actor: Actor, id: string, studentId: string) {
  assertCan(actor, "cleaning.manage");
  const task = await getCleaningTask(actor, id);
  if (task.status === CleaningStatus.VERIFIED) throw new ConflictError("Verified tasks cannot be reassigned.");
  const student = await assertAssignedStudent(actor, studentId);
  if (!student) throw new DomainError("Choose a student.", { studentId: "Choose a student." });

  await db.cleaningTask.update({
    where: { id },
    data: {
      studentId: student.id,
      status: task.status === CleaningStatus.SCHEDULED ? CleaningStatus.ASSIGNED : task.status,
    },
  });
  await audit(actor, { action: "cleaning.assigned", entityType: "CleaningTask", entityId: id, metadata: { studentId: student.id } });
  await notify({
    studentId: student.id,
    type: "cleaning.assigned",
    title: "Cleaning schedule assigned",
    body: `${task.title} at ${task.property.name}.`,
    dedupeKey: `cleaning:${id}:${student.id}:${task.updatedAt.getTime()}`,
  });
}

export async function verifyCleaningTask(actor: Actor, id: string, outcome: "VERIFIED" | "MISSED", note?: string) {
  assertCan(actor, "cleaning.manage");
  const task = await getCleaningTask(actor, id);
  if (task.status === CleaningStatus.VERIFIED) throw new ConflictError("This task is already verified.");
  if (outcome === "VERIFIED" && task.status !== CleaningStatus.COMPLETED) {
    throw new ConflictError("Only completed tasks can be verified. The student has not marked this one as done yet.");
  }
  // Conditional on the status just read, so a decision never overwrites a newer change.
  const { count } = await db.cleaningTask.updateMany({
    where: { id, status: task.status },
    data: {
      status: outcome,
      verifiedById: actor.userId,
      verifiedAt: new Date(),
      ...(outcome === "VERIFIED" ? { verificationNote: note } : { missedReason: note || "Missed scheduled cleaning" }),
    },
  });
  if (count === 0) throw new ConflictError("This task has just changed. Reload the page and try again.");
  await audit(actor, { action: `cleaning.${outcome.toLowerCase()}`, entityType: "CleaningTask", entityId: id, metadata: { note } });
  if (outcome === "MISSED") await recordEvent("cleaning.missed", id);

  if (task.studentId) {
    await notify({
      studentId: task.studentId,
      type: `cleaning.${outcome.toLowerCase()}`,
      title: outcome === "VERIFIED" ? "Cleaning verified" : "Missed cleaning recorded",
      body: outcome === "VERIFIED"
        ? `Your cleaning task "${task.title}" has been verified.${note ? ` Note: ${note}` : ""}`
        : `Cleaning task "${task.title}" was marked missed.${note ? ` Reason: ${note}` : ""}`,
      dedupeKey: `cleaning-verify:${id}:${outcome}:${task.updatedAt.getTime()}`,
    });
  }
  if (outcome === "MISSED") await processEventsSoon();
}

export async function addInspectionPhoto(actor: Actor, taskId: string, storageKey: string) {
  assertCan(actor, "cleaning.manage");
  await getCleaningTask(actor, taskId);
  await db.cleaningPhoto.create({ data: { taskId, stage: PhotoStage.INSPECTION, storageKey } });
  await audit(actor, { action: "cleaning.inspection_photo", entityType: "CleaningTask", entityId: taskId });
}

// ------------------------------------------------------------------ Student portal cleaning actions

export async function studentCleaningTasks(studentId: string) {
  // The latest 100, shown oldest first: after a long stay the coming turns must not fall off the end.
  const tasks = await db.cleaningTask.findMany({
    where: { studentId },
    include,
    orderBy: { scheduledFor: "desc" },
    take: 100,
  });
  return tasks.reverse();
}

/** A turn the system marked as missed can still be finished late; one a manager closed cannot. */
function assertOpenForStudent(task: { status: CleaningStatus; verifiedById: string | null }) {
  if (task.status === CleaningStatus.COMPLETED) throw new ConflictError("This cleaning task is already marked as done.");
  if (task.status === CleaningStatus.VERIFIED) throw new ConflictError("This task is already verified.");
  if (task.status === CleaningStatus.MISSED && task.verifiedById) throw new ConflictError("This cleaning task was closed by the manager.");
}

export async function toggleStudentChecklistItem(studentId: string, itemId: string, isDone: boolean) {
  const item = await db.cleaningChecklist.findFirst({
    where: { id: itemId, task: { studentId } },
    include: { task: true },
  });
  if (!item) throw new NotFoundError();
  assertOpenForStudent(item.task);
  await db.cleaningChecklist.update({ where: { id: itemId }, data: { isDone } });
}

export async function addStudentCleaningPhoto(studentId: string, taskId: string, stage: PhotoStage, storageKey: string) {
  const task = await db.cleaningTask.findFirst({ where: { id: taskId, studentId } });
  if (!task) throw new NotFoundError();
  if (task.status === CleaningStatus.VERIFIED) throw new ConflictError("This task is already verified.");
  await db.cleaningPhoto.create({ data: { taskId, stage, storageKey } });
}

export async function completeStudentCleaningTask(studentId: string, taskId: string, note?: string) {
  const task = await db.cleaningTask.findFirst({
    where: { id: taskId, studentId },
    include: { checklist: true, student: { select: { name: true } }, property: { select: { name: true } } },
  });
  if (!task) throw new NotFoundError();
  assertOpenForStudent(task);
  if (task.checklist.some((c) => !c.isDone)) throw new DomainError("Complete every checklist item first.");

  const { count } = await db.cleaningTask.updateMany({
    where: { id: taskId, status: task.status },
    data: { status: CleaningStatus.COMPLETED, completedAt: new Date(), completionNote: note },
  });
  if (count === 0) throw new ConflictError("This cleaning task has just changed. Reload the page and try again.");
  await auditStudent(studentId, { action: "cleaning.completed", entityType: "CleaningTask", entityId: taskId });
  await notifyManagers(task.propertyId, {
    type: "cleaning.completed",
    title: "Cleaning ready to verify",
    body: `${task.student?.name ?? "A student"} completed "${task.title}" at ${task.property.name}.`,
    link: `/bo/cleaning/${task.id}`,
    dedupeKey: `cleaning-completed:${task.id}`,
  });
}

// ------------------------------------------------------------------ Scheduler

/** Turns are created a week ahead, which is what lets a reminder go out the day before. */
const HORIZON_DAYS = 7;

/**
 * The next turn at the same local time. Monthly schedules aim for the same
 * calendar day and use the last day of a shorter month.
 */
export function nextOccurrence(from: Date, frequency: CleaningFrequency, timeZone: string, dayOfMonth: number | null): Date {
  const day = todayIn(timeZone, from);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(from);
  let next: Date;
  if (frequency === "MONTHLY") {
    const month = addMonths(day, 1);
    next = addDays(month, Math.min(dayOfMonth ?? day.getUTCDate(), endOfMonth(month).getUTCDate()) - 1);
  } else next = addDays(day, frequency === "BIWEEKLY" ? 14 : 7);
  return zonedDateTime(`${isoDate(next)}T${time}`, timeZone);
}

async function createTurns(schedule: CleaningSchedule, now: Date, timeZone: string, atLeastUntil?: Date) {
  const until = new Date(Math.max(addDays(now, HORIZON_DAYS).getTime(), atLeastUntil?.getTime() ?? 0));
  const today = zonedDateTime(`${isoDate(todayIn(timeZone, now))}T00:00`, timeZone);
  let created = 0;
  let due = schedule.nextDueAt;
  while (due <= until) {
    const once = schedule.frequency === "ONCE";
    const next = once ? due : nextOccurrence(due, schedule.frequency, timeZone, schedule.dayOfMonth);
    const turn = due;
    const made = await db.$transaction(async (tx) => {
      // Whoever moves nextDueAt forward creates the turn, so parallel runs never make two.
      const claim = await tx.cleaningSchedule.updateMany({ where: { id: schedule.id, nextDueAt: turn, isActive: true }, data: once ? { isActive: false } : { nextDueAt: next } });
      if (claim.count === 0) return null;
      // Turns that went by while the job was not running are skipped: nobody could have done them.
      if (turn < today && !atLeastUntil) return false;
      await tx.cleaningTask.create({
        data: {
          scheduleId: schedule.id,
          propertyId: schedule.propertyId,
          roomId: schedule.roomId,
          studentId: schedule.studentId,
          createdById: schedule.createdById,
          title: schedule.title,
          instructions: schedule.instructions,
          scheduledFor: turn,
          status: schedule.studentId ? CleaningStatus.ASSIGNED : CleaningStatus.SCHEDULED,
          checklist: { create: schedule.checklist.map((label, position) => ({ label, position })) },
        },
      });
      return true;
    });
    if (made === null) break;
    if (made) created++;
    if (once) break;
    due = next;
  }
  return created;
}

export async function generateDueCleaningTasks(now = new Date()) {
  const { timeZone } = await getSettings();
  const schedules = await db.cleaningSchedule.findMany({
    where: { isActive: true, nextDueAt: { lte: addDays(now, HORIZON_DAYS) } },
    include: { student: { select: { allocations: { select: { status: true } } } } },
  });
  let created = 0;
  let stopped = 0;
  for (const { student, ...schedule } of schedules) {
    // A student who has moved out has no more turns.
    const stays = student?.allocations ?? [];
    if (stays.some((a) => a.status === "ENDED") && !stays.some((a) => a.status === "ACTIVE" || a.status === "RESERVED")) {
      await db.cleaningSchedule.update({ where: { id: schedule.id }, data: { isActive: false } });
      stopped++;
      continue;
    }
    created += await createTurns(schedule, now, timeZone);
  }
  return { created, stopped };
}

/** Flags turns whose day has passed without being done, and tells the property's managers once per turn. */
export async function markMissedCleaning(now = new Date()) {
  const { timeZone } = await getSettings();
  const today = todayIn(timeZone, now);
  const overdue = await db.cleaningTask.findMany({
    where: { status: CleaningStatus.ASSIGNED, studentId: { not: null }, scheduledFor: { lt: zonedDateTime(`${isoDate(today)}T00:00`, timeZone) } },
    include: { student: { select: { name: true } }, property: { select: { name: true } } },
  });
  let missed = 0;
  for (const task of overdue) {
    // The event is saved with the change, so a missed turn is never marked without it.
    const count = await db.$transaction(async (tx) => {
      const changed = await tx.cleaningTask.updateMany({ where: { id: task.id, status: CleaningStatus.ASSIGNED }, data: { status: CleaningStatus.MISSED, missedReason: "Not completed by the scheduled day" } });
      if (changed.count > 0) await recordEvent("cleaning.missed", task.id, tx);
      return changed.count;
    });
    if (count === 0) continue;
    missed++;
    const recent = await db.cleaningTask.count({ where: { studentId: task.studentId, missedReason: { not: null }, scheduledFor: { gte: addDays(now, -60) } } });
    await notifyManagers(task.propertyId, {
      type: "cleaning.missed_alert",
      title: recent > 1 ? `Cleaning missed again (${recent} in 60 days)` : "Cleaning missed",
      body: `${task.student!.name} did not complete "${task.title}" at ${task.property.name}, due ${formatDate(todayIn(timeZone, task.scheduledFor))}.`,
      link: `/bo/cleaning/${task.id}`,
      dedupeKey: `cleaning-missed:${task.id}`,
    });
  }
  return { missed };
}
