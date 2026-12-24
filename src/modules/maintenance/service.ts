import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { titleCase } from "@/lib/format";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { maintenanceScope } from "@/lib/permissions/scope";
import { currentAllocation } from "@/modules/allocations/service";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { assertPropertyAccess } from "@/modules/properties/service";
import { MaintenanceCategory, MaintenancePhotoStage, MaintenancePriority, MaintenanceStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type MaintenanceInput = {
  category: MaintenanceCategory;
  title: string;
  description: string;
  priority?: MaintenancePriority;
  propertyId?: string;
  roomId?: string;
};

const include = {
  property: { select: { id: true, name: true, landlordId: true } },
  room: { select: { id: true, roomNumber: true } },
  student: { select: { id: true, name: true, email: true } },
  assignments: { orderBy: { assignedAt: "desc" as const } },
  photos: { orderBy: { createdAt: "asc" as const } },
  events: { orderBy: { createdAt: "asc" as const }, include: { actor: { select: { name: true } } } },
} satisfies Prisma.MaintenanceRequestInclude;

export async function listMaintenance(actor: Actor, params: ListParams) {
  assertCan(actor, "maintenance.read");
  const status = enumFilter(params.filter("status"), MaintenanceStatus);
  const priority = enumFilter(params.filter("priority"), MaintenancePriority);
  const category = enumFilter(params.filter("category"), MaintenanceCategory);
  const propertyId = params.filter("property");
  const where: Prisma.MaintenanceRequestWhereInput = {
    AND: [
      maintenanceScope(actor),
      status ? { status } : {},
      priority ? { priority } : {},
      category ? { category } : {},
      propertyId ? { propertyId } : {},
      params.q ? { OR: [{ title: contains(params.q) }, { property: { name: contains(params.q) } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.maintenanceRequest.findMany({
      where,
      include: { property: { select: { id: true, name: true } }, room: { select: { roomNumber: true } } },
      orderBy: params.sort === "priority" ? { priority: params.dir } : { createdAt: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.maintenanceRequest.count({ where }),
  ]);
  return { rows, total };
}

export async function getMaintenance(actor: Actor, id: string) {
  assertCan(actor, "maintenance.read");
  const request = await db.maintenanceRequest.findFirst({ where: { AND: [{ id }, maintenanceScope(actor)] }, include });
  if (!request) throw new NotFoundError();
  return request;
}

/** `link` runs in the same transaction, for a record that must point at the new request. */
export async function createMaintenance(actor: Actor, input: MaintenanceInput, link?: (tx: Prisma.TransactionClient, id: string) => Promise<void>) {
  assertCan(actor, "maintenance.create");
  if (!input.propertyId) throw new DomainError("Choose a property.", { propertyId: "Choose a property." });
  await assertPropertyAccess(actor, input.propertyId);
  const roomId = input.roomId || null;
  if (roomId && !(await db.room.findFirst({ where: { id: roomId, propertyId: input.propertyId } }))) {
    throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  }
  const propertyId = input.propertyId;
  const request = await db.$transaction(async (tx) => {
    const created = await tx.maintenanceRequest.create({
      data: {
        propertyId,
        roomId,
        reportedById: actor.userId,
        category: input.category,
        priority: input.priority ?? MaintenancePriority.MEDIUM,
        title: input.title,
        description: input.description,
        events: { create: { actorId: actor.userId, type: "STATUS_CHANGE", message: "Request reported" } },
      },
    });
    await link?.(tx, created.id);
    await audit(actor, { action: "maintenance.created", entityType: "MaintenanceRequest", entityId: created.id }, tx);
    await recordEvent("maintenance.created", created.id, tx);
    return created;
  });
  await notifyManagers(input.propertyId, {
    type: "maintenance.created",
    title: "New maintenance request",
    body: `${titleCase(input.category)}: ${input.title}`,
    link: `/bo/maintenance/${request.id}`,
    dedupeKey: `maintenance:${request.id}`,
  });
  await processEventsSoon();
  return request;
}

// Student portal maintenance submission (via unique secure token)
export async function createStudentPortalMaintenance(
  studentId: string,
  accessTokenId: string,
  studentEmail: string,
  input: { category: MaintenanceCategory; priority: MaintenancePriority; title: string; description: string },
  photoKey?: string,
) {
  const allocation = await currentAllocation(studentId);
  if (!allocation) throw new DomainError("You need a room allocation to submit a maintenance request.");

  const request = await db.maintenanceRequest.create({
    data: {
      propertyId: allocation.bed.room.propertyId,
      roomId: allocation.bed.roomId,
      studentId,
      category: input.category,
      priority: input.priority,
      title: input.title,
      description: input.description,
      status: MaintenanceStatus.REPORTED,
      events: { create: { type: "STATUS_CHANGE", message: "Reported by student" } },
      ...(photoKey ? { photos: { create: { stage: MaintenancePhotoStage.REPORTED, storageKey: photoKey } } } : {}),
    },
  });

  await db.auditLog.create({
    data: {
      accessTokenId,
      actorLabel: studentEmail,
      action: "maintenance.reported",
      entityType: "MaintenanceRequest",
      entityId: request.id,
    },
  });

  await notifyManagers(request.propertyId, {
    type: "maintenance.created",
    title: "New student maintenance request",
    body: `${titleCase(input.category)}: ${input.title}`,
    link: `/bo/maintenance/${request.id}`,
    dedupeKey: `maintenance:${request.id}`,
  });
  await recordEvent("maintenance.created", request.id);
  await processEventsSoon();
  return request;
}

export async function studentPortalMaintenanceList(studentId: string) {
  return db.maintenanceRequest.findMany({
    where: { studentId },
    include: {
      property: { select: { name: true } },
      room: { select: { roomNumber: true } },
      photos: true,
      events: { where: { isInternal: false }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
}

// Status workflow per PDF Section 10: Reported -> Reviewed -> In Progress -> Resolved -> Closed
const NEXT: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  REPORTED: ["REVIEWED", "IN_PROGRESS"],
  REVIEWED: ["IN_PROGRESS", "RESOLVED"],
  IN_PROGRESS: ["RESOLVED", "REVIEWED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: [],
};

export const nextStatuses = (status: MaintenanceStatus) => NEXT[status];

async function managed(actor: Actor, id: string) {
  assertCan(actor, "maintenance.manage");
  const request = await db.maintenanceRequest.findFirst({ where: { AND: [{ id }, maintenanceScope(actor)] }, include });
  if (!request) throw new NotFoundError();
  return request;
}

async function tellStudent(request: { id: string; studentId: string | null; title: string }, status: MaintenanceStatus, key: string) {
  if (!request.studentId) return;
  await notify({
    studentId: request.studentId,
    type: "maintenance.updated",
    title: "Maintenance update",
    body: `"${request.title}" is now: ${titleCase(status)}.`,
    dedupeKey: key,
  });
}

export async function updateMaintenanceStatus(actor: Actor, id: string, status: MaintenanceStatus) {
  const request = await managed(actor, id);
  if (!NEXT[request.status].includes(status)) throw new ConflictError(`Cannot move from ${titleCase(request.status)} to ${titleCase(status)}.`);
  if (status === "RESOLVED" && !request.photos.some((p) => p.stage === "COMPLETION")) {
    throw new DomainError("Upload a resolution photo first.");
  }
  const { count } = await db.maintenanceRequest.updateMany({
    where: { id, status: request.status },
    data: {
      status,
      ...(status === "RESOLVED" ? { resolvedAt: new Date() } : {}),
      ...(status === "CLOSED" ? { closedAt: new Date() } : {}),
    },
  });
  if (count === 0) throw new ConflictError("This request has changed. Refresh and try again.");
  const event = await db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "STATUS_CHANGE", message: `Status changed to ${titleCase(status)}` } });
  await audit(actor, { action: "maintenance.status_changed", entityType: "MaintenanceRequest", entityId: id, metadata: { status } });
  await tellStudent(request, status, `maintenance-status:${event.id}`);
  if (status === "RESOLVED") {
    await recordEvent("maintenance.resolved", id, db, { key: event.id });
    await processEventsSoon();
  }
}

export async function setMaintenancePriority(actor: Actor, id: string, priority: MaintenancePriority) {
  await managed(actor, id);
  await db.$transaction([
    db.maintenanceRequest.update({ where: { id }, data: { priority } }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "NOTE", message: `Priority set to ${titleCase(priority)}`, isInternal: true } }),
  ]);
  await audit(actor, { action: "maintenance.priority_changed", entityType: "MaintenanceRequest", entityId: id, metadata: { priority } });
}

export async function assignTechnician(actor: Actor, id: string, input: { technicianName: string; technicianPhone?: string }) {
  const request = await managed(actor, id);
  if (request.status === "CLOSED") throw new ConflictError("This request is closed.");
  const moves = request.status === "REPORTED";
  await db.$transaction([
    db.maintenanceAssignment.updateMany({ where: { requestId: id, releasedAt: null }, data: { releasedAt: new Date() } }),
    db.maintenanceAssignment.create({ data: { requestId: id, ...input } }),
    db.maintenanceRequest.update({ where: { id }, data: moves ? { status: "REVIEWED" } : {} }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "ASSIGNMENT", message: `Assigned to ${input.technicianName}` } }),
  ]);
  await audit(actor, { action: "maintenance.assigned", entityType: "MaintenanceRequest", entityId: id });
  if (moves) await tellStudent(request, "REVIEWED", `maintenance-assigned:${id}:${request.assignments.length}`);
}

export async function addMaintenanceNote(actor: Actor, id: string, message: string, isInternal: boolean) {
  await managed(actor, id);
  await db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "NOTE", message, isInternal } });
  await audit(actor, { action: "maintenance.note_added", entityType: "MaintenanceRequest", entityId: id, metadata: { internal: isInternal } });
}

export async function addMaintenancePhoto(actor: Actor, id: string, stage: MaintenancePhotoStage, storageKey: string) {
  if (stage === "COMPLETION") await managed(actor, id);
  else if (!(await db.maintenanceRequest.findFirst({ where: { AND: [{ id }, maintenanceScope(actor)] } }))) throw new NotFoundError();
  await db.$transaction([
    db.maintenancePhoto.create({ data: { requestId: id, stage, storageKey } }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "PHOTO", message: `${titleCase(stage)} photo added` } }),
  ]);
  await audit(actor, { action: "maintenance.photo_added", entityType: "MaintenanceRequest", entityId: id, metadata: { stage } });
}
