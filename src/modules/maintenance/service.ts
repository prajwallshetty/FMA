import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { titleCase } from "@/lib/format";
import { emitEvent } from "@/lib/integrations/automation";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { maintenanceScope } from "@/lib/permissions/scope";
import { currentAllocation } from "@/modules/allocations/service";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { assertPropertyAccess } from "@/modules/properties/service";
import { MaintenanceCategory, MaintenancePhotoStage, MaintenancePriority, MaintenanceStatus, RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type MaintenanceInput = { category: MaintenanceCategory; title: string; description: string; propertyId?: string; roomId?: string };

const include = {
  property: { select: { id: true, name: true, landlordId: true } },
  room: { select: { id: true, roomNumber: true } },
  student: { select: { id: true, userId: true, user: { select: { name: true } } } },
  assignments: { orderBy: { assignedAt: "desc" as const } },
  photos: { orderBy: { createdAt: "asc" as const } },
  events: { orderBy: { createdAt: "asc" as const }, include: { actor: { select: { name: true } } } },
} satisfies Prisma.MaintenanceRequestInclude;

/** Counts for the maintenance dashboard tiles. Scoped exactly like the list. */
export async function maintenanceSummary(actor: Actor) {
  assertCan(actor, "maintenance.read");
  const scope = maintenanceScope(actor);
  const openStatuses = { status: { notIn: [MaintenanceStatus.RESOLVED, MaintenanceStatus.CLOSED] } };
  const [open, urgent, inProgress, resolved] = await Promise.all([
    db.maintenanceRequest.count({ where: { AND: [scope, openStatuses] } }),
    db.maintenanceRequest.count({ where: { AND: [scope, openStatuses, { priority: { in: [MaintenancePriority.HIGH, MaintenancePriority.URGENT] } }] } }),
    db.maintenanceRequest.count({ where: { AND: [scope, { status: MaintenanceStatus.IN_PROGRESS }] } }),
    db.maintenanceRequest.count({ where: { AND: [scope, { status: MaintenanceStatus.RESOLVED }] } }),
  ]);
  return { open, urgent, inProgress, resolved };
}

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
  const staffView = actor.role === RoleName.ADMIN || actor.role === RoleName.STAFF;
  const events = staffView ? request.events : request.events.filter((e) => !e.isInternal);
  if (actor.role !== RoleName.LANDLORD) return { ...request, events };
  // Landlords follow progress without learning who reported or acted.
  return {
    ...request,
    student: null,
    studentId: null,
    reportedById: null,
    events: events.map((e) => ({ ...e, actorId: null, actor: { name: "Property team" } })),
  };
}

export async function createMaintenance(actor: Actor, input: MaintenanceInput) {
  assertCan(actor, "maintenance.create");
  let propertyId: string;
  let roomId: string | null;
  let studentId: string | null = null;
  if (actor.role === RoleName.STUDENT) {
    // Location comes from the student's own allocation, never from the form.
    const allocation = actor.studentId ? await currentAllocation(actor.studentId) : null;
    if (!allocation) throw new DomainError("You need a room allocation to submit a maintenance request.");
    propertyId = allocation.bed.room.propertyId;
    roomId = allocation.bed.roomId;
    studentId = actor.studentId;
  } else {
    if (!input.propertyId) throw new DomainError("Choose a property.", { propertyId: "Choose a property." });
    await assertPropertyAccess(actor, input.propertyId);
    propertyId = input.propertyId;
    roomId = input.roomId ?? null;
    if (roomId && !(await db.room.findFirst({ where: { id: roomId, propertyId } }))) throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  }
  const request = await db.maintenanceRequest.create({
    data: {
      propertyId,
      roomId,
      studentId,
      reportedById: actor.userId,
      category: input.category,
      title: input.title,
      description: input.description,
      events: { create: { actorId: actor.userId, type: "STATUS_CHANGE", message: "Request submitted" } },
    },
  });
  await audit(actor, { action: "maintenance.created", entityType: "MaintenanceRequest", entityId: request.id });
  await notifyManagers(propertyId, {
    type: "maintenance.created",
    title: "New maintenance request",
    body: `${titleCase(input.category)}: ${input.title}`,
    link: `/bo/maintenance/${request.id}`,
    dedupeKey: `maintenance:${request.id}`,
  });
  return request;
}

const NEXT: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "ASSIGNED"],
  UNDER_REVIEW: ["ASSIGNED", "RESOLVED"],
  ASSIGNED: ["IN_PROGRESS", "UNDER_REVIEW"],
  IN_PROGRESS: ["WAITING_FOR_PARTS", "RESOLVED"],
  WAITING_FOR_PARTS: ["IN_PROGRESS", "RESOLVED"],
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

async function tellStudent(request: { id: string; studentId: string | null; student: { userId: string } | null; title: string }, status: MaintenanceStatus, key: string) {
  if (!request.student) return;
  await notify({
    userId: request.student.userId,
    type: "maintenance.updated",
    title: "Maintenance update",
    body: `"${request.title}" is now: ${titleCase(status)}.`,
    link: `/student/maintenance/${request.id}`,
    dedupeKey: key,
  });
}

export async function updateMaintenanceStatus(actor: Actor, id: string, status: MaintenanceStatus) {
  const request = await managed(actor, id);
  if (!NEXT[request.status].includes(status)) throw new ConflictError(`Cannot move from ${titleCase(request.status)} to ${titleCase(status)}.`);
  if (status === "ASSIGNED" && !request.assignments.some((a) => !a.releasedAt)) throw new DomainError("Assign a technician first.");
  if (status === "RESOLVED" && !request.photos.some((p) => p.stage === "COMPLETION")) throw new DomainError("Upload a completion photo first.");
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
  if (status === "RESOLVED") await emitEvent("maintenance.resolved", { requestId: id });
}

export async function setMaintenancePriority(actor: Actor, id: string, priority: MaintenancePriority) {
  await managed(actor, id);
  await db.$transaction([
    db.maintenanceRequest.update({ where: { id }, data: { priority } }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "NOTE", message: `Priority set to ${titleCase(priority)}`, isInternal: true } }),
  ]);
}

export async function assignTechnician(actor: Actor, id: string, input: { technicianName: string; technicianPhone?: string }) {
  const request = await managed(actor, id);
  if (request.status === "CLOSED") throw new ConflictError("This request is closed.");
  const moves = request.status === "SUBMITTED" || request.status === "UNDER_REVIEW";
  await db.$transaction([
    db.maintenanceAssignment.updateMany({ where: { requestId: id, releasedAt: null }, data: { releasedAt: new Date() } }),
    db.maintenanceAssignment.create({ data: { requestId: id, ...input } }),
    db.maintenanceRequest.update({ where: { id }, data: moves ? { status: "ASSIGNED" } : {} }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "ASSIGNMENT", message: `Assigned to ${input.technicianName}` } }),
  ]);
  await audit(actor, { action: "maintenance.assigned", entityType: "MaintenanceRequest", entityId: id });
  if (moves) await tellStudent(request, "ASSIGNED", `maintenance-assigned:${id}:${request.assignments.length}`);
}

export async function addMaintenanceNote(actor: Actor, id: string, message: string, isInternal: boolean) {
  await managed(actor, id);
  await db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "NOTE", message, isInternal } });
}

export async function addMaintenancePhoto(actor: Actor, id: string, stage: MaintenancePhotoStage, storageKey: string) {
  if (stage === "COMPLETION") await managed(actor, id);
  else if (!(await db.maintenanceRequest.findFirst({ where: { AND: [{ id }, maintenanceScope(actor)] } }))) throw new NotFoundError();
  await db.$transaction([
    db.maintenancePhoto.create({ data: { requestId: id, stage, storageKey } }),
    db.maintenanceEvent.create({ data: { requestId: id, actorId: actor.userId, type: "PHOTO", message: `${titleCase(stage)} photo added` } }),
  ]);
}
