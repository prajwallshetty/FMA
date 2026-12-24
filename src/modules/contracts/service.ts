import "server-only";
import { randomUUID } from "node:crypto";
import { audit } from "@/lib/audit";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatMoney, todayIn } from "@/lib/format";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { contractScope, landlordScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { appendSignatureCertificate, renderAgreement } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { verifyAndConsumePortalCode } from "@/modules/access/service";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { nextNumber } from "@/modules/rent/numbering";
import { generateInvoices } from "@/modules/rent/service";
import { ContractStatus, ContractType, DocumentCategory, SignerType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const contractInclude = {
  agreement: {
    include: {
      property: { select: { id: true, name: true, addressLine1: true, city: true, postcode: true, landlord: true } },
      allocation: { include: { bed: { include: { room: true } } } },
    },
  },
  student: true,
  landlord: true,
  property: { select: { id: true, name: true, addressLine1: true, city: true, postcode: true } },
  template: true,
  documents: { where: { deletedAt: null }, orderBy: { createdAt: "desc" as const }, include: { versions: { orderBy: { version: "desc" as const } } } },
  signatures: { orderBy: [{ signerType: "asc" as const }, { createdAt: "asc" as const }] },
} satisfies Prisma.ContractInclude;

export async function listContracts(actor: Actor, params: ListParams) {
  assertCan(actor, "agreements.read");
  const status = enumFilter(params.filter("status"), ContractStatus);
  const where: Prisma.ContractWhereInput = {
    AND: [
      contractScope(actor),
      status ? { status } : {},
      params.q
        ? {
            OR: [
              { reference: contains(params.q) },
              { title: contains(params.q) },
              { agreement: { reference: contains(params.q) } },
              { student: { name: contains(params.q) } },
              { landlord: { contactName: contains(params.q) } },
            ],
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.contract.findMany({ where, include: contractInclude, orderBy: { createdAt: "desc" }, skip: params.skip, take: params.pageSize }),
    db.contract.count({ where }),
  ]);
  return { rows, total };
}

export async function getContract(actor: Actor, id: string) {
  assertCan(actor, "agreements.read");
  const contract = await db.contract.findFirst({ where: { AND: [{ id }, contractScope(actor)] }, include: contractInclude });
  if (!contract) throw new NotFoundError();
  return contract;
}

function interpolateTemplate(text: string, vars: Record<string, string>) {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => vars[key] ?? vars[key.toLowerCase()] ?? "");
}

async function renderContractPdf(contractId: string) {
  const contract = await db.contract.findUniqueOrThrow({ where: { id: contractId }, include: contractInclude });
  const settings = await getSettings();
  const ref = contract.reference ?? contract.agreement?.reference ?? contract.id.slice(-8).toUpperCase();
  const property = contract.agreement?.property ?? contract.property;
  const landlord = contract.landlord ?? contract.agreement?.property.landlord;

  const vars: Record<string, string> = {
    organization: settings.organizationName,
    reference: ref,
    student_name: contract.student?.name ?? "",
    student_email: contract.student?.email ?? "",
    landlord_name: landlord?.companyName ?? landlord?.contactName ?? "",
    landlord_email: landlord?.email ?? "",
    property_name: property?.name ?? "",
    property_address: property ? `${property.addressLine1}, ${property.postcode} ${property.city}` : "",
    room: contract.agreement ? `Room ${contract.agreement.allocation.bed.room.roomNumber}` : "",
    bed: contract.agreement?.allocation.bed.label ?? "",
    start_date: contract.agreement ? formatDate(contract.agreement.startDate) : "",
    end_date: contract.agreement ? formatDate(contract.agreement.endDate) : "",
    monthly_rent: contract.agreement ? formatMoney(contract.agreement.monthlyRent, contract.agreement.currency) : "",
    deposit: contract.agreement ? formatMoney(contract.agreement.depositAmount, contract.agreement.currency) : "",
  };

  let templatePdf: Uint8Array | undefined;
  if (contract.template?.storageKey) {
    templatePdf = await getStorage().get(contract.template.storageKey).catch(() => undefined);
  }

  const rawTerms = contract.terms ?? contract.template?.bodyText ?? contract.agreement?.terms ?? settings.agreementTerms;
  const terms = interpolateTemplate(rawTerms, vars);

  const parties: [string, string][] = [];
  if (contract.student) {
    parties.push(["Student", contract.student.name], ["Student Email", contract.student.email]);
  }
  if (landlord) parties.push(["Landlord", landlord.companyName ?? landlord.contactName]);
  if (contract.landlord) parties.push(["Landlord Email", contract.landlord.email]);
  if (property) {
    parties.push(["Property", property.name], ["Address", `${property.addressLine1}, ${property.postcode} ${property.city}`]);
  }
  if (contract.agreement) {
    parties.push(
      ["Room & Bed", `Room ${contract.agreement.allocation.bed.room.roomNumber}, ${contract.agreement.allocation.bed.label}`],
      ["Term", `${formatDate(contract.agreement.startDate)} to ${formatDate(contract.agreement.endDate)}`],
      ["Monthly Rent", formatMoney(contract.agreement.monthlyRent, contract.agreement.currency)],
      ["Security Deposit", formatMoney(contract.agreement.depositAmount, contract.agreement.currency)],
    );
  }

  const pdf = await renderAgreement({
    organization: settings.organizationName,
    title: contract.title,
    reference: ref,
    parties,
    terms,
    templatePdf,
    valuesMap: vars,
  });

  return { contract, pdf };
}

async function storeVersion(input: {
  documentId?: string;
  title: string;
  category: DocumentCategory;
  contractId: string;
  studentId?: string | null;
  landlordId?: string | null;
  propertyId?: string | null;
  storageKey: string;
  fileName: string;
  pdf: Uint8Array;
}) {
  await getStorage().put(input.storageKey, input.pdf, "application/pdf");
  const version = {
    storageKey: input.storageKey,
    fileName: input.fileName,
    mimeType: "application/pdf",
    sizeBytes: input.pdf.length,
    sha256: sha256(input.pdf),
  };
  if (input.documentId) {
    const document = await db.document.update({ where: { id: input.documentId }, data: { currentVersion: { increment: 1 }, title: input.title } });
    await db.documentVersion.create({ data: { ...version, documentId: document.id, version: document.currentVersion } });
    return { document, sha256: version.sha256 };
  }
  const document = await db.document.create({
    data: {
      title: input.title,
      category: input.category,
      contractId: input.contractId,
      studentId: input.studentId ?? undefined,
      landlordId: input.landlordId ?? undefined,
      propertyId: input.propertyId ?? undefined,
      versions: { create: { ...version, version: 1 } },
    },
  });
  return { document, sha256: version.sha256 };
}

function categoryForContract(type: ContractType): DocumentCategory {
  if (type === ContractType.LANDLORD_AGREEMENT) return DocumentCategory.LANDLORD_AGREEMENT;
  if (type === ContractType.CHECK_IN_FORM) return DocumentCategory.CHECK_IN_FORM;
  if (type === ContractType.CHECK_OUT_FORM) return DocumentCategory.CHECK_OUT_FORM;
  if (type === ContractType.OTHER) return DocumentCategory.OTHER;
  return DocumentCategory.RENTAL_AGREEMENT;
}

export async function generateContractDocument(contractId: string) {
  const { contract, pdf } = await renderContractPdf(contractId);
  const ref = contract.reference ?? contract.agreement?.reference ?? contract.id.slice(-8);
  return storeVersion({
    title: `${contract.title} (${ref})`,
    category: categoryForContract(contract.type),
    contractId,
    studentId: contract.studentId,
    landlordId: contract.landlordId,
    propertyId: contract.propertyId ?? contract.agreement?.propertyId,
    storageKey: `contracts/${contractId}/draft-${Date.now()}.pdf`,
    fileName: `${ref}.pdf`,
    pdf,
  });
}

export async function createCustomContract(
  actor: Actor,
  input: {
    type: ContractType;
    title: string;
    templateId?: string;
    studentId?: string;
    landlordId?: string;
    propertyId?: string;
    terms?: string;
  },
) {
  assertCan(actor, "contracts.write");
  if (!input.studentId && !input.landlordId) {
    throw new DomainError("Choose a student or landlord recipient.");
  }
  const [student, landlord, property, template] = await Promise.all([
    input.studentId ? db.student.findFirst({ where: { AND: [{ id: input.studentId }, studentScope(actor)] }, select: { id: true } }) : null,
    input.landlordId ? db.landlord.findFirst({ where: { AND: [{ id: input.landlordId, archivedAt: null }, landlordScope(actor)] }, select: { id: true } }) : null,
    input.propertyId ? db.property.findFirst({ where: { AND: [{ id: input.propertyId }, propertyScope(actor)] }, select: { id: true, landlordId: true } }) : null,
    input.templateId ? db.documentTemplate.findFirst({ where: { id: input.templateId, isActive: true } }) : null,
  ]);
  if ((input.studentId && !student) || (input.landlordId && !landlord) || (input.propertyId && !property) || (input.templateId && !template)) throw new NotFoundError();
  if (landlord && property && property.landlordId !== landlord.id) throw new DomainError("That property belongs to a different landlord.", { propertyId: "Choose one of this landlord's properties." });

  const settings = await getSettings();
  const reference = await nextNumber("contract");
  const defaultTerms =
    input.type === ContractType.LANDLORD_AGREEMENT ? settings.landlordAgreementTerms : settings.agreementTerms;

  const contract = await db.contract.create({
    data: {
      reference,
      type: input.type,
      title: input.title,
      templateId: input.templateId || null,
      studentId: input.studentId || null,
      landlordId: input.landlordId || null,
      propertyId: input.propertyId || null,
      terms: input.terms || template?.bodyText || defaultTerms,
      status: "DRAFT",
    },
  });
  await generateContractDocument(contract.id);
  await audit(actor, { action: "contract.created", entityType: "Contract", entityId: contract.id, metadata: { type: input.type } });
  return contract;
}

export async function sendContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const existing = await getContract(actor, id);
  const settings = await getSettings();
  const countersign = settings.landlordCountersigns ? existing.agreement?.property.landlord : null;
  const landlord = existing.landlord ?? countersign;
  const signers = [
    ...(existing.student ? [{ signerType: SignerType.STUDENT, studentId: existing.student.id, signerName: existing.student.name, signerEmail: existing.student.email }] : []),
    ...(landlord ? [{ signerType: SignerType.LANDLORD, landlordId: landlord.id, signerName: landlord.contactName, signerEmail: landlord.email }] : []),
  ];
  if (signers.length === 0) throw new DomainError("Choose who has to sign this agreement first.");
  const missing = signers.find((signer) => !signer.signerEmail);
  if (missing) throw new DomainError(`${missing.signerName} has no email address, which is needed to confirm their identity.`);

  const { count } = await db.contract.updateMany({
    where: { id, status: "DRAFT" },
    data: { status: "SENT", sentAt: new Date(), expiresAt: addDays(new Date(), settings.contractExpiryDays), envelopeId: `internal_${randomUUID()}` },
  });
  if (count === 0) throw new ConflictError("This agreement has already been sent.");

  const doc = existing.documents[0] ?? (await generateContractDocument(id)).document;
  await db.signature.createMany({ data: signers.map((signer) => ({ ...signer, contractId: id, documentId: doc.id, status: "PENDING" as const })) });

  if (existing.agreement?.allocation.applicationId) {
    await db.studentApplication.update({ where: { id: existing.agreement.allocation.applicationId }, data: { status: "AGREEMENT_SENT" } });
  }

  await audit(actor, { action: "contract.sent", entityType: "Contract", entityId: id });
  for (const signer of signers) {
    await notify({
      ...("studentId" in signer ? { studentId: signer.studentId } : { landlordId: signer.landlordId }),
      type: "contract.sent",
      title: `${existing.title} is ready to sign`,
      body: "Open your personal secure link, read the agreement, then confirm the code we email you and sign.",
      dedupeKey: `contract-sent:${id}`,
    });
  }
}

export async function cancelContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const contract = await getContract(actor, id);
  if (contract.status === "SIGNED" || contract.status === "CANCELLED") throw new ConflictError("This contract can no longer be cancelled.");
  await db.$transaction([
    db.contract.update({ where: { id }, data: { status: "CANCELLED" } }),
    db.signature.updateMany({ where: { contractId: id, status: "PENDING" }, data: { status: "DECLINED" } }),
  ]);
  await audit(actor, { action: "contract.cancelled", entityType: "Contract", entityId: id });
}

export async function reissueContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const contract = await getContract(actor, id);
  if (contract.status !== "CANCELLED" && contract.status !== "EXPIRED") throw new ConflictError("Cancel this contract before reissuing it.");
  const reference = await nextNumber("contract");
  const fresh = await db.contract.create({
    data: {
      reference,
      type: contract.type,
      title: contract.title,
      rentalAgreementId: contract.rentalAgreementId,
      studentId: contract.studentId,
      landlordId: contract.landlordId,
      propertyId: contract.propertyId,
      templateId: contract.templateId,
      terms: contract.terms,
    },
  });
  await generateContractDocument(fresh.id);
  await audit(actor, { action: "contract.reissued", entityType: "Contract", entityId: fresh.id });
  return fresh;
}

// ------------------------------------------------------------------ Signing in the portals

const OPEN_FOR_SIGNING: ContractStatus[] = ["SENT", "VIEWED", "PARTIALLY_SIGNED"];

const ownSignature = (signerType: SignerType, subjectId: string) =>
  signerType === SignerType.STUDENT ? { signerType, studentId: subjectId } : { signerType, landlordId: subjectId };

/** The signature this person still owes on this contract, or the reason there is none. */
async function pendingSignature(tx: Prisma.TransactionClient, contractId: string, signerType: SignerType, subjectId: string) {
  const own = ownSignature(signerType, subjectId);
  const contract = await tx.contract.findFirst({ where: { id: contractId, signatures: { some: own } }, include: contractInclude });
  // The same answer for "not yours" and "does not exist".
  if (!contract) throw new NotFoundError();
  const signature = contract.signatures.find((s) => s.signerType === signerType && (s.studentId === subjectId || s.landlordId === subjectId))!;
  if (signature.status === "SIGNED") throw new ConflictError("You have already signed this agreement.");
  if (contract.status === "CANCELLED") throw new ConflictError("This agreement has been withdrawn and can no longer be signed.");
  if (contract.status === "EXPIRED" || (contract.expiresAt && contract.expiresAt < new Date())) {
    throw new ConflictError("The time to sign this agreement has expired. Ask us to send it again.");
  }
  if (!OPEN_FOR_SIGNING.includes(contract.status)) throw new ConflictError("This agreement cannot be signed right now.");
  return { contract, signature };
}

/** A hand-drawn signature from the browser: a small PNG and nothing else. */
function readSignatureImage(dataUrl: string | undefined) {
  if (!dataUrl) return undefined;
  const bytes = Buffer.from(dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/)?.[1] ?? "", "base64");
  if (bytes.length === 0 || bytes.length > 300_000 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new DomainError("The drawn signature could not be read. Clear it and draw it again, or sign with your name only.", { signatureImage: "Draw it again." });
  }
  return bytes;
}

export async function portalSignContract(input: {
  contractId: string;
  accessTokenId: string;
  signerType: SignerType;
  subjectId: string;
  signerName: string;
  signerEmail: string;
  signatureText: string;
  signatureImage?: string;
  verificationCode: string;
  ipAddress: string;
  userAgent?: string;
}) {
  const signatureText = input.signatureText.trim();
  if (signatureText.length < 2) throw new DomainError("Type your full legal name as your electronic signature.", { signatureText: "Enter your full name." });
  const signatureImage = readSignatureImage(input.signatureImage);
  // Checked before the code is used up, so a refused attempt does not waste it.
  await pendingSignature(db, input.contractId, input.signerType, input.subjectId);
  const verification = await verifyAndConsumePortalCode(input.accessTokenId, `SIGN_${input.contractId}`, input.verificationCode, input.signerEmail, input.ipAddress);
  const settings = await getSettings();

  const done = await db.$transaction(
    async (tx) => {
      // One signature at a time per contract: each one is added to the file the previous one produced.
      await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${input.contractId} FOR UPDATE`;
      const { contract, signature } = await pendingSignature(tx, input.contractId, input.signerType, input.subjectId);
      const document = contract.documents[0];
      const source = document?.versions[0];
      if (!source) throw new ConflictError("The agreement file is missing. Please contact us.");
      const sourcePdf = await getStorage().get(source.storageKey);
      const sourceSha256 = sha256(sourcePdf);
      if (sourceSha256 !== source.sha256) {
        logger.error("Agreement file does not match its fingerprint", { contractId: contract.id, documentId: document.id });
        throw new ConflictError("This agreement file failed its integrity check, so it cannot be signed. Please contact us.");
      }

      const signedAt = new Date();
      const verifiedAt = verification.verifiedAt ?? signedAt;
      const ref = contract.reference ?? contract.agreement?.reference ?? contract.id.slice(-8).toUpperCase();
      const signedPdf = await appendSignatureCertificate(sourcePdf, {
        organization: settings.organizationName,
        reference: ref,
        signerType: input.signerType,
        signerName: input.signerName,
        signerEmail: input.signerEmail,
        signatureText,
        signatureImage,
        verifiedAt: verifiedAt.toISOString(),
        signedAt: signedAt.toISOString(),
        ipAddress: input.ipAddress,
        documentSha256: sourceSha256,
        signatureId: signature.id,
      });
      const documentSha256 = sha256(signedPdf);
      const version = source.version + 1;
      const storageKey = `contracts/${contract.id}/signed-v${version}-${randomUUID()}.pdf`;
      await getStorage().put(storageKey, signedPdf, "application/pdf");
      let signatureImageKey: string | undefined;
      if (signatureImage) {
        signatureImageKey = `contracts/${contract.id}/signature-${signature.id}.png`;
        await getStorage().put(signatureImageKey, signatureImage, "image/png");
      }

      await tx.documentVersion.create({
        data: { documentId: document.id, version, storageKey, fileName: `${ref}-signed.pdf`, mimeType: "application/pdf", sizeBytes: signedPdf.length, sha256: documentSha256 },
      });
      await tx.document.update({ where: { id: document.id }, data: { currentVersion: version, title: `Signed ${contract.title} (${ref})` } });
      await tx.signature.update({
        where: { id: signature.id },
        data: {
          documentId: document.id,
          status: "SIGNED",
          signerName: input.signerName,
          signerEmail: input.signerEmail,
          signatureText,
          signatureImageKey,
          verificationMethod: "EMAIL_OTP",
          verifiedAt,
          signedAt,
          viewedAt: signature.viewedAt ?? signedAt,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          documentSha256,
          certificateJson: { signatureId: signature.id, documentVersion: version, sourceSha256, signedSha256: documentSha256, verifiedAt: verifiedAt.toISOString(), signedAt: signedAt.toISOString(), ipAddress: input.ipAddress },
        },
      });

      const waiting = contract.signatures.filter((s) => s.id !== signature.id && s.status === "PENDING");
      const complete = waiting.length === 0;
      await tx.contract.update({
        where: { id: contract.id },
        data: { status: complete ? "SIGNED" : "PARTIALLY_SIGNED", signedAt: complete ? signedAt : null, viewedAt: contract.viewedAt ?? signedAt },
      });
      if (complete && contract.agreement) await startTenancy(tx, contract.agreement, settings.rentDueDay);

      const log = { accessTokenId: input.accessTokenId, actorLabel: input.signerEmail, entityType: "Contract", entityId: contract.id, ipAddress: input.ipAddress };
      await tx.auditLog.create({ data: { ...log, action: "contract.signed", metadata: { signerType: input.signerType, signatureId: signature.id, documentSha256 } } });
      if (complete) await tx.auditLog.create({ data: { ...log, action: "contract.completed", metadata: { documentSha256 } } });
      return { contract, ref, waiting, complete };
    },
    { timeout: 30_000, maxWait: 15_000 },
  );

  const { contract, ref, waiting, complete } = done;
  if (complete && contract.agreement) {
    const schedule = await db.rentSchedule.findUniqueOrThrow({ where: { rentalAgreementId: contract.agreement.id } });
    await generateInvoices(todayIn(settings.timeZone), { scheduleId: schedule.id });
  }
  for (const next of waiting) {
    await notify({
      ...(next.studentId ? { studentId: next.studentId } : { landlordId: next.landlordId! }),
      type: "contract.awaiting_signature",
      title: "Your signature is the next step",
      body: `${contract.title} (${ref}) has been signed by the ${input.signerType.toLowerCase()} and now needs your signature. Open your personal secure link to sign.`,
      dedupeKey: `contract-next:${contract.id}`,
    });
  }
  if (complete) {
    for (const s of contract.signatures) {
      await notify({
        ...(s.studentId ? { studentId: s.studentId } : { landlordId: s.landlordId! }),
        type: "contract.completed",
        title: "Agreement fully signed",
        body: `${contract.title} (${ref}) is signed by everyone. You can download the final PDF from your personal secure link.`,
        dedupeKey: `contract-completed:${contract.id}`,
      });
    }
  }
  await notifyManagers(contract.propertyId ?? contract.agreement?.propertyId ?? null, {
    type: "contract.signed",
    title: complete ? "Agreement fully signed" : "Agreement signed by one party",
    body: `${contract.title} (${ref}) was signed by ${input.signerName}.${complete ? "" : ` Waiting for ${waiting.map((s) => s.signerName).join(", ")}.`}`,
    link: `/bo/contracts/${contract.id}`,
    dedupeKey: `contract-signed:${contract.id}:${input.signerType}`,
  });
  if (complete) {
    await recordEvent("contract.signed", contract.id);
    await processEventsSoon();
  }
  logger.info("Agreement signed", { contractId: contract.id, complete });
  return { complete };
}

type ContractWithDetails = Prisma.ContractGetPayload<{ include: typeof contractInclude }>;

/** The last signature starts the stay: allocation, student, application and rent schedule move together. */
async function startTenancy(tx: Prisma.TransactionClient, agreement: NonNullable<ContractWithDetails["agreement"]>, rentDueDay: number) {
  await tx.rentalAgreement.update({ where: { id: agreement.id }, data: { status: "ACTIVE" } });
  await tx.roomAllocation.update({ where: { id: agreement.allocationId }, data: { status: "ACTIVE" } });
  await tx.student.update({ where: { id: agreement.studentId }, data: { status: "ACTIVE" } });
  if (agreement.allocation.applicationId) {
    await tx.studentApplication.update({ where: { id: agreement.allocation.applicationId }, data: { status: "SIGNED" } });
  }
  await tx.rentSchedule.upsert({
    where: { rentalAgreementId: agreement.id },
    update: {},
    create: {
      rentalAgreementId: agreement.id,
      studentId: agreement.studentId,
      monthlyAmount: agreement.monthlyRent,
      currency: agreement.currency,
      dueDay: rentDueDay,
      startDate: agreement.startDate,
      endDate: agreement.endDate,
    },
  });
}

/**
 * A signer refuses the agreement. It is withdrawn for everyone, because it can
 * no longer be completed; staff can issue it again. The same emailed code as for
 * signing proves who is refusing.
 */
export async function portalDeclineContract(input: {
  contractId: string;
  accessTokenId: string;
  signerType: SignerType;
  subjectId: string;
  signerEmail: string;
  reason?: string;
  verificationCode: string;
  ipAddress: string;
}) {
  await pendingSignature(db, input.contractId, input.signerType, input.subjectId);
  await verifyAndConsumePortalCode(input.accessTokenId, `SIGN_${input.contractId}`, input.verificationCode, input.signerEmail, input.ipAddress);
  const reason = input.reason?.trim().slice(0, 500) || null;
  const { contract, signature } = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${input.contractId} FOR UPDATE`;
    const found = await pendingSignature(tx, input.contractId, input.signerType, input.subjectId);
    await tx.signature.update({ where: { id: found.signature.id }, data: { status: "DECLINED", declinedAt: new Date(), declineReason: reason, ipAddress: input.ipAddress } });
    await tx.signature.updateMany({ where: { contractId: input.contractId, status: "PENDING" }, data: { status: "DECLINED" } });
    await tx.contract.update({ where: { id: input.contractId }, data: { status: "CANCELLED" } });
    await tx.auditLog.create({ data: { accessTokenId: input.accessTokenId, actorLabel: input.signerEmail, action: "contract.declined", entityType: "Contract", entityId: input.contractId, ipAddress: input.ipAddress, metadata: { signerType: input.signerType, reason } } });
    return found;
  });

  const ref = contract.reference ?? contract.agreement?.reference ?? contract.id.slice(-8).toUpperCase();
  await notifyManagers(contract.propertyId ?? contract.agreement?.propertyId ?? null, {
    type: "contract.declined",
    title: "Agreement declined",
    body: `${signature.signerName} declined to sign ${contract.title} (${ref}).${reason ? ` Reason given: ${reason}` : ""} It has been withdrawn.`,
    link: `/bo/contracts/${contract.id}`,
    dedupeKey: `contract-declined:${contract.id}`,
  });
  // Anyone who had already signed needs to know it will not go ahead.
  for (const s of contract.signatures.filter((x) => x.status === "SIGNED")) {
    await notify({
      ...(s.studentId ? { studentId: s.studentId } : { landlordId: s.landlordId! }),
      type: "contract.declined",
      title: "Agreement withdrawn",
      body: `${contract.title} (${ref}) will not go ahead because another party declined to sign it. We will be in touch.`,
      dedupeKey: `contract-declined:${contract.id}`,
    });
  }
}

/** Records the first time a signer opens the agreement file. */
export async function markContractViewed(scope: { studentId: string } | { landlordId: string }, documentId: string) {
  const signature = await db.signature.findFirst({ where: { ...scope, status: "PENDING", viewedAt: null, contract: { status: { in: OPEN_FOR_SIGNING }, documents: { some: { id: documentId } } } } });
  if (!signature) return;
  const now = new Date();
  const { count } = await db.signature.updateMany({ where: { id: signature.id, viewedAt: null }, data: { viewedAt: now } });
  if (count === 0) return;
  await db.contract.updateMany({ where: { id: signature.contractId, viewedAt: null }, data: { viewedAt: now } });
  await db.contract.updateMany({ where: { id: signature.contractId, status: "SENT" }, data: { status: "VIEWED" } });
  await db.auditLog.create({ data: { actorLabel: signature.signerEmail, action: "contract.viewed", entityType: "Contract", entityId: signature.contractId, metadata: { signerType: signature.signerType } } });
}

/** Compares every signed file in storage with the fingerprint taken when it was signed. */
export async function verifySignedDocument(actor: Actor, id: string) {
  const contract = await getContract(actor, id);
  const signed = contract.signatures.filter((s) => s.status === "SIGNED" && s.documentSha256);
  const versions = contract.documents.flatMap((d) => d.versions);
  const results = await Promise.all(
    signed.map(async (s) => {
      const version = versions.find((v) => v.sha256 === s.documentSha256);
      const bytes = version && (await getStorage().get(version.storageKey).catch(() => null));
      return Boolean(bytes) && sha256(bytes!) === s.documentSha256;
    }),
  );
  return { intact: results.length > 0 && results.every(Boolean), checked: results.length };
}

export async function contractHistory(actor: Actor, id: string) {
  await getContract(actor, id);
  return db.auditLog.findMany({ where: { entityType: "Contract", entityId: id }, orderBy: { createdAt: "asc" } });
}

export async function expireContracts(now = new Date()) {
  const { count } = await db.contract.updateMany({
    where: { status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] }, expiresAt: { lt: now } },
    data: { status: "EXPIRED" },
  });
  return { expired: count };
}

export async function studentContracts(studentId: string) {
  return db.contract.findMany({
    where: { studentId, status: { not: "DRAFT" } },
    include: contractInclude,
    orderBy: { createdAt: "desc" },
  });
}

export async function landlordContracts(landlordId: string) {
  return db.contract.findMany({
    where: {
      OR: [
        { landlordId, status: { not: "DRAFT" } },
        { signatures: { some: { landlordId } } },
        { agreement: { property: { landlordId } }, status: "SIGNED" },
      ],
    },
    include: contractInclude,
    orderBy: { createdAt: "desc" },
  });
}
