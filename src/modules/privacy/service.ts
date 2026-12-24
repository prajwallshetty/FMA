import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { getStorage } from "@/lib/integrations/storage";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/permissions/actor";
import { RoleName, type DocumentCategory } from "@/generated/prisma/enums";

// Data protection requests (GDPR articles 15, 17 and 20). Admins only.
// Erasing keeps what tax and tenancy law require: invoices, payments, deposits
// and signed agreements. Everything else that identifies the person goes.
export type Person = "student" | "landlord";

const REMOVABLE: DocumentCategory[] = ["STUDENT_ID", "STUDENT_APPLICATION", "OTHER"];

function assertAdmin(actor: Actor) {
  if (actor.role !== RoleName.ADMIN) throw new ForbiddenError();
}

const files = { where: { deletedAt: null }, select: { title: true, category: true, createdAt: true, versions: { select: { version: true, fileName: true, sha256: true, createdAt: true } } } };
const signatures = { select: { signerName: true, signerEmail: true, status: true, verifiedAt: true, signedAt: true, ipAddress: true, contract: { select: { title: true, reference: true } } } };

/** Everything held about one person, as plain data they can be given. */
export async function exportPersonalData(actor: Actor, person: Person, id: string) {
  assertAdmin(actor);
  const record =
    person === "student"
      ? await db.student.findUnique({
          where: { id },
          include: {
            applications: true,
            allocations: { include: { bed: { select: { label: true, room: { select: { roomNumber: true, property: { select: { name: true } } } } } }, checkIn: true, checkOut: true } },
            agreements: true,
            invoices: true,
            payments: true,
            deposits: true,
            cleaningTasks: true,
            maintenance: { select: { title: true, description: true, category: true, status: true, createdAt: true } },
            messages: { select: { channel: true, toAddress: true, body: true, status: true, createdAt: true } },
            notifications: { select: { channel: true, title: true, body: true, createdAt: true } },
            staffNotes: { select: { body: true, createdAt: true } },
            documents: files,
            signatures,
          },
        })
      : await db.landlord.findUnique({
          where: { id },
          include: {
            properties: { select: { name: true, addressLine1: true, postcode: true, city: true } },
            contracts: { select: { title: true, reference: true, status: true, createdAt: true } },
            notifications: { select: { channel: true, title: true, body: true, createdAt: true } },
            documents: files,
            signatures,
          },
        });
  if (!record) throw new NotFoundError();
  const activity = await db.auditLog.findMany({
    where: { accessToken: person === "student" ? { studentId: id } : { landlordId: id } },
    select: { action: true, ipAddress: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  await audit(actor, { action: `${person}.data_exported`, entityType: person === "student" ? "Student" : "Landlord", entityId: id });
  return { exportedAt: new Date().toISOString(), type: person, record, portalActivity: activity };
}

/** Why this person's data cannot be erased yet. Empty when it can. */
export async function erasureBlockers(person: Person, id: string): Promise<string[]> {
  const openContract = { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] as ("SENT" | "VIEWED" | "PARTIALLY_SIGNED")[] };
  if (person === "landlord") {
    const [properties, contracts] = await Promise.all([
      db.property.count({ where: { landlordId: id, archivedAt: null } }),
      db.contract.count({ where: { landlordId: id, status: openContract } }),
    ]);
    return [properties ? "still has properties" : "", contracts ? "has an agreement waiting for signature" : ""].filter(Boolean);
  }
  const [stays, invoices, deposits, contracts, applications] = await Promise.all([
    db.roomAllocation.count({ where: { studentId: id, status: { in: ["RESERVED", "ACTIVE"] } } }),
    db.invoice.count({ where: { studentId: id, status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } } }),
    db.deposit.count({ where: { studentId: id, status: "HELD" } }),
    db.contract.count({ where: { studentId: id, status: openContract } }),
    db.studentApplication.count({ where: { studentId: id, status: { in: ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED", "APPROVED"] } } }),
  ]);
  return [
    stays ? "has a current or booked stay" : "",
    invoices ? "has unpaid invoices" : "",
    deposits ? "has a deposit that is not settled" : "",
    contracts ? "has an agreement waiting for signature" : "",
    applications ? "has an open application" : "",
  ].filter(Boolean);
}

export async function erasePersonalData(actor: Actor, person: Person, id: string) {
  assertAdmin(actor);
  await erase(actor, person, id);
}

/**
 * GDPR article 18: the data stays, but nothing is done with it. Messages,
 * automations and automatic erasure stop. The person keeps their private link.
 */
export async function setProcessingRestriction(actor: Actor, studentId: string, restricted: boolean) {
  assertAdmin(actor);
  const { count } = await db.student.updateMany({ where: { id: studentId, erasedAt: null }, data: { processingRestrictedAt: restricted ? new Date() : null } });
  if (count === 0) throw new NotFoundError();
  // Messages already waiting would otherwise still go out.
  if (restricted) await db.messageLog.updateMany({ where: { studentId, status: "QUEUED" }, data: { status: "SKIPPED", error: "Processing of this person's data is restricted." } });
  if (restricted) await db.notification.updateMany({ where: { studentId, channel: "EMAIL", status: "PENDING" }, data: { status: "SKIPPED" } });
  await audit(actor, { action: restricted ? "student.processing_restricted" : "student.restriction_lifted", entityType: "Student", entityId: studentId });
}

/** Without a permission check: for erasePersonalData and the retention job only. */
export async function erase(actor: Actor | "system", person: Person, id: string) {
  const record = person === "student" ? await db.student.findUnique({ where: { id } }) : await db.landlord.findUnique({ where: { id } });
  if (!record) throw new NotFoundError();
  if (record.erasedAt) throw new ConflictError("This person's data has already been erased.");
  const blockers = await erasureBlockers(person, id);
  if (blockers.length) throw new ConflictError(`Personal data cannot be erased yet: this person ${blockers.join(", ")}.`);

  const owner = person === "student" ? { studentId: id } : { landlordId: id };
  const name = `Former ${person} ${id.slice(-6)}`;
  const email = `erased-${id}@erased.invalid`;
  const documents = await db.document.findMany({
    where: { ...owner, contractId: null, invoiceId: null, paymentId: null, category: { in: REMOVABLE } },
    select: { id: true, versions: { select: { storageKey: true } } },
  });
  const keys = documents.flatMap((d) => d.versions.map((v) => v.storageKey));
  const cleared = { phone: null, addressLine: null, city: null, postcode: null, country: null, notes: null, erasedAt: new Date() };

  await db.$transaction(async (tx) => {
    // Portal entries in the audit log carry the person's email address.
    await tx.auditLog.updateMany({ where: { OR: [{ accessToken: owner }, { actorLabel: { in: [record.email] }, actorId: null }] }, data: { actorLabel: name, ipAddress: null } });
    await tx.accessToken.deleteMany({ where: owner });
    await tx.notification.deleteMany({ where: owner });
    await tx.document.deleteMany({ where: { id: { in: documents.map((d) => d.id) } } });
    if (person === "student") {
      await tx.automationRun.updateMany({ where: owner, data: { subject: null, steps: [] } });
      await tx.studentNote.deleteMany({ where: owner });
      await tx.messageLog.updateMany({ where: owner, data: { body: "Erased", toAddress: null, error: null } });
      await tx.studentApplication.updateMany({ where: owner, data: { message: null, infoRequest: null, decisionNote: null, preferredLocation: null } });
      await tx.student.update({
        where: { id },
        data: {
          ...cleared, name, email, whatsappOptIn: false, whatsappOptInAt: null, dateOfBirth: null, nationality: null, institution: null, courseOfStudy: null,
          studentNumber: null, emergencyName: null, emergencyPhone: null, emergencyRelation: null, photoKey: null,
        },
      });
    } else {
      await tx.landlord.update({
        where: { id },
        data: { ...cleared, contactName: name, email, companyName: null, taxNumber: null, bankName: null, bankAccountHolder: null, bankIban: null, bankBic: null, paymentNotes: null, archivedAt: new Date() },
      });
    }
    await audit(actor, { action: `${person}.data_erased`, entityType: person === "student" ? "Student" : "Landlord", entityId: id, metadata: { files: keys.length } }, tx);
  });

  // The records are gone by now. A file that cannot be removed is logged so it can be removed by hand.
  if ("photoKey" in record && record.photoKey) keys.push(record.photoKey);
  for (const key of keys) await getStorage().delete(key).catch((error) => logger.error("Erased file could not be deleted", { key, error }));
}
