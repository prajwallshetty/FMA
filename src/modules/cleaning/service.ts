import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { emitEvent } from "@/lib/integrations/automation";
import { pushCleaningTask } from "@/lib/integrations/cleaning";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { cleaningScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { assertPropertyAccess } from "@/modules/properties/service";
import { CleaningStatus, PhotoStage, RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type CleaningInput = {
  propertyId: string;
  roomId?: string;
  assignedToId: string;
  title: string;
  instructions?: string;
  scheduledFor: Date;
  checklist: string[];
};

const include = {
  property: { select: { id: true, name: true, addressLine1: true, city: true, postcode: true } },
  room: { select: { id: true, roomNumber: true } },
  assignedTo: { select: { id: true, name: true } },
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
      params.q ? { OR: [{ title: contains(params.q) }, { property: { name: contains(params.q) } }, { assignedTo: { name: contains(params.q) } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.cleaningTask.findMany({ where, include, orderBy: { scheduledFor: params.dir }, skip: params.skip, take: params.pageSize }),
    db.cleaningTask.count({ where }),
  ]);
  return { rows, total };
}

/** Counts for the cleaning dashboard tiles. Scoped exactly like the list. */
export async function cleaningSummary(actor: Actor) {
  assertCan(actor, "cleaning.read");
  const scope = cleaningScope(actor);
  const [open, inProgress, attention, completed] = await Promise.all([
    db.cleaningTask.count({ where: { AND: [scope, { status: { in: [CleaningStatus.ASSIGNED, CleaningStatus.ACCEPTED] } }] } }),
    db.cleaningTask.count({ where: { AND: [scope, { status: CleaningStatus.IN_PROGRESS }] } }),
    db.cleaningTask.count({ where: { AND: [scope, { status: CleaningStatus.REQUIRES_ATTENTION }] } }),
    db.cleaningTask.count({ where: { AND: [scope, { status: CleaningStatus.COMPLETED }] } }),
  ]);
  return { open, inProgress, attention, completed };
}

export async function cleanerTasks(actor: Actor, history: boolean) {
  assertCan(actor, "cleaning.work");
  const done: CleaningStatus[] = ["COMPLETED", "REJECTED"];
  return db.cleaningTask.findMany({
    where: { assignedToId: actor.userId, status: history ? { in: done } : { notIn: done } },
    include,
    orderBy: { scheduledFor: history ? "desc" : "asc" },
    take: 100,
  });
}

export async function getCleaningTask(actor: Actor, id: string) {
  assertCan(actor, "cleaning.read");
  const task = await db.cleaningTask.findFirst({ where: { AND: [{ id }, cleaningScope(actor)] }, include });
  if (!task) throw new NotFoundError();
  return task;
}

async function assertCleaner(userId: string) {
  const cleaner = await db.user.findFirst({ where: { id: userId, isActive: true, roles: { some: { role: { name: RoleName.CLEANER } } } } });
  if (!cleaner) throw new DomainError("Choose a cleaner.", { assignedToId: "Choose a cleaner." });
  return cleaner;
}

export async function createCleaningTask(actor: Actor, input: CleaningInput) {
  assertCan(actor, "cleaning.manage");
  const property = await assertPropertyAccess(actor, input.propertyId);
  await assertCleaner(input.assignedToId);
  const room = input.roomId ? await db.room.findFirst({ where: { id: input.roomId, propertyId: input.propertyId } }) : null;
  if (input.roomId && !room) throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  const settings = await getSettings();
  const labels = input.checklist.length > 0 ? input.checklist : settings.cleaningChecklist;
  const task = await db.cleaningTask.create({
    data: {
      ...input,
      createdById: actor.userId,
      checklist: { create: labels.map((label, position) => ({ label, position })) },
    },
  });
  await audit(actor, { action: "cleaning.created", entityType: "CleaningTask", entityId: task.id });
  await notify({
    userId: input.assignedToId,
    type: "cleaning.assigned",
    title: "New cleaning task",
    body: `${input.title} at ${property.name}, ${formatDateTime(input.scheduledFor, settings.timeZone)}.`,
    link: `/cleaner/tasks/${task.id}`,
    dedupeKey: `cleaning:${task.id}:${input.assignedToId}`,
  });
  const externalRef = await pushCleaningTask({ taskId: task.id, title: input.title, property: property.name, room: room?.roomNumber, scheduledFor: input.scheduledFor });
  if (externalRef) await db.cleaningTask.update({ where: { id: task.id }, data: { externalRef } });
  return task;
}

export async function reassignCleaningTask(actor: Actor, id: string, assignedToId: string) {
  assertCan(actor, "cleaning.manage");
  const task = await getCleaningTask(actor, id);
  if (task.status === "COMPLETED") throw new ConflictError("Completed tasks cannot be reassigned.");
  await assertCleaner(assignedToId);
  await db.cleaningTask.update({ where: { id }, data: { assignedToId, status: "ASSIGNED", acceptedAt: null, startedAt: null } });
  await audit(actor, { action: "cleaning.reassigned", entityType: "CleaningTask", entityId: id });
  await notify({
    userId: assignedToId,
    type: "cleaning.assigned",
    title: "New cleaning task",
    body: `${task.title} at ${task.property.name}.`,
    link: `/cleaner/tasks/${id}`,
    dedupeKey: `cleaning:${id}:${assignedToId}:${task.updatedAt.getTime()}`,
  });
}

const CLEANER_FLOW: Record<string, { from: CleaningStatus[]; to: CleaningStatus; stamp?: "acceptedAt" | "startedAt" }> = {
  accept: { from: ["ASSIGNED"], to: "ACCEPTED", stamp: "acceptedAt" },
  reject: { from: ["ASSIGNED", "ACCEPTED"], to: "REJECTED" },
  start: { from: ["ACCEPTED", "REQUIRES_ATTENTION"], to: "IN_PROGRESS", stamp: "startedAt" },
};

async function ownTask(actor: Actor, id: string) {
  assertCan(actor, "cleaning.work");
  const task = await db.cleaningTask.findFirst({ where: { id, assignedToId: actor.userId }, include });
  if (!task) throw new NotFoundError();
  return task;
}

export async function advanceTask(actor: Actor, id: string, step: "accept" | "reject" | "start") {
  const task = await ownTask(actor, id);
  const flow = CLEANER_FLOW[step];
  const { count } = await db.cleaningTask.updateMany({
    where: { id, status: { in: flow.from } },
    data: { status: flow.to, ...(flow.stamp ? { [flow.stamp]: new Date() } : {}) },
  });
  if (count === 0) throw new ConflictError("This task has changed. Refresh and try again.");
  await audit(actor, { action: `cleaning.${step}`, entityType: "CleaningTask", entityId: id });
  if (step === "reject") {
    await notifyManagers(task.propertyId, {
      type: "cleaning.rejected",
      title: "Cleaning task rejected",
      body: `${task.assignedTo.name} rejected "${task.title}".`,
      link: `/bo/cleaning/${id}`,
      dedupeKey: `cleaning-rejected:${id}:${task.updatedAt.getTime()}`,
    });
  }
}

export async function setChecklistItem(actor: Actor, itemId: string, isDone: boolean) {
  assertCan(actor, "cleaning.work");
  const item = await db.cleaningChecklist.findFirst({ where: { id: itemId, task: { assignedToId: actor.userId } }, include: { task: true } });
  if (!item) throw new NotFoundError();
  if (item.task.status !== "IN_PROGRESS") throw new ConflictError("Start the task first.");
  await db.cleaningChecklist.update({ where: { id: itemId }, data: { isDone } });
}

export async function addCleaningPhoto(actor: Actor, taskId: string, stage: PhotoStage, storageKey: string) {
  const task = await ownTask(actor, taskId);
  if (task.status !== "IN_PROGRESS" && task.status !== "ACCEPTED") throw new ConflictError("Photos can only be added to an active task.");
  await db.cleaningPhoto.create({ data: { taskId, stage, storageKey } });
}

export async function completeTask(actor: Actor, id: string, note?: string) {
  const task = await ownTask(actor, id);
  if (task.status !== "IN_PROGRESS") throw new ConflictError("Only a task in progress can be completed.");
  if (task.checklist.some((item) => !item.isDone)) throw new DomainError("Finish every checklist item first.");
  if (!task.photos.some((p) => p.stage === "AFTER")) throw new DomainError("Add at least one after photo first.");
  await db.cleaningTask.update({ where: { id }, data: { status: "COMPLETED", completedAt: new Date(), completionNote: note } });
  await audit(actor, { action: "cleaning.completed", entityType: "CleaningTask", entityId: id });
  await emitEvent("cleaning.completed", { taskId: id });
}

export async function reportProblem(actor: Actor, id: string, problem: string) {
  const task = await ownTask(actor, id);
  if (task.status === "COMPLETED" || task.status === "REJECTED") throw new ConflictError("This task is closed.");
  await db.cleaningTask.update({ where: { id }, data: { status: "REQUIRES_ATTENTION", problemReport: problem } });
  await audit(actor, { action: "cleaning.problem_reported", entityType: "CleaningTask", entityId: id });
  await notifyManagers(task.propertyId, {
    type: "cleaning.problem",
    title: "Cleaning problem reported",
    body: `${task.assignedTo.name} reported a problem on "${task.title}": ${problem}`,
    link: `/bo/cleaning/${id}`,
    dedupeKey: `cleaning-problem:${id}:${task.updatedAt.getTime()}`,
  });
}
