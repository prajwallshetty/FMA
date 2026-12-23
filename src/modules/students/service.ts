import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { normalizePhone } from "@/lib/phone";
import { whatsappConfig } from "@/modules/messaging/service";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { createInvitationRecord, deliverInvitation } from "@/modules/invitations/service";
import { createUserWithRole } from "@/modules/users/service";
import { RoleName, StudentStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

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
};

export async function listStudents(actor: Actor, params: ListParams) {
  assertCan(actor, "students.read");
  const status = enumFilter(params.filter("status"), StudentStatus);
  const where: Prisma.StudentWhereInput = {
    AND: [
      studentScope(actor),
      status ? { status } : {},
      params.q
        ? { OR: [{ user: { name: contains(params.q) } }, { user: { email: contains(params.q) } }, { institution: contains(params.q) }] }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.student.findMany({
      where,
      include: { user: { select: { name: true, email: true, phone: true } } },
      orderBy: params.sort === "name" ? { user: { name: params.dir } } : { createdAt: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.student.count({ where }),
  ]);
  return { rows, total };
}

export async function getStudent(actor: Actor, id: string) {
  assertCan(actor, "students.read");
  const student = await db.student.findFirst({
    where: { AND: [{ id }, studentScope(actor)] },
    include: {
      user: { select: { name: true, email: true, phone: true, whatsappOptIn: true } },
      applications: { include: { property: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      allocations: {
        include: { bed: { include: { room: { include: { property: { select: { name: true } } } } } }, agreement: { include: { contracts: { orderBy: { createdAt: "desc" } } } } },
        orderBy: { startDate: "desc" },
      },
      invoices: { orderBy: { dueDate: "desc" }, take: 12 },
      payments: { orderBy: { paidAt: "desc" }, take: 12 },
      documents: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!student) throw new NotFoundError();
  return student;
}

export async function createStudent(actor: Actor, input: { name: string; email: string; phone?: string } & StudentProfileInput) {
  assertCan(actor, "students.write");
  const { name, email, phone: rawPhone, ...profile } = input;
  const phone = await checkedPhone(rawPhone);
  const { student, invite } = await db.$transaction(async (tx) => {
    const user = await createUserWithRole({ name, email, phone, role: RoleName.STUDENT }, tx);
    const student = await tx.student.create({ data: { ...profile, userId: user.id } });
    const invite = await createInvitationRecord(tx, { userId: user.id, email: user.email, role: RoleName.STUDENT, invitedById: actor.userId });
    return { student, invite };
  });
  await audit(actor, { action: "student.created", entityType: "Student", entityId: student.id });
  return { ...student, delivery: await deliverInvitation(invite.invitationId, invite.token) };
}

export async function updateStudent(actor: Actor, id: string, input: { name?: string; phone?: string; whatsappOptIn?: boolean } & StudentProfileInput) {
  const isSelf = actor.studentId === id;
  if (!isSelf) assertCan(actor, "students.write");
  const student = await db.student.findFirst({ where: { AND: [{ id }, studentScope(actor)] } });
  if (!student) throw isSelf ? new ForbiddenError() : new NotFoundError();
  const { name, phone: rawPhone, whatsappOptIn, ...profile } = input;
  const phone = await checkedPhone(rawPhone);
  if (whatsappOptIn && !phone) throw new DomainError("Add a valid phone number before turning on WhatsApp.", { phone: "A phone number is needed for WhatsApp." });
  const before = await db.user.findUniqueOrThrow({ where: { id: student.userId }, select: { whatsappOptIn: true } });
  // Consent is recorded when it is given and cleared when it is withdrawn.
  const consent = whatsappOptIn === undefined || whatsappOptIn === before.whatsappOptIn ? {} : { whatsappOptIn, whatsappOptInAt: whatsappOptIn ? new Date() : null };
  await db.$transaction([
    db.student.update({ where: { id }, data: profile }),
    db.user.update({ where: { id: student.userId }, data: { name, phone, ...consent } }),
  ]);
  if (Object.keys(consent).length > 0) await audit(actor, { action: whatsappOptIn ? "student.whatsapp_consent_given" : "student.whatsapp_consent_withdrawn", entityType: "Student", entityId: id });
  await audit(actor, { action: "student.updated", entityType: "Student", entityId: id });
}

export async function getOwnStudent(actor: Actor) {
  if (!actor.studentId) throw new NotFoundError();
  return db.student.findUniqueOrThrow({
    where: { id: actor.studentId },
    include: { user: { select: { name: true, email: true, phone: true, whatsappOptIn: true } } },
  });
}

export async function studentOptions(actor: Actor) {
  return db.student.findMany({
    where: studentScope(actor),
    select: { id: true, user: { select: { name: true, email: true } } },
    orderBy: { user: { name: "asc" } },
    take: 500,
  });
}

export async function addStudentNote(actor: Actor, studentId: string, body: string) {
  assertCan(actor, "students.write");
  const student = await db.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(actor)] }, select: { id: true } });
  if (!student) throw new NotFoundError();
  await db.studentNote.create({ data: { studentId, authorId: actor.userId, body } });
  await audit(actor, { action: "student.note_added", entityType: "Student", entityId: studentId });
}

// The photo is stored privately and served through /api/photos/student/<id>,
// which re-checks who is asking.
export async function setStudentPhoto(actor: Actor, studentId: string, file: FormDataEntryValue | null) {
  assertCan(actor, "students.write");
  const student = await db.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(actor)] }, select: { userId: true } });
  if (!student) throw new NotFoundError();
  const stored = await storeUpload(file, `students/${studentId}/photo`, IMAGE_TYPES, actor.userId);
  await db.user.update({ where: { id: student.userId }, data: { photoKey: stored.storageKey } });
  await audit(actor, { action: "student.photo_updated", entityType: "Student", entityId: studentId });
}

// Phone numbers are stored in international form so WhatsApp can use them.
// Empty is fine; something that is not a number is rejected with a reason.
async function checkedPhone(raw: string | undefined) {
  if (!raw?.trim()) return undefined;
  const result = normalizePhone(raw, (await whatsappConfig()).defaultCountryCode);
  if (!result.ok) throw new DomainError(result.reason, { phone: result.reason });
  return result.e164;
}
