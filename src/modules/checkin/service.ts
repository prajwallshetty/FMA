import "server-only";
import { randomUUID } from "node:crypto";
import { audit, auditStudent } from "@/lib/audit";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatMoney, titleCase, todayIn } from "@/lib/format";
import { getStorage } from "@/lib/integrations/storage";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { allocationScope, checkInScope, checkOutScope } from "@/lib/permissions/scope";
import { renderInspectionDocument } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { syncRoomStatusFromAllocations } from "@/modules/properties/service";
import { notify } from "@/modules/notifications/service";
import { nextNumber } from "@/modules/rent/numbering";
import { depositOutcome } from "@/modules/rent/status";
import { DepositStatus, DocumentCategory, RoomStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type InventoryItem = { item: string; condition: string; quantity: number; notes?: string };

const LIST_SIZE = 50;

/** `q` narrows every list by student, property or room. `stay` is the one being worked on, wherever it is in the lists. */
export async function listCheckInsAndOuts(actor: Actor, { q = "", stay }: { q?: string; stay?: string } = {}) {
  assertCan(actor, "checkin.read");
  const found = q.trim() ? { contains: q.trim(), mode: "insensitive" as const } : null;
  const search: Prisma.RoomAllocationWhereInput = found
    ? { OR: [{ student: { name: found } }, { bed: { room: { OR: [{ roomNumber: found }, { property: { name: found } }] } } }] }
    : {};
  const past = found ? { OR: [{ student: { name: found } }, { room: { roomNumber: found } }, { property: { name: found } }] } : {};
  const arriving: Prisma.RoomAllocationWhereInput = { AND: [allocationScope(actor), { status: { in: ["RESERVED", "ACTIVE"] }, checkIn: null }] };
  // A stay that ran past its end date is closed by the nightly job but still needs its inspection.
  const leaving: Prisma.RoomAllocationWhereInput = { AND: [allocationScope(actor), { checkOut: null }, { OR: [{ status: "ACTIVE" }, { status: "ENDED", checkIn: { isNot: null } }] }] };
  const arrivingInclude = {
    student: { select: { id: true, name: true } },
    bed: { include: { room: { include: { property: { select: { id: true, name: true } } } } } },
    agreement: { include: { deposit: true, contracts: { orderBy: { createdAt: "desc" }, take: 1 } } },
  } satisfies Prisma.RoomAllocationInclude;
  const leavingInclude = {
    student: { select: { id: true, name: true } },
    bed: { include: { room: { include: { property: { select: { id: true, name: true } } } } } },
    agreement: { include: { deposit: true } },
    checkIn: { select: { inventory: true, checkInDate: true } },
  } satisfies Prisma.RoomAllocationInclude;
  const [checkIns, checkOuts, readyForCheckIn, readyForCheckOut, checkInCount, checkOutCount, chosenArrival, chosenDeparture] = await Promise.all([
    db.checkIn.findMany({
      where: { AND: [checkInScope(actor), past] },
      include: {
        student: { select: { id: true, name: true } },
        property: { select: { id: true, name: true } },
        room: { select: { roomNumber: true } },
        bed: { select: { label: true } },
        photos: true,
      },
      orderBy: { checkInDate: "desc" },
      take: LIST_SIZE,
    }),
    db.checkOut.findMany({
      where: { AND: [checkOutScope(actor), past] },
      include: {
        student: { select: { id: true, name: true } },
        property: { select: { id: true, name: true } },
        room: { select: { roomNumber: true } },
        bed: { select: { label: true } },
        photos: true,
      },
      orderBy: { checkOutDate: "desc" },
      take: LIST_SIZE,
    }),
    db.roomAllocation.findMany({ where: { AND: [arriving, search] }, include: arrivingInclude, orderBy: { startDate: "asc" }, take: LIST_SIZE }),
    db.roomAllocation.findMany({ where: { AND: [leaving, search] }, include: leavingInclude, orderBy: { endDate: "asc" }, take: LIST_SIZE }),
    db.roomAllocation.count({ where: { AND: [arriving, search] } }),
    db.roomAllocation.count({ where: { AND: [leaving, search] } }),
    stay ? db.roomAllocation.findFirst({ where: { AND: [arriving, { id: stay }] }, include: arrivingInclude }) : null,
    stay ? db.roomAllocation.findFirst({ where: { AND: [leaving, { id: stay }] }, include: leavingInclude }) : null,
  ]);
  return { checkIns, checkOuts, readyForCheckIn, readyForCheckOut, checkInCount, checkOutCount, chosenArrival, chosenDeparture };
}

/** Checked before any photo is stored, so a refused request leaves no files behind. */
export async function assertCanInspect(actor: Actor, allocationId: string) {
  assertCan(actor, "checkin.write");
  if (!(await db.roomAllocation.count({ where: { AND: [{ id: allocationId }, allocationScope(actor)] } }))) throw new NotFoundError();
}

const lockAllocation = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT "id" FROM "RoomAllocation" WHERE "id" = ${id} FOR UPDATE`;

export async function createCheckIn(
  actor: Actor,
  input: {
    allocationId: string;
    checkInDate: Date;
    roomCondition: string;
    inventory: InventoryItem[];
    depositConfirmed: boolean;
    signedDocsVerified: boolean;
    notes?: string;
    photoStorageKeys?: string[];
  },
) {
  assertCan(actor, "checkin.write");
  const allocation = await db.roomAllocation.findFirst({
    where: { AND: [{ id: input.allocationId }, allocationScope(actor)] },
    include: {
      student: { select: { name: true, email: true } },
      bed: { include: { room: { include: { property: { select: { name: true } } } } } },
      agreement: { include: { deposit: true, contracts: { where: { status: "SIGNED" }, select: { id: true }, take: 1 } } },
      checkIn: true,
    },
  });
  if (!allocation) throw new NotFoundError();
  if (allocation.checkIn) throw new ConflictError("Check-in has already been recorded for this allocation.");
  if (allocation.status !== "RESERVED" && allocation.status !== "ACTIVE") {
    throw new ConflictError("Only reserved or active allocations can be checked in.");
  }
  if (input.signedDocsVerified && !allocation.agreement?.contracts.length) {
    throw new DomainError("The agreement for this stay is not signed by everyone yet, so it cannot be marked as verified.", { signedDocsVerified: "Not signed yet." });
  }

  const settings = await getSettings();
  const id = randomUUID();
  const checkInPdf = await renderInspectionDocument({
    organization: settings.organizationName,
    heading: "Check-in Inspection & Inventory Form",
    reference: `CI-${id.slice(-8).toUpperCase()}`,
    rows: [
      ["Student", `${allocation.student.name} (${allocation.student.email})`],
      ["Property", allocation.bed.room.property.name],
      ["Room & Bed", `Room ${allocation.bed.room.roomNumber}, ${allocation.bed.label}`],
      ["Check-in Date", formatDate(input.checkInDate)],
      ["Room Condition", input.roomCondition],
      ["Deposit Confirmed", input.depositConfirmed ? "Yes" : "No"],
      ["Signed Docs Verified", input.signedDocsVerified ? "Yes" : "No"],
    ],
    inventory: input.inventory,
    notes: input.notes,
  });
  const checkInKey = `inspections/checkin-${id}.pdf`;
  await getStorage().put(checkInKey, checkInPdf, "application/pdf");

  const checkIn = await db.$transaction(async (tx) => {
    await lockAllocation(tx, allocation.id);
    if (await tx.checkIn.findUnique({ where: { allocationId: allocation.id } })) throw new ConflictError("Check-in has already been recorded for this allocation.");
    const created = await tx.checkIn.create({
      data: {
        id,
        allocationId: allocation.id,
        studentId: allocation.studentId,
        propertyId: allocation.bed.room.propertyId,
        roomId: allocation.bed.roomId,
        bedId: allocation.bedId,
        checkInDate: input.checkInDate,
        roomCondition: input.roomCondition,
        inventory: input.inventory as unknown as Prisma.InputJsonValue,
        depositConfirmed: input.depositConfirmed,
        signedDocsVerified: input.signedDocsVerified,
        notes: input.notes,
        conductedById: actor.userId,
        photos: { create: (input.photoStorageKeys ?? []).map((storageKey) => ({ storageKey, caption: "Check-in inspection" })) },
      },
    });
    await tx.roomAllocation.update({ where: { id: allocation.id }, data: { status: "ACTIVE" } });
    await tx.student.update({ where: { id: allocation.studentId }, data: { status: "ACTIVE" } });
    if (allocation.applicationId) {
      await tx.studentApplication.update({ where: { id: allocation.applicationId }, data: { status: "ACTIVE" } });
    }
    if (input.depositConfirmed && allocation.agreement?.deposit && allocation.agreement.deposit.status === DepositStatus.PENDING) {
      await tx.deposit.update({
        where: { id: allocation.agreement.deposit.id },
        data: { amountPaid: allocation.agreement.deposit.amount, status: DepositStatus.HELD, paidAt: new Date() },
      });
    }
    await syncRoomStatusFromAllocations(allocation.bed.roomId, tx);
    await tx.document.create({
      data: {
        title: `Check-in Inspection Form (${allocation.student.name})`,
        category: DocumentCategory.CHECK_IN_FORM,
        studentId: allocation.studentId,
        propertyId: allocation.bed.room.propertyId,
        versions: {
          create: {
            version: 1,
            storageKey: checkInKey,
            fileName: `checkin-${id.slice(-8)}.pdf`,
            mimeType: "application/pdf",
            sizeBytes: checkInPdf.length,
            sha256: sha256(checkInPdf),
          },
        },
      },
    });
    await audit(actor, { action: "checkin.completed", entityType: "CheckIn", entityId: created.id, metadata: { allocationId: allocation.id } }, tx);
    await recordEvent("checkin.completed", allocation.id, tx);
    return created;
  });

  await notify({
    studentId: allocation.studentId,
    type: "checkin.completed",
    title: "Check-in completed",
    body: "Your room check-in inspection has been recorded. Please review and acknowledge the inventory in your student portal.",
    dedupeKey: `checkin:${checkIn.id}`,
  });
  await processEventsSoon();

  return checkIn;
}

export async function acknowledgeCheckIn(studentId: string, checkInId: string, note?: string) {
  const checkIn = await db.checkIn.findFirst({ where: { id: checkInId, studentId } });
  if (!checkIn) throw new NotFoundError();
  await db.checkIn.update({
    where: { id: checkInId },
    data: { acknowledgedByStudent: true, acknowledgedAt: new Date(), acknowledgementNote: note },
  });
  await auditStudent(studentId, { action: "checkin.acknowledged", entityType: "CheckIn", entityId: checkInId });
}

export async function createCheckOut(
  actor: Actor,
  input: {
    allocationId: string;
    checkOutDate: Date;
    roomInspection: string;
    inventoryVerification: InventoryItem[];
    damages?: string;
    damageCost: number;
    cleaningVerified: boolean;
    cleaningNotes?: string;
    depositDeductions: number;
    roomStatusAfter: RoomStatus;
    settlementNotes?: string;
    refundReference?: string;
    /** Bill the part of the damage cost that the deposit does not cover. */
    invoiceRemainder?: boolean;
    photoStorageKeys?: string[];
  },
) {
  assertCan(actor, "checkin.write");
  const allocation = await db.roomAllocation.findFirst({
    where: { AND: [{ id: input.allocationId }, allocationScope(actor)] },
    include: {
      student: { select: { name: true, email: true } },
      bed: { include: { room: { include: { property: { select: { name: true } } } } } },
      agreement: { include: { deposit: true } },
      checkIn: { select: { checkInDate: true } },
      checkOut: true,
    },
  });
  if (!allocation) throw new NotFoundError();
  if (allocation.checkOut) throw new ConflictError("Check-out has already been recorded for this allocation.");
  if (allocation.status !== "ACTIVE" && allocation.status !== "ENDED") {
    throw new ConflictError("Only active or ended allocations can be checked out.");
  }

  if (allocation.checkIn && input.checkOutDate < allocation.checkIn.checkInDate) {
    throw new DomainError("The check-out date is before the check-in date.", { checkOutDate: `Checked in on ${formatDate(allocation.checkIn.checkInDate)}.` });
  }

  const settings = await getSettings();
  const deposit = allocation.agreement?.deposit;
  const settledBefore = Boolean(deposit && deposit.status !== DepositStatus.PENDING && deposit.status !== DepositStatus.HELD);
  if (settledBefore && input.depositDeductions > 0) {
    throw new DomainError("This deposit has already been settled, so nothing more can be deducted from it.", { depositDeductions: "Already settled." });
  }
  // Only money actually received can be kept or returned.
  const held = deposit && !settledBefore ? deposit.amountPaid : 0;
  if (input.depositDeductions > held) {
    throw new DomainError("Deductions cannot be more than the deposit that is held.", { depositDeductions: `Held: ${formatMoney(held, settings.currency)}.` });
  }
  const refundAmount = held - input.depositDeductions;
  const remainder = input.invoiceRemainder ? Math.max(input.damageCost - input.depositDeductions, 0) : 0;
  const invoiceNumber = remainder > 0 ? await nextNumber("invoice") : null;
  const today = todayIn(settings.timeZone);
  const id = randomUUID();
  const checkOutPdf = await renderInspectionDocument({
    organization: settings.organizationName,
    heading: "Check-out & Deposit Settlement Statement",
    reference: `CO-${id.slice(-8).toUpperCase()}`,
    rows: [
      ["Student", `${allocation.student.name} (${allocation.student.email})`],
      ["Property", allocation.bed.room.property.name],
      ["Room & Bed", `Room ${allocation.bed.room.roomNumber}, ${allocation.bed.label}`],
      ["Check-out Date", formatDate(input.checkOutDate)],
      ["Room Inspection", input.roomInspection],
      ["Cleaning Verified", input.cleaningVerified ? "Verified Satisfactory" : "Not Verified"],
      ["Damages", input.damages || "None reported"],
      ["Damage Cost", formatMoney(input.damageCost, settings.currency)],
      ["Deposit Held", formatMoney(held, settings.currency)],
      ["Deposit Deductions", formatMoney(input.depositDeductions, settings.currency)],
      ["Deposit To Be Refunded", formatMoney(refundAmount, settings.currency)],
      ...(invoiceNumber ? [["Invoiced Separately", `${formatMoney(remainder, settings.currency)} (${invoiceNumber})`] as [string, string]] : []),
      ["Room Status After", titleCase(input.roomStatusAfter)],
    ],
    inventory: input.inventoryVerification,
    notes: [input.cleaningNotes, input.settlementNotes].filter(Boolean).join("\n"),
  });
  const checkOutKey = `inspections/checkout-${id}.pdf`;
  await getStorage().put(checkOutKey, checkOutPdf, "application/pdf");

  const checkOut = await db.$transaction(async (tx) => {
    await lockAllocation(tx, allocation.id);
    if (await tx.checkOut.findUnique({ where: { allocationId: allocation.id } })) throw new ConflictError("Check-out has already been recorded for this allocation.");
    const created = await tx.checkOut.create({
      data: {
        id,
        allocationId: allocation.id,
        studentId: allocation.studentId,
        propertyId: allocation.bed.room.propertyId,
        roomId: allocation.bed.roomId,
        bedId: allocation.bedId,
        checkOutDate: input.checkOutDate,
        roomInspection: input.roomInspection,
        inventoryVerification: input.inventoryVerification as unknown as Prisma.InputJsonValue,
        damages: input.damages,
        damageCost: input.damageCost,
        cleaningVerified: input.cleaningVerified,
        cleaningNotes: input.cleaningNotes,
        depositDeductions: input.depositDeductions,
        refundAmount,
        settlementNotes: input.settlementNotes,
        roomStatusAfter: input.roomStatusAfter,
        completedAt: new Date(),
        conductedById: actor.userId,
        photos: { create: (input.photoStorageKeys ?? []).map((storageKey) => ({ storageKey, caption: "Check-out inspection" })) },
      },
    });

    await tx.roomAllocation.update({
      where: { id: allocation.id },
      // A stay that already ended keeps its end date; extending it could collide with the next one.
      data: { status: "ENDED", ...(allocation.status === "ACTIVE" && input.checkOutDate > allocation.startDate ? { endDate: input.checkOutDate } : {}) },
    });

    if (allocation.agreement) {
      await tx.rentalAgreement.update({ where: { id: allocation.agreement.id }, data: { status: "ENDED" } });
      await tx.rentSchedule.updateMany({ where: { rentalAgreementId: allocation.agreement.id }, data: { isActive: false } });
    }

    if (deposit && !settledBefore) {
      const { count } = await tx.deposit.updateMany({
        where: { id: deposit.id, status: deposit.status, amountPaid: deposit.amountPaid },
        data: {
          deductions: input.depositDeductions,
          refundedAmount: refundAmount,
          status: depositOutcome(held, input.depositDeductions),
          settledAt: new Date(),
          deductionNotes: input.damages || input.settlementNotes,
          refundReference: input.refundReference,
        },
      });
      if (count === 0) throw new ConflictError("The deposit has just been changed by someone else. Reload the page and try again.");
    }
    if (invoiceNumber) {
      await tx.invoice.create({
        data: {
          number: invoiceNumber,
          studentId: allocation.studentId,
          propertyId: allocation.bed.room.propertyId,
          description: `Damage charges - ${allocation.bed.room.property.name}, Room ${allocation.bed.room.roomNumber}`,
          periodStart: input.checkOutDate,
          periodEnd: input.checkOutDate,
          issueDate: today,
          dueDate: addDays(today, 14),
          amount: remainder,
          currency: settings.currency,
        },
      });
    }

    const otherLive = await tx.roomAllocation.count({
      where: { studentId: allocation.studentId, id: { not: allocation.id }, status: { in: ["RESERVED", "ACTIVE"] } },
    });
    if (otherLive === 0) await tx.student.update({ where: { id: allocation.studentId }, data: { status: "FORMER" } });

    // Automatically update room status after checkout and inspection.
    if (input.roomStatusAfter === RoomStatus.MAINTENANCE || input.roomStatusAfter === RoomStatus.UNAVAILABLE) {
      await tx.room.update({ where: { id: allocation.bed.roomId }, data: { status: input.roomStatusAfter } });
    } else {
      await tx.room.update({ where: { id: allocation.bed.roomId }, data: { status: RoomStatus.AVAILABLE } });
      await syncRoomStatusFromAllocations(allocation.bed.roomId, tx);
    }

    await tx.document.create({
      data: {
        title: `Check-out & Deposit Settlement (${allocation.student.name})`,
        category: DocumentCategory.CHECK_OUT_FORM,
        studentId: allocation.studentId,
        propertyId: allocation.bed.room.propertyId,
        versions: {
          create: {
            version: 1,
            storageKey: checkOutKey,
            fileName: `checkout-${id.slice(-8)}.pdf`,
            mimeType: "application/pdf",
            sizeBytes: checkOutPdf.length,
            sha256: sha256(checkOutPdf),
          },
        },
      },
    });
    await audit(actor, { action: "checkout.completed", entityType: "CheckOut", entityId: created.id, metadata: { refundAmount, deductions: input.depositDeductions } }, tx);
    await recordEvent("checkout.completed", allocation.id, tx);
    return created;
  });

  await notify({
    studentId: allocation.studentId,
    type: "checkout.completed",
    title: "Check-out & deposit settlement completed",
    body: `Your check-out inspection is complete. Deposit to be refunded: ${formatMoney(refundAmount, settings.currency)}.${invoiceNumber ? ` Damage costs of ${formatMoney(remainder, settings.currency)} are on invoice ${invoiceNumber}.` : ""}`,
    dedupeKey: `checkout:${checkOut.id}`,
  });
  await processEventsSoon();

  return checkOut;
}
