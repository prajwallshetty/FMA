import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { addDays, dateOnly, formatDateTime, titleCase, todayIn, zonedDateTime } from "@/lib/format";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { inspectionScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { createMaintenance } from "@/modules/maintenance/service";
import { notify } from "@/modules/notifications/service";
import { assertPropertyAccess } from "@/modules/properties/service";
import { RoomInspectionResult, RoomInspectionStatus, RoomInspectionType, type MaintenanceCategory, type MaintenancePriority } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/** `ok` is null until the item has been looked at, or when it does not apply. */
export type InspectionItem = { label: string; ok: boolean | null; note?: string };

const GENERAL = ["Walls, floor and ceiling", "Windows and blinds", "Heating", "Lights and sockets", "Water and drains", "Furniture"];
export const CHECKLISTS: Record<RoomInspectionType, string[]> = {
  ROUTINE: GENERAL,
  SAFETY: ["Smoke detector present and working", "Escape routes clear", "Fire extinguisher in date", "No unsafe electrical devices", "Doors and locks"],
  CLEANLINESS: ["Floor", "Kitchen", "Bathroom", "Waste separated and taken out", "No mould or damp"],
  BEFORE_MOVE_OUT: [...GENERAL, "Repairs the resident should do", "Keys and items to return explained"],
  FOLLOW_UP: ["Earlier findings resolved"],
};

export const itemsOf = (value: Prisma.JsonValue) => (Array.isArray(value) ? value : []) as unknown as InspectionItem[];

const place = (r: { property: { name: string }; room: { roomNumber: string } | null }) => `${r.property.name}${r.room ? `, room ${r.room.roomNumber}` : ""}`;
const include = { property: { select: { id: true, name: true } }, room: { select: { id: true, roomNumber: true } } } satisfies Prisma.RoomInspectionInclude;
type Located = Prisma.RoomInspectionGetPayload<{ include: typeof include }>;

export async function listInspections(actor: Actor, params: ListParams) {
  assertCan(actor, "checkin.read");
  const status = params.filter("status");
  const known = enumFilter(status, RoomInspectionStatus);
  const type = enumFilter(params.filter("type"), RoomInspectionType);
  const result = enumFilter(params.filter("result"), RoomInspectionResult);
  const propertyId = params.filter("property");
  const where: Prisma.RoomInspectionWhereInput = {
    AND: [
      inspectionScope(actor),
      known ? { status: known } : status === "OVERDUE" ? { status: "SCHEDULED", scheduledFor: { lt: new Date() } } : {},
      type ? { type } : {},
      result ? { result } : {},
      propertyId ? { propertyId } : {},
      params.q ? { OR: [{ property: { name: contains(params.q) } }, { room: { roomNumber: contains(params.q) } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.roomInspection.findMany({ where, include, orderBy: { scheduledFor: params.dir }, skip: params.skip, take: params.pageSize }),
    db.roomInspection.count({ where }),
  ]);
  return { rows, total };
}

export async function getInspection(actor: Actor, id: string) {
  assertCan(actor, "checkin.read");
  const inspection = await db.roomInspection.findFirst({
    where: { AND: [{ id }, inspectionScope(actor)] },
    include: { ...include, createdBy: { select: { name: true } }, completedBy: { select: { name: true } }, maintenance: { select: { id: true, title: true, status: true } }, photos: { orderBy: { createdAt: "asc" } } },
  });
  if (!inspection) throw new NotFoundError();
  return { ...inspection, residents: await residents(inspection) };
}

/** Whoever has the room, or any room for a whole property, on the day. */
async function residents(r: { propertyId: string; roomId: string | null; scheduledFor: Date }) {
  const { timeZone } = await getSettings();
  const day = todayIn(timeZone, r.scheduledFor);
  const stays = await db.roomAllocation.findMany({
    where: { status: { in: ["RESERVED", "ACTIVE"] }, startDate: { lte: day }, endDate: { gte: day }, bed: { room: { propertyId: r.propertyId, ...(r.roomId ? { id: r.roomId } : {}) } } },
    select: { student: { select: { id: true, name: true } } },
    orderBy: { startDate: "asc" },
  });
  return [...new Map(stays.map((s) => [s.student.id, s.student])).values()];
}

async function tellResidents(r: Located, what: "planned" | "moved" | "cancelled" | "tomorrow") {
  const people = await residents(r);
  const when = formatDateTime(r.scheduledFor, (await getSettings()).timeZone);
  const where = r.room ? `your room (${place(r)})` : r.property.name;
  const text = {
    planned: ["An inspection is planned", `We will inspect ${where} on ${when}.`],
    moved: ["Your inspection has moved", `The inspection of ${where} is now on ${when}.`],
    cancelled: ["An inspection is cancelled", `The inspection of ${where} on ${when} will not take place.`],
    tomorrow: ["Inspection tomorrow", `We will inspect ${where} on ${when}.`],
  }[what];
  await notify(
    people.map((p) => ({
      studentId: p.id,
      type: `inspection.${what}`,
      title: text[0],
      body: [text[1], what === "cancelled" ? null : r.message].filter(Boolean).join(" "),
      dedupeKey: `inspection:${what}:${r.id}:${r.scheduledFor.getTime()}`,
    })),
  );
  return people.length;
}

export type InspectionInput = { propertyId: string; roomId?: string; type: RoomInspectionType; scheduledFor: Date; message?: string; checklist: string[]; tell: boolean };

export async function planInspection(actor: Actor, input: InspectionInput) {
  assertCan(actor, "checkin.write");
  await assertPropertyAccess(actor, input.propertyId);
  const roomId = input.roomId || null;
  if (roomId && !(await db.room.count({ where: { id: roomId, propertyId: input.propertyId, archivedAt: null } }))) {
    throw new DomainError("That room is not in this property.", { roomId: "Choose a room in this property." });
  }
  if (input.scheduledFor < new Date(Date.now() - 86_400_000)) throw new DomainError("Choose a date that has not passed.", { scheduledFor: "This date has passed." });
  const labels = input.checklist.length > 0 ? input.checklist : CHECKLISTS[input.type];
  const inspection = await db.$transaction(async (tx) => {
    // Two people planning the same visit at once would otherwise both succeed.
    await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${input.propertyId} FOR UPDATE`;
    if (await tx.roomInspection.count({ where: { propertyId: input.propertyId, roomId, type: input.type, status: "SCHEDULED", scheduledFor: input.scheduledFor } })) {
      throw new ConflictError("This inspection is already planned.");
    }
    const created = await tx.roomInspection.create({
      data: { propertyId: input.propertyId, roomId, type: input.type, scheduledFor: input.scheduledFor, message: input.message || null, checklist: labels.map((label) => ({ label, ok: null })), createdById: actor.userId },
      include,
    });
    await audit(actor, { action: "inspection.planned", entityType: "RoomInspection", entityId: created.id, metadata: { type: input.type } }, tx);
    return created;
  });
  return { inspection, told: input.tell ? await tellResidents(inspection, "planned") : 0 };
}

/** Only an inspection that is still planned can be changed, however many people try at once. */
async function change(actor: Actor, id: string, data: Prisma.RoomInspectionUncheckedUpdateManyInput, action: string, then?: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  assertCan(actor, "checkin.write");
  return db.$transaction(async (tx) => {
    const { count } = await tx.roomInspection.updateMany({ where: { AND: [{ id, status: "SCHEDULED" }, inspectionScope(actor)] }, data });
    if (count === 0) {
      if (await tx.roomInspection.count({ where: { AND: [{ id }, inspectionScope(actor)] } })) throw new ConflictError("This inspection is already finished or cancelled.");
      throw new NotFoundError();
    }
    await then?.(tx);
    await audit(actor, { action, entityType: "RoomInspection", entityId: id }, tx);
    return tx.roomInspection.findUniqueOrThrow({ where: { id }, include });
  });
}

export async function moveInspection(actor: Actor, id: string, scheduledFor: Date) {
  if (scheduledFor < new Date()) throw new DomainError("Choose a time in the future.", { scheduledFor: "This time has passed." });
  return tellResidents(await change(actor, id, { scheduledFor }, "inspection.moved"), "moved");
}

export async function cancelInspection(actor: Actor, id: string) {
  const inspection = await change(actor, id, { status: "CANCELLED" }, "inspection.cancelled");
  // Nobody needs to hear that a visit from the past is off.
  if (inspection.scheduledFor > new Date()) await tellResidents(inspection, "cancelled");
}

export type Finding = { ok: boolean | null; note?: string };

/** The result follows from the checklist, so the two can never contradict each other. */
export async function completeInspection(actor: Actor, id: string, input: { findings: Finding[]; summary?: string; photoStorageKeys: string[] }) {
  const { checklist } = await getInspection(actor, id);
  const items = itemsOf(checklist).map((item, i) => ({ label: item.label, ok: input.findings[i]?.ok ?? null, note: input.findings[i]?.note || undefined }));
  if (items.every((i) => i.ok === null)) throw new DomainError("Mark at least one point as in order or as a problem.");
  const problems = items.filter((i) => i.ok === false);
  if (problems.some((p) => !p.note) && !input.summary) throw new DomainError("Describe what is wrong, in the note or in the summary.", { findings: "Describe the problem." });
  const result = problems.length > 0 ? RoomInspectionResult.ACTION_NEEDED : RoomInspectionResult.PASSED;
  const findings = input.summary || problems.map((p) => `${p.label}: ${p.note}`).join("\n") || null;
  await change(
    actor, id,
    { status: "COMPLETED", result, checklist: items, findings, completedAt: new Date(), completedById: actor.userId },
    "inspection.completed",
    async (tx) => {
      if (input.photoStorageKeys.length > 0) await tx.inspectionPhoto.createMany({ data: input.photoStorageKeys.map((storageKey) => ({ roomInspectionId: id, storageKey })) });
      if (result === "ACTION_NEEDED") await recordEvent("inspection.action_needed", id, tx);
    },
  );
  await processEventsSoon();
  return result;
}

/** At most one repair per inspection. */
export async function openRepair(actor: Actor, id: string, input: { title: string; category: MaintenanceCategory; priority: MaintenancePriority }) {
  assertCan(actor, "checkin.write");
  const inspection = await getInspection(actor, id);
  if (inspection.result !== "ACTION_NEEDED") throw new DomainError("Only an inspection that found a problem can start a repair.");
  return createMaintenance(
    actor,
    { ...input, propertyId: inspection.propertyId, roomId: inspection.roomId ?? undefined, description: `${inspection.findings ?? ""}\n\nFound during the ${titleCase(inspection.type).toLowerCase()} inspection.`.trim() },
    async (tx, requestId) => {
      const { count } = await tx.roomInspection.updateMany({ where: { id, maintenanceRequestId: null }, data: { maintenanceRequestId: requestId } });
      if (count === 0) throw new ConflictError("A repair has already been started from this inspection.");
    },
  );
}

/** Daily: the day before, in case the first message is long forgotten. */
export async function remindInspections(today: Date) {
  const { timeZone } = await getSettings();
  const from = zonedDateTime(`${addDays(today, 1).toISOString().slice(0, 10)}T00:00`, timeZone);
  const to = zonedDateTime(`${addDays(today, 2).toISOString().slice(0, 10)}T00:00`, timeZone);
  const due = await db.roomInspection.findMany({
    // Planned today or later than that means the residents have only just been told.
    where: { status: "SCHEDULED", scheduledFor: { gte: from, lt: to }, createdAt: { lt: zonedDateTime(`${today.toISOString().slice(0, 10)}T00:00`, timeZone) } },
    include,
  });
  let reminded = 0;
  for (const inspection of due) reminded += await tellResidents(inspection, "tomorrow");
  return { inspections: due.length, reminded };
}

/** What a student may see: visits to their own room or the whole building during their stay. */
export async function studentInspections(stay: { startDate: Date; endDate: Date; bed: { roomId: string; room: { propertyId: string } } } | null) {
  if (!stay) return [];
  return db.roomInspection.findMany({
    where: {
      propertyId: stay.bed.room.propertyId,
      OR: [{ roomId: null }, { roomId: stay.bed.roomId }],
      status: "SCHEDULED",
      scheduledFor: { gte: new Date(Math.max(stay.startDate.getTime(), dateOnly(new Date().toISOString()).getTime())), lt: addDays(stay.endDate, 1) },
    },
    select: { id: true, type: true, scheduledFor: true, message: true, room: { select: { roomNumber: true } } },
    orderBy: { scheduledFor: "asc" },
    take: 20,
  });
}
