import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { landlordScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { DocumentCategory, RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const LANDLORD_VISIBLE: DocumentCategory[] = ["PROPERTY", "LANDLORD_AGREEMENT"];

export function documentScope(actor: Actor): Prisma.DocumentWhereInput {
  const live = { deletedAt: null };
  if (actor.role === RoleName.ADMIN) return live;
  return {
    ...live,
    OR: [{ property: propertyScope(actor) }, { student: studentScope(actor) }, { landlord: landlordScope(actor) }],
  };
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
        student: { select: { id: true, name: true } },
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

type Upload = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string };
export type DocumentInput = { title: string; category: DocumentCategory; studentId?: string; landlordId?: string; propertyId?: string };

export async function createDocument(actor: Actor, input: DocumentInput, upload: Upload) {
  assertCan(actor, "documents.write");
  if (!input.studentId && !input.landlordId && !input.propertyId) {
    throw new DomainError("Link this document to a student, landlord or property.");
  }
  if (input.studentId && !(await db.student.findFirst({ where: { AND: [{ id: input.studentId }, studentScope(actor)] } }))) throw new NotFoundError();
  if (input.propertyId && !(await db.property.findFirst({ where: { id: input.propertyId, ...propertyScope(actor) } }))) throw new NotFoundError();
  if (input.landlordId && !(await db.landlord.findFirst({ where: { id: input.landlordId, ...landlordScope(actor) } }))) throw new NotFoundError();

  const document = await db.document.create({
    data: { ...input, versions: { create: { ...upload, version: 1, uploadedById: actor.userId } } },
  });
  await audit(actor, { action: "document.uploaded", entityType: "Document", entityId: document.id, metadata: { category: input.category } });
  return document;
}

async function accessible(actor: Actor, id: string) {
  const document = await db.document.findFirst({ where: { AND: [{ id }, documentScope(actor)] }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!document) throw new NotFoundError();
  return document;
}

/** A signed file is evidence. It stays as it was signed. */
async function assertNotSigned(id: string) {
  const signed = await db.signature.count({ where: { status: "SIGNED", contract: { documents: { some: { id } } } } });
  if (signed > 0) throw new ConflictError("This document has been signed and can no longer be changed or deleted.");
}

export async function addDocumentVersion(actor: Actor, id: string, upload: Upload) {
  assertCan(actor, "documents.write");
  await accessible(actor, id);
  await assertNotSigned(id);
  await db.$transaction(async (tx) => {
    const document = await tx.document.update({ where: { id }, data: { currentVersion: { increment: 1 } } });
    await tx.documentVersion.create({ data: { ...upload, documentId: id, version: document.currentVersion, uploadedById: actor.userId } });
  });
  await audit(actor, { action: "document.version_added", entityType: "Document", entityId: id });
}

export async function deleteDocument(actor: Actor, id: string) {
  assertCan(actor, "documents.write");
  await accessible(actor, id);
  await assertNotSigned(id);
  await db.document.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(actor, { action: "document.deleted", entityType: "Document", entityId: id });
}

export async function documentDownloadUrl(actor: Actor, id: string, options: { version?: number; inline?: boolean } = {}) {
  assertCan(actor, "documents.read");
  const document = await accessible(actor, id);
  const version = options.version ? document.versions.find((v) => v.version === options.version) : document.versions[0];
  if (!version) throw new NotFoundError();
  await audit(actor, { action: "document.downloaded", entityType: "Document", entityId: id, metadata: { version: version.version } });
  return getStorage().signedUrl(version.storageKey, { fileName: version.fileName, contentType: version.mimeType, inline: options.inline });
}

// ------------------------------------------------------------------ Document Templates

export async function listTemplates(actor: Actor) {
  assertCan(actor, "documents.read");
  return db.documentTemplate.findMany({ orderBy: { createdAt: "desc" } });
}

export async function createDocumentTemplate(
  actor: Actor,
  input: { name: string; category: DocumentCategory; description?: string; bodyText?: string; storageKey?: string; fileName?: string },
) {
  assertCan(actor, "documents.write");
  const template = await db.documentTemplate.create({
    data: { ...input, createdById: actor.userId },
  });
  await audit(actor, { action: "template.created", entityType: "DocumentTemplate", entityId: template.id });
  return template;
}

export async function toggleTemplateActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "documents.write");
  await db.documentTemplate.update({ where: { id }, data: { isActive } });
  await audit(actor, { action: "template.toggled", entityType: "DocumentTemplate", entityId: id, metadata: { isActive } });
}

// ------------------------------------------------------------------ Photos (backoffice + portal)

export async function photoUrl(actor: Actor, kind: string, id: string) {
  const { cleaningScope, maintenanceScope, studentScope } = await import("@/lib/permissions/scope");
  let key: string | undefined;
  if (kind === "property") {
    const image = await db.propertyImage.findFirst({ where: { id, property: propertyScope(actor) } });
    key = image?.storageKey;
  } else if (kind === "cleaning") {
    const photo = await db.cleaningPhoto.findFirst({ where: { id, task: cleaningScope(actor) } });
    key = photo?.storageKey;
  } else if (kind === "maintenance") {
    const photo = await db.maintenancePhoto.findFirst({ where: { id, request: maintenanceScope(actor) } });
    key = photo?.storageKey;
  } else if (kind === "student") {
    assertCan(actor, "students.read");
    const student = await db.student.findFirst({ where: { AND: [{ id }, studentScope(actor)] }, select: { photoKey: true } });
    key = student?.photoKey ?? undefined;
  } else if (kind === "verification") {
    key = await (await import("@/modules/verification/service")).evidenceKey(actor, id);
  } else if (kind === "inspection") {
    const photo = await db.inspectionPhoto.findFirst({
      where: {
        id,
        OR: [{ checkIn: { property: propertyScope(actor) } }, { checkOut: { property: propertyScope(actor) } }, { roomInspection: { property: propertyScope(actor) } }],
      },
    });
    key = photo?.storageKey;
  }
  if (!key) throw new NotFoundError();
  return signedPhotoUrl(key);
}

export async function portalDocumentDownloadUrl(
  scope: { studentId: string } | { landlordId: string },
  documentId: string,
  options: { inline?: boolean } = {},
) {
  const where: Prisma.DocumentWhereInput =
    "studentId" in scope
      ? { id: documentId, deletedAt: null, studentId: scope.studentId }
      : {
          id: documentId,
          deletedAt: null,
          OR: [
            { category: { in: LANDLORD_VISIBLE }, OR: [{ landlordId: scope.landlordId }, { property: { landlordId: scope.landlordId } }] },
            // Agreements this landlord is asked to sign, or has signed.
            { contract: { signatures: { some: { signerType: "LANDLORD", landlordId: scope.landlordId } } } },
          ],
        };
  const doc = await db.document.findFirst({ where, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  const version = doc?.versions[0];
  if (!version) throw new NotFoundError();
  return getStorage().signedUrl(version.storageKey, { fileName: version.fileName, contentType: version.mimeType, inline: options.inline });
}

export async function portalPhotoUrl(
  scope: { studentId: string } | { landlordId: string },
  kind: string,
  id: string,
) {
  let key: string | undefined;
  if ("studentId" in scope) {
    if (kind === "cleaning") {
      key = (await db.cleaningPhoto.findFirst({ where: { id, task: { studentId: scope.studentId } } }))?.storageKey;
    } else if (kind === "maintenance") {
      key = (await db.maintenancePhoto.findFirst({ where: { id, request: { studentId: scope.studentId } } }))?.storageKey;
    } else if (kind === "inspection") {
      key = (await db.inspectionPhoto.findFirst({
        where: { id, OR: [{ checkIn: { studentId: scope.studentId } }, { checkOut: { studentId: scope.studentId } }] },
      }))?.storageKey;
    } else if (kind === "property") {
      key = (await db.propertyImage.findFirst({
        where: {
          id,
          property: {
            rooms: {
              some: {
                beds: {
                  some: {
                    allocations: { some: { studentId: scope.studentId, status: { in: ["RESERVED", "ACTIVE"] } } },
                  },
                },
              },
            },
          },
        },
      }))?.storageKey;
    }
  } else {
    if (kind === "property") {
      key = (await db.propertyImage.findFirst({ where: { id, property: { landlordId: scope.landlordId } } }))?.storageKey;
    } else if (kind === "maintenance") {
      key = (await db.maintenancePhoto.findFirst({ where: { id, request: { property: { landlordId: scope.landlordId } } } }))?.storageKey;
    }
  }
  if (!key) throw new NotFoundError();
  return signedPhotoUrl(key);
}

function signedPhotoUrl(key: string) {
  return getStorage().signedUrl(key, {
    fileName: key.split("/").pop()!,
    contentType: key.endsWith("png") ? "image/png" : key.endsWith("webp") ? "image/webp" : "image/jpeg",
    inline: true,
  });
}
