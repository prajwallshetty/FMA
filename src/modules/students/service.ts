import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { normalizePhone } from "@/lib/phone";
import { whatsappConfig } from "@/modules/messaging/service";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { generateAccessLink } from "@/modules/access/service";
import { AccessSubjectType } from "@/generated/prisma/enums";

export type StudentProfileInput = {
  dateOfBirth?: Date;
  nationality?: string;
  addressLine?: string;
  city?: string;
  postcode?: string;
  country?: string;
  institution?: string;
  courseOfStudy?: string;
  studentNumber?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  emergencyRelation?: string;
  notes?: string;
};

export async function getStudent(actor: Actor, id: string) {
  assertCan(actor, "students.read");
  const student = await db.student.findFirst({
    where: { AND: [{ id }, studentScope(actor)] },
    include: {
      applications: { include: { property: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      allocations: {
        include: {
          bed: { include: { room: { include: { property: { select: { name: true } } } } } },
          agreement: { include: { contracts: { orderBy: { createdAt: "desc" } }, deposit: true } },
          checkIn: true,
          checkOut: true,
        },
        orderBy: { startDate: "desc" },
      },
      invoices: { orderBy: { dueDate: "desc" }, take: 20 },
      payments: { orderBy: { paidAt: "desc" }, take: 20 },
      deposits: { orderBy: { createdAt: "desc" } },
      cleaningTasks: { include: { property: { select: { name: true } }, room: { select: { roomNumber: true } } }, orderBy: { scheduledFor: "desc" }, take: 10 },
      documents: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
      accessTokens: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  if (!student) throw new NotFoundError();
  return student;
}

export async function createStudent(actor: Actor, input: { name: string; email: string; phone?: string } & StudentProfileInput) {
  assertCan(actor, "students.write");
  const email = input.email.trim().toLowerCase();
  if (await db.student.findUnique({ where: { email } })) {
    throw new ConflictError("A student with that email address already exists.");
  }
  const student = await db.student.create({ data: { ...input, email, phone: await checkedPhone(input.phone) } });
  await audit(actor, { action: "student.created", entityType: "Student", entityId: student.id });
  const link = await generateAccessLink(actor, { subjectType: AccessSubjectType.STUDENT, subjectId: student.id, sendEmail: true });
  return { ...student, link };
}

export async function updateStudent(actor: Actor, id: string, input: { name?: string; phone?: string; whatsappOptIn?: boolean } & StudentProfileInput) {
  assertCan(actor, "students.write");
  const student = await db.student.findFirst({ where: { AND: [{ id }, studentScope(actor)] } });
  if (!student) throw new NotFoundError();
  const contact = await contactChange(student, input);
  await db.student.update({ where: { id }, data: { ...input, ...contact.data } });
  if (contact.consent) await audit(actor, { action: contact.consent, entityType: "Student", entityId: id });
  await audit(actor, { action: "student.updated", entityType: "Student", entityId: id });
}

// High enough for every student of a large agency: a shorter list would hide people without saying so.
export const OPTION_LIMIT = 10_000;

export async function studentOptions(actor: Actor) {
  return db.student.findMany({
    where: { AND: [studentScope(actor), { erasedAt: null }] },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
    take: OPTION_LIMIT,
  });
}

// Phone numbers are stored in international form so WhatsApp can use them.
// Empty is fine; something that is not a number is rejected with a reason.
export async function checkedPhone(raw: string | null | undefined) {
  if (!raw?.trim()) return null;
  const result = normalizePhone(raw, (await whatsappConfig()).defaultCountryCode);
  if (!result.ok) throw new DomainError(result.reason, { phone: result.reason });
  return result.e164;
}

/** Phone and WhatsApp consent, for staff and portal edits alike. Consent is dated when given and cleared when withdrawn. */
export async function contactChange(before: { whatsappOptIn: boolean; whatsappOptInAt: Date | null }, input: { phone?: string; whatsappOptIn?: boolean }) {
  const phone = await checkedPhone(input.phone);
  if (input.whatsappOptIn && !phone) throw new DomainError("Add a valid phone number before turning on WhatsApp.", { phone: "A phone number is needed for WhatsApp." });
  const changed = input.whatsappOptIn !== undefined && input.whatsappOptIn !== before.whatsappOptIn;
  return {
    data: { phone, ...(changed ? { whatsappOptIn: input.whatsappOptIn, whatsappOptInAt: input.whatsappOptIn ? new Date() : null } : {}) },
    consent: changed ? (input.whatsappOptIn ? "student.whatsapp_consent_given" : "student.whatsapp_consent_withdrawn") : null,
  };
}

export async function addStudentNote(actor: Actor, studentId: string, body: string) {
  assertCan(actor, "students.write");
  await requireStudent(actor, studentId);
  await db.studentNote.create({ data: { studentId, authorId: actor.userId, body } });
  await audit(actor, { action: "student.note_added", entityType: "Student", entityId: studentId });
}

/** The photo is private: /api/photos/student/<id> checks again who is asking. */
export async function setStudentPhoto(actor: Actor, studentId: string, file: FormDataEntryValue | null) {
  assertCan(actor, "students.write");
  await requireStudent(actor, studentId);
  const stored = await storeUpload(file, `students/${studentId}/photo`, IMAGE_TYPES, actor.userId, "photo");
  await db.student.update({ where: { id: studentId }, data: { photoKey: stored.storageKey } });
  await audit(actor, { action: "student.photo_updated", entityType: "Student", entityId: studentId });
}

async function requireStudent(actor: Actor, id: string) {
  if (!(await db.student.count({ where: { AND: [{ id }, studentScope(actor)] } }))) throw new NotFoundError();
}
