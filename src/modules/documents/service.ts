import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { landlordScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { DocumentCategory, RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const LANDLORD_VISIBLE: DocumentCategory[] = ["PROPERTY", "LANDLORD_AGREEMENT"];

// Access is decided by what a document is about and by its category. Landlords
// never reach student identity or application files, even on their own
// property, because those documents link to the property too.
export function documentScope(actor: Actor): Prisma.DocumentWhereInput {
  const live = { deletedAt: null };
  switch (actor.role) {
    case RoleName.ADMIN:
      return live;
    case RoleName.STAFF:
      return {
        ...live,
        OR: [{ property: propertyScope(actor) }, { student: studentScope(actor) }, { landlord: landlordScope(actor) }],
      };
    case RoleName.LANDLORD:
      return {
        ...live,
        category: { in: LANDLORD_VISIBLE },
        OR: [{ landlordId: actor.landlordId ?? "__none__" }, { property: propertyScope(actor) }],
      };
    case RoleName.STUDENT:
      return { ...live, studentId: actor.studentId ?? "__none__" };
    default:
      return { id: "__none__" };
  }
}

export async function listDocuments(actor: Actor, params: ListParams) {
  assertCan(actor, "documents.read");
  const category = enumFilter(params.filter("category"), DocumentCategory);
  const where: Prisma.DocumentWhereInput = {
    AND: [documentScope(actor), category ? { category } : {}, params.q ? { title: contains(params.q) } : {}],
  };
  const [rows, total] = await Promise.all([
    db.document.findMany({
      where,
      include: {
        student: { select: { id: true, user: { select: { name: true } } } },
        property: { select: { id: true, name: true } },
        landlord: { select: { id: true, contactName: true } },
        versions: { orderBy: { version: "desc" }, take: 1 },
        _count: { select: { versions: true } },
      },
      orderBy: { updatedAt: "desc" },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.document.count({ where }),
  ]);
  return { rows, total };
}

// Students can see their contracts and receipts but may only change files they
// supplied themselves.
function assertStudentMayChange(actor: Actor, category: DocumentCategory) {
  if (actor.role === RoleName.STUDENT && category !== "STUDENT_ID" && category !== "STUDENT_APPLICATION") throw new ForbiddenError();
}

type Upload = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string };

export type DocumentInput = { title: string; category: DocumentCategory; studentId?: string; landlordId?: string; propertyId?: string };

export async function createDocument(actor: Actor, input: DocumentInput, upload: Upload) {
  assertCan(actor, "documents.write");
  // Links are validated against the caller's scope, so nobody can attach a file
  // to a record they cannot see.
  if (actor.role === RoleName.STUDENT) {
    if (input.category !== "STUDENT_ID" && input.category !== "STUDENT_APPLICATION") throw new ForbiddenError();
    input = { title: input.title, category: input.category, studentId: actor.studentId ?? undefined };
  } else {
    if (!input.studentId && !input.landlordId && !input.propertyId) throw new DomainError("Link this document to a student, landlord or property.");
    if (input.studentId && !(await db.student.findFirst({ where: { AND: [{ id: input.studentId }, studentScope(actor)] } }))) throw new NotFoundError();
    if (input.propertyId && !(await db.property.findFirst({ where: { id: input.propertyId, ...propertyScope(actor) } }))) throw new NotFoundError();
    if (input.landlordId && !(await db.landlord.findFirst({ where: { id: input.landlordId, ...landlordScope(actor) } }))) throw new NotFoundError();
  }
  const document = await db.document.create({ data: { ...input, versions: { create: { ...upload, version: 1, uploadedById: actor.userId } } } });
  await audit(actor, { action: "document.uploaded", entityType: "Document", entityId: document.id, metadata: { category: input.category } });
  return document;
}

async function accessible(actor: Actor, id: string) {
  const document = await db.document.findFirst({ where: { AND: [{ id }, documentScope(actor)] }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!document) throw new NotFoundError();
  return document;
}

export async function addDocumentVersion(actor: Actor, id: string, upload: Upload) {
  assertCan(actor, "documents.write");
  const document = await accessible(actor, id);
  assertStudentMayChange(actor, document.category);
  await db.$transaction(async (tx) => {
    const document = await tx.document.update({ where: { id }, data: { currentVersion: { increment: 1 } } });
    await tx.documentVersion.create({ data: { ...upload, documentId: id, version: document.currentVersion, uploadedById: actor.userId } });
  });
  await audit(actor, { action: "document.version_added", entityType: "Document", entityId: id });
}

export async function deleteDocument(actor: Actor, id: string) {
  assertCan(actor, "documents.write");
  const document = await accessible(actor, id);
  assertStudentMayChange(actor, document.category);
  await db.document.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(actor, { action: "document.deleted", entityType: "Document", entityId: id });
}

export async function documentVersions(actor: Actor, id: string) {
  assertCan(actor, "documents.read");
  return accessible(actor, id);
}

// Authorization happens here, before any URL exists. The URL expires in minutes.
export async function documentDownloadUrl(actor: Actor, id: string, options: { version?: number; inline?: boolean } = {}) {
  assertCan(actor, "documents.read");
  const document = await accessible(actor, id);
  const version = options.version ? document.versions.find((v) => v.version === options.version) : document.versions[0];
  if (!version) throw new NotFoundError();
  await audit(actor, { action: "document.downloaded", entityType: "Document", entityId: id, metadata: { version: version.version } });
  return getStorage().signedUrl(version.storageKey, { fileName: version.fileName, contentType: version.mimeType, inline: options.inline });
}

// Photos have no Document row, so each kind is checked against its parent record.
export async function photoUrl(actor: Actor, kind: string, id: string) {
  const { cleaningScope, maintenanceScope } = await import("@/lib/permissions/scope");
  let key: string | undefined;
  if (kind === "property") {
    const image = await db.propertyImage.findFirst({
      where: { id, property: actor.role === RoleName.STUDENT ? { isListed: true, archivedAt: null } : propertyScope(actor) },
    });
    key = image?.storageKey;
  } else if (kind === "student") {
    const student = await db.student.findFirst({ where: { AND: [{ id }, studentScope(actor)] }, select: { user: { select: { photoKey: true } } } });
    key = student?.user.photoKey ?? undefined;
  } else if (kind === "cleaning") {
    const photo = await db.cleaningPhoto.findFirst({ where: { id, task: cleaningScope(actor) } });
    key = photo?.storageKey;
  } else if (kind === "maintenance") {
    const photo = await db.maintenancePhoto.findFirst({ where: { id, request: maintenanceScope(actor) } });
    key = photo?.storageKey;
  }
  if (!key) throw new NotFoundError();
  return getStorage().signedUrl(key, { fileName: key.split("/").pop()!, contentType: key.endsWith("png") ? "image/png" : key.endsWith("webp") ? "image/webp" : "image/jpeg", inline: true });
}
