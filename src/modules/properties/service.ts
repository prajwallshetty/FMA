import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, can, type Actor } from "@/lib/permissions/actor";
import { propertyScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { titleCase, todayIn } from "@/lib/format";
import { BedStatus, RoleName, RoomStatus, type PropertyType, type RoomType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const LIVE = ["RESERVED", "ACTIVE"] as const;

export type PropertyInput = {
  landlordId: string;
  name: string;
  type: PropertyType;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  postcode: string;
  country: string;
  latitude?: number;
  longitude?: number;
  description?: string;
  rentDetails?: string;
  timeZone?: string;
  depositAmount?: number;
  amenities: string[];
  isListed: boolean;
};

export type RoomInput = { roomNumber: string; type: RoomType; capacity: number; monthlyRent: number; status?: RoomStatus; amenities: string[] };

const roomInclude = (on: Date) =>
  ({
    beds: {
      orderBy: { label: "asc" },
      include: {
        allocations: {
          where: { status: { in: [...LIVE] }, startDate: { lte: on }, endDate: { gt: on } },
          select: { id: true, status: true, student: { select: { id: true, name: true } } },
        },
      },
    },
  }) satisfies Prisma.RoomInclude;

type RoomWithBeds = { status?: RoomStatus; beds: { status: BedStatus; allocations: unknown[] }[] };

export function roomStats(rooms: RoomWithBeds[]) {
  const beds = rooms.flatMap((r) => r.beds);
  const inService = beds.filter((b) => b.status === BedStatus.IN_SERVICE);
  const occupied = inService.filter((b) => b.allocations.length > 0).length;
  return {
    rooms: rooms.length,
    beds: beds.length,
    occupied,
    available: inService.length - occupied,
    occupancy: inService.length ? Math.round((occupied / inService.length) * 100) : 0,
  };
}

export function effectiveRoomStatus(room: { status: RoomStatus; beds: { status: BedStatus; allocations: { status: string }[] }[] }): RoomStatus {
  if (room.status === RoomStatus.MAINTENANCE || room.status === RoomStatus.UNAVAILABLE) return room.status;
  const inService = room.beds.filter((b) => b.status === BedStatus.IN_SERVICE);
  if (inService.length === 0) return RoomStatus.UNAVAILABLE;
  const activeCount = inService.filter((b) => b.allocations.some((a) => a.status === "ACTIVE")).length;
  const reservedCount = inService.filter((b) => b.allocations.some((a) => a.status === "RESERVED")).length;
  if (activeCount >= inService.length) return RoomStatus.OCCUPIED;
  if (activeCount + reservedCount >= inService.length) return RoomStatus.RESERVED;
  return RoomStatus.AVAILABLE;
}

export const rentRange = (rooms: { monthlyRent: number }[]) => {
  const rents = rooms.map((r) => r.monthlyRent);
  return rents.length ? { min: Math.min(...rents), max: Math.max(...rents) } : null;
};

const today = async () => todayIn((await getSettings()).timeZone);

export async function assertPropertyAccess(actor: Actor, id: string) {
  const property = await db.property.findFirst({ where: { id, ...propertyScope(actor) } });
  if (!property) throw new NotFoundError();
  return property;
}

export async function listProperties(actor: Actor, params: ListParams) {
  assertCan(actor, "properties.read");
  const on = await today();
  const landlordId = params.filter("landlord");
  const where: Prisma.PropertyWhereInput = {
    ...propertyScope(actor),
    archivedAt: params.filter("archived") ? { not: null } : null,
    ...(landlordId ? { landlordId } : {}),
    ...(params.q ? { OR: [{ name: contains(params.q) }, { city: contains(params.q) }, { addressLine1: contains(params.q) }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.property.findMany({
      where,
      include: {
        landlord: { select: { contactName: true, companyName: true } },
        // One image is enough for the card grid; the detail page loads them all.
        images: { orderBy: { position: "asc" }, take: 1, select: { id: true, altText: true } },
        rooms: { where: { archivedAt: null }, include: roomInclude(on) },
      },
      orderBy: params.sort === "city" ? { city: params.dir } : params.sort === "name" ? { name: params.dir } : { createdAt: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.property.count({ where }),
  ]);
  return { rows: rows.map((p) => ({ ...p, stats: roomStats(p.rooms), rent: rentRange(p.rooms) })), total };
}

export async function propertyOptions(actor: Actor) {
  return db.property.findMany({
    where: { ...propertyScope(actor), archivedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function getProperty(actor: Actor, id: string) {
  assertCan(actor, "properties.read");
  const on = await today();
  const property = await db.property.findFirst({
    where: { id, ...propertyScope(actor) },
    include: {
      landlord: true,
      images: { orderBy: { position: "asc" } },
      rooms: { where: { archivedAt: null }, orderBy: { roomNumber: "asc" }, include: roomInclude(on) },
      staff: { include: { user: { select: { id: true, name: true } } } },
    },
  });
  if (!property) throw new NotFoundError();
  return { ...property, stats: roomStats(property.rooms), rent: rentRange(property.rooms) };
}

async function checkProperty(input: PropertyInput, id?: string) {
  if (!(await db.landlord.findFirst({ where: { id: input.landlordId, archivedAt: null } }))) {
    throw new DomainError("Choose a landlord.", { landlordId: "Choose a landlord." });
  }
  const existing = await db.property.findFirst({
    where: {
      ...(id ? { id: { not: id } } : {}),
      archivedAt: null,
      name: { equals: input.name.trim(), mode: "insensitive" },
      postcode: { equals: input.postcode.trim(), mode: "insensitive" },
    },
  });
  if (existing) throw new ConflictError("A property with that name and postcode already exists.");
}

export async function createProperty(actor: Actor, input: PropertyInput) {
  assertCan(actor, "properties.write");
  await checkProperty(input);
  const property = await db.property.create({
    data: {
      ...input,
      depositAmount: input.depositAmount ?? 0,
      staff: actor.role === RoleName.MANAGER ? { create: { userId: actor.userId } } : undefined,
    },
  });
  await audit(actor, { action: "property.created", entityType: "Property", entityId: property.id });
  return property;
}

export async function updateProperty(actor: Actor, id: string, input: PropertyInput) {
  assertCan(actor, "properties.write");
  const before = await assertPropertyAccess(actor, id);
  await checkProperty(input, id);
  await db.property.update({ where: { id }, data: input });
  const changed = (Object.keys(input) as (keyof PropertyInput)[]).filter((key) => JSON.stringify(input[key] ?? null) !== JSON.stringify(before[key] ?? null));
  await audit(actor, { action: "property.updated", entityType: "Property", entityId: id, metadata: { changed } });
}

/** Everything recorded about a property, its rooms and its beds, newest first. */
export async function propertyHistory(actor: Actor, id: string) {
  assertCan(actor, "properties.read");
  await assertPropertyAccess(actor, id);
  const rooms = await db.room.findMany({ where: { propertyId: id }, select: { id: true, roomNumber: true, beds: { select: { id: true, label: true } } } });
  const names = new Map(rooms.flatMap((r) => [[r.id, `Room ${r.roomNumber}`] as const, ...r.beds.map((b) => [b.id, `Room ${r.roomNumber}, ${b.label}`] as const)]));
  const logs = await db.auditLog.findMany({
    where: {
      OR: [
        { entityType: "Property", entityId: id },
        { entityType: { in: ["Room", "Bed"] }, entityId: { in: [...names.keys()] } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return logs.map((log) => {
    const meta = (log.metadata ?? {}) as { status?: string; changed?: string[] };
    const what = meta.status ? titleCase(meta.status) : meta.changed?.length ? meta.changed.map((key) => titleCase(key.replace(/([A-Z])/g, " $1"))).join(", ") : null;
    return { id: log.id, action: log.action, detail: [names.get(log.entityId ?? ""), what].filter(Boolean).join(" · "), actorLabel: log.actorLabel, at: log.createdAt };
  });
}

/** Past, current and booked stays in a property. */
export async function propertyStays(actor: Actor, id: string) {
  assertCan(actor, "properties.read");
  await assertPropertyAccess(actor, id);
  return db.roomAllocation.findMany({
    where: { bed: { room: { propertyId: id } } },
    include: { student: { select: { id: true, name: true } }, bed: { select: { label: true, room: { select: { roomNumber: true } } } } },
    orderBy: { startDate: "desc" },
    take: 30,
  });
}

async function liveAllocationCount(where: Prisma.BedWhereInput) {
  return db.roomAllocation.count({ where: { status: { in: [...LIVE] }, bed: where } });
}

export async function archiveProperty(actor: Actor, id: string) {
  assertCan(actor, "properties.write");
  await assertPropertyAccess(actor, id);
  if ((await liveAllocationCount({ room: { propertyId: id } })) > 0) throw new ConflictError("This property still has live allocations.");
  await db.property.update({ where: { id }, data: { archivedAt: new Date(), isListed: false } });
  await audit(actor, { action: "property.archived", entityType: "Property", entityId: id });
}

export async function restoreProperty(actor: Actor, id: string) {
  assertCan(actor, "properties.write");
  await assertPropertyAccess(actor, id);
  await db.property.update({ where: { id }, data: { archivedAt: null } });
  await audit(actor, { action: "property.restored", entityType: "Property", entityId: id });
}

export async function addPropertyImage(actor: Actor, propertyId: string, storageKey: string, altText?: string) {
  assertCan(actor, "properties.write");
  await assertPropertyAccess(actor, propertyId);
  const position = await db.propertyImage.count({ where: { propertyId } });
  await db.propertyImage.create({ data: { propertyId, storageKey, altText, position } });
  await audit(actor, { action: "property.photo_added", entityType: "Property", entityId: propertyId });
}

export async function removePropertyImage(actor: Actor, imageId: string) {
  assertCan(actor, "properties.write");
  const image = await db.propertyImage.findFirst({ where: { id: imageId, property: propertyScope(actor) } });
  if (!image) throw new NotFoundError();
  await db.propertyImage.delete({ where: { id: imageId } });
  await audit(actor, { action: "property.photo_removed", entityType: "Property", entityId: image.propertyId });
}

// ------------------------------------------------------------------ Rooms & Beds

export async function listRooms(actor: Actor, params: ListParams) {
  assertCan(actor, "properties.read");
  const on = await today();
  const propertyId = params.filter("property");
  const status = enumFilter(params.filter("status"), RoomStatus);
  const where: Prisma.RoomWhereInput = {
    archivedAt: null,
    property: { ...propertyScope(actor), archivedAt: null },
    ...(propertyId ? { propertyId } : {}),
    ...(status ? { status } : {}),
    ...(params.q ? { OR: [{ roomNumber: contains(params.q) }, { property: { name: contains(params.q) } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.room.findMany({
      where,
      include: { property: { select: { id: true, name: true } }, ...roomInclude(on) },
      orderBy: params.sort === "rent" ? { monthlyRent: params.dir } : [{ property: { name: "asc" } }, { roomNumber: "asc" }],
      skip: params.skip,
      take: params.pageSize,
    }),
    db.room.count({ where }),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, stats: roomStats([r]), effectiveStatus: effectiveRoomStatus(r) })),
    total,
  };
}

export async function roomOptions(actor: Actor, propertyId?: string) {
  return db.room.findMany({
    where: { archivedAt: null, property: propertyScope(actor), ...(propertyId ? { propertyId } : {}) },
    select: { id: true, roomNumber: true, propertyId: true, property: { select: { name: true } } },
    orderBy: [{ property: { name: "asc" } }, { roomNumber: "asc" }],
  });
}

export async function createRoom(actor: Actor, propertyId: string, input: RoomInput) {
  assertCan(actor, "properties.write");
  await assertPropertyAccess(actor, propertyId);
  if (await db.room.findUnique({ where: { propertyId_roomNumber: { propertyId, roomNumber: input.roomNumber } } })) {
    throw new ConflictError(`Room ${input.roomNumber} already exists in this property.`);
  }
  const room = await db.room.create({
    data: {
      ...input,
      status: input.status ?? RoomStatus.AVAILABLE,
      propertyId,
      beds: { create: Array.from({ length: input.capacity }, (_, i) => ({ label: `Bed ${i + 1}` })) },
    },
  });
  await audit(actor, { action: "room.created", entityType: "Room", entityId: room.id });
  return room;
}

async function assertRoomAccess(actor: Actor, id: string) {
  const room = await db.room.findFirst({ where: { id, property: propertyScope(actor) }, include: { beds: { orderBy: { label: "asc" } } } });
  if (!room) throw new NotFoundError();
  return room;
}

export async function updateRoom(actor: Actor, id: string, input: RoomInput) {
  assertCan(actor, "properties.write");
  const room = await assertRoomAccess(actor, id);
  await db.$transaction(async (tx) => {
    if (input.capacity > room.beds.length) {
      const labels = new Set(room.beds.map((b) => b.label));
      const toAdd: string[] = [];
      for (let n = 1; toAdd.length < input.capacity - room.beds.length; n++) if (!labels.has(`Bed ${n}`)) toAdd.push(`Bed ${n}`);
      await tx.bed.createMany({ data: toAdd.map((label) => ({ roomId: id, label })) });
    } else if (input.capacity < room.beds.length) {
      const removable = await tx.bed.findMany({
        where: { roomId: id, allocations: { none: {} } },
        orderBy: { label: "desc" },
        take: room.beds.length - input.capacity,
      });
      if (removable.length < room.beds.length - input.capacity) {
        throw new ConflictError("Capacity cannot go below the number of beds with allocation history.");
      }
      await tx.bed.deleteMany({ where: { id: { in: removable.map((b) => b.id) } } });
    }
    await tx.room.update({ where: { id }, data: input });
  });
  await audit(actor, { action: "room.updated", entityType: "Room", entityId: id });
}

export async function setRoomStatus(actor: Actor, id: string, status: RoomStatus) {
  assertCan(actor, "properties.write");
  await assertRoomAccess(actor, id);
  await db.room.update({ where: { id }, data: { status } });
  // "Available" on a room with people in it means "back in use", so the beds decide.
  await syncRoomStatusFromAllocations(id);
  await audit(actor, { action: "room.status_changed", entityType: "Room", entityId: id, metadata: { status } });
}

export async function archiveRoom(actor: Actor, id: string) {
  assertCan(actor, "properties.write");
  await assertRoomAccess(actor, id);
  if ((await liveAllocationCount({ roomId: id })) > 0) throw new ConflictError("This room still has live allocations.");
  await db.room.update({ where: { id }, data: { archivedAt: new Date(), status: RoomStatus.UNAVAILABLE } });
  await audit(actor, { action: "room.archived", entityType: "Room", entityId: id });
}

export async function setBedStatus(actor: Actor, bedId: string, status: BedStatus) {
  assertCan(actor, "properties.write");
  const bed = await db.bed.findFirst({ where: { id: bedId, room: { property: propertyScope(actor) } } });
  if (!bed) throw new NotFoundError();
  if (status === BedStatus.OUT_OF_SERVICE && (await liveAllocationCount({ id: bedId })) > 0) {
    throw new ConflictError("This bed has a live allocation.");
  }
  await db.bed.update({ where: { id: bedId }, data: { status } });
  await audit(actor, { action: "bed.status_changed", entityType: "Bed", entityId: bedId, metadata: { status } });
}

export async function syncRoomStatusFromAllocations(roomId: string, tx: Prisma.TransactionClient = db) {
  const room = await tx.room.findUnique({
    where: { id: roomId },
    include: { beds: { include: { allocations: { where: { status: { in: [...LIVE] } }, select: { status: true } } } } },
  });
  if (!room || room.status === RoomStatus.MAINTENANCE || room.status === RoomStatus.UNAVAILABLE) return;
  const next = effectiveRoomStatus(room);
  if (room.status !== next) await tx.room.update({ where: { id: roomId }, data: { status: next } });
}

export async function availableBeds(actor: Actor, filter: { propertyId?: string; start: Date; end: Date }) {
  assertCan(actor, "allocations.write");
  return db.bed.findMany({
    where: {
      status: BedStatus.IN_SERVICE,
      room: {
        archivedAt: null,
        status: { notIn: [RoomStatus.MAINTENANCE, RoomStatus.UNAVAILABLE] },
        property: { ...propertyScope(actor), archivedAt: null },
        ...(filter.propertyId ? { propertyId: filter.propertyId } : {}),
      },
      allocations: { none: { status: { in: [...LIVE] }, startDate: { lt: filter.end }, endDate: { gt: filter.start } } },
    },
    include: { room: { select: { roomNumber: true, type: true, monthlyRent: true, property: { select: { name: true, depositAmount: true } } } } },
    orderBy: [{ room: { property: { name: "asc" } } }, { room: { roomNumber: "asc" } }, { label: "asc" }],
  });
}

export const canManageProperties = (actor: Actor) => can(actor, "properties.write");

export async function listedPropertyOptions() {
  return db.property.findMany({
    where: { isListed: true, archivedAt: null },
    select: { id: true, name: true, city: true },
    orderBy: { name: "asc" },
  });
}
