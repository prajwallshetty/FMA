import "server-only";
import { audit } from "@/lib/audit";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatMoney } from "@/lib/format";
import { emitEvent } from "@/lib/integrations/automation";
import { getESignature, type EnvelopeStatus } from "@/lib/integrations/esignature";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { agreementScope } from "@/lib/permissions/scope";
import { renderAgreement } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { beginWebhook, finishWebhook } from "@/lib/webhooks";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { generateInvoices } from "@/modules/rent/service";
import { todayIn } from "@/lib/format";
import { ContractStatus, RoleName } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const contractInclude = {
  agreement: {
    include: {
      property: { select: { id: true, name: true, addressLine1: true, city: true, postcode: true } },
      allocation: { include: { bed: { include: { room: true } } } },
    },
  },
  student: { include: { user: { select: { name: true, email: true } } } },
  documents: { where: { deletedAt: null }, orderBy: { createdAt: "desc" as const } },
} satisfies Prisma.ContractInclude;

/** Signature-status counts for the Documents & E-Sign overview. */
export async function contractSummary(actor: Actor) {
  assertCan(actor, "agreements.read");
  const scope = { agreement: agreementScope(actor) };
  const [awaiting, signed, drafts, expired] = await Promise.all([
    db.contract.count({ where: { AND: [scope, { status: { in: [ContractStatus.SENT, ContractStatus.VIEWED, ContractStatus.PARTIALLY_SIGNED] } }] } }),
    db.contract.count({ where: { AND: [scope, { status: ContractStatus.SIGNED }] } }),
    db.contract.count({ where: { AND: [scope, { status: ContractStatus.DRAFT }] } }),
    db.contract.count({ where: { AND: [scope, { status: ContractStatus.EXPIRED }] } }),
  ]);
  return { awaiting, signed, drafts, expired };
}

export async function listContracts(actor: Actor, params: ListParams) {
  assertCan(actor, "agreements.read");
  const status = enumFilter(params.filter("status"), ContractStatus);
  const where: Prisma.ContractWhereInput = {
    AND: [
      { agreement: agreementScope(actor) },
      status ? { status } : {},
      params.q ? { OR: [{ agreement: { reference: contains(params.q) } }, ...(actor.role === RoleName.LANDLORD ? [] : [{ student: { user: { name: contains(params.q) } } }])] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.contract.findMany({ where, include: contractInclude, orderBy: { createdAt: "desc" }, skip: params.skip, take: params.pageSize }),
    db.contract.count({ where }),
  ]);
  // Landlords may see the agreement, not who the student is.
  return { rows: actor.role === RoleName.LANDLORD ? rows.map(maskStudent) : rows, total };
}

function maskStudent<T extends { student: { user: { name: string; email: string } } }>(row: T): T {
  return { ...row, student: { ...row.student, user: { name: "Tenant (private)", email: "" }, dateOfBirth: null, addressLine: null, emergencyName: null, emergencyPhone: null } };
}

export async function getContract(actor: Actor, id: string) {
  assertCan(actor, "agreements.read");
  const contract = await db.contract.findFirst({ where: { id, agreement: agreementScope(actor) }, include: contractInclude });
  if (!contract) throw new NotFoundError();
  return actor.role === RoleName.LANDLORD ? maskStudent(contract) : contract;
}

async function renderContractPdf(contractId: string) {
  const contract = await db.contract.findUniqueOrThrow({ where: { id: contractId }, include: contractInclude });
  const { agreement } = contract;
  const settings = await getSettings();
  const room = agreement.allocation.bed.room;
  return {
    contract,
    pdf: await renderAgreement({
      organization: settings.organizationName,
      reference: agreement.reference,
      student: contract.student.user.name,
      studentEmail: contract.student.user.email,
      property: agreement.property.name,
      address: `${agreement.property.addressLine1}, ${agreement.property.postcode} ${agreement.property.city}`,
      room: `Room ${room.roomNumber}`,
      bed: agreement.allocation.bed.label,
      startDate: formatDate(agreement.startDate),
      endDate: formatDate(agreement.endDate),
      monthlyRent: formatMoney(agreement.monthlyRent, agreement.currency),
      deposit: formatMoney(agreement.depositAmount, agreement.currency),
      terms: agreement.terms,
    }),
  };
}

async function storeVersion(input: { documentId?: string; title: string; contractId: string; studentId: string; propertyId: string; storageKey: string; fileName: string; pdf: Uint8Array }) {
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
    return document;
  }
  return db.document.create({
    data: {
      title: input.title,
      category: "RENTAL_AGREEMENT",
      contractId: input.contractId,
      studentId: input.studentId,
      propertyId: input.propertyId,
      versions: { create: { ...version, version: 1 } },
    },
  });
}

export async function generateContractDocument(contractId: string) {
  const { contract, pdf } = await renderContractPdf(contractId);
  return storeVersion({
    title: `Rental agreement ${contract.agreement.reference}`,
    contractId,
    studentId: contract.studentId,
    propertyId: contract.agreement.propertyId,
    storageKey: `contracts/${contractId}/draft.pdf`,
    fileName: `${contract.agreement.reference}.pdf`,
    pdf,
  });
}

export async function sendContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const existing = await getContract(actor, id);
  const settings = await getSettings();
  // Claim before calling the provider, so a double click cannot create two envelopes.
  const { count } = await db.contract.updateMany({
    where: { id, status: "DRAFT", envelopeId: null },
    data: { status: "SENT", sentAt: new Date(), expiresAt: addDays(new Date(), settings.contractExpiryDays) },
  });
  if (count === 0) throw new ConflictError("This contract has already been sent.");
  try {
    const { pdf } = await renderContractPdf(id);
    const envelopeId = await getESignature().createEnvelope({
      subject: `Rental agreement ${existing.agreement.reference}`,
      fileName: `${existing.agreement.reference}.pdf`,
      pdf,
      signerName: existing.student.user.name,
      signerEmail: existing.student.user.email,
    });
    await db.contract.update({ where: { id }, data: { envelopeId } });
  } catch (error) {
    await db.contract.update({ where: { id }, data: { status: "DRAFT", sentAt: null, expiresAt: null } });
    throw error;
  }
  await audit(actor, { action: "contract.sent", entityType: "Contract", entityId: id });
  await notify({
    userId: existing.student.userId,
    type: "contract.sent",
    title: "Your rental agreement is ready to sign",
    body: "Please review and sign your rental agreement.",
    link: "/student/agreement",
    dedupeKey: `contract-sent:${id}`,
  });
}

export async function cancelContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const contract = await getContract(actor, id);
  if (contract.status === "SIGNED" || contract.status === "CANCELLED") throw new ConflictError("This contract can no longer be cancelled.");
  if (contract.envelopeId && contract.status !== "EXPIRED") await getESignature().voidEnvelope(contract.envelopeId, "Cancelled by staff");
  await db.contract.update({ where: { id }, data: { status: "CANCELLED" } });
  await audit(actor, { action: "contract.cancelled", entityType: "Contract", entityId: id });
}

export async function reissueContract(actor: Actor, id: string) {
  assertCan(actor, "contracts.write");
  const contract = await getContract(actor, id);
  if (contract.status !== "CANCELLED" && contract.status !== "EXPIRED") throw new ConflictError("Cancel this contract before reissuing it.");
  if (contract.agreement.allocation.status !== "RESERVED") throw new ConflictError("The allocation is no longer reserved.");
  const fresh = await db.contract.create({ data: { rentalAgreementId: contract.rentalAgreementId, studentId: contract.studentId } });
  await generateContractDocument(fresh.id);
  await audit(actor, { action: "contract.reissued", entityType: "Contract", entityId: fresh.id });
  return fresh;
}

const RANK: Record<EnvelopeStatus, number> = { SENT: 1, VIEWED: 2, PARTIALLY_SIGNED: 3, SIGNED: 4, EXPIRED: 5, CANCELLED: 5 };
const CURRENT_RANK: Record<ContractStatus, number> = { DRAFT: 0, SENT: 1, VIEWED: 2, PARTIALLY_SIGNED: 3, SIGNED: 6, EXPIRED: 6, CANCELLED: 6 };

// Webhooks can arrive out of order, so a status may only ever move forward.
export async function handleEsignWebhook(rawBody: string, headers: Headers) {
  const provider = getESignature();
  const event = await provider.parseWebhook(rawBody, headers);
  const source = provider.key === "sandbox" ? "sandbox-esign" : provider.key;
  if (!(await beginWebhook(source, event.eventId, event.type))) return { duplicate: true };
  try {
    const contract = await db.contract.findUnique({ where: { envelopeId: event.envelopeId } });
    if (!contract || !event.status || RANK[event.status] <= CURRENT_RANK[contract.status]) {
      await finishWebhook(source, event.eventId, "IGNORED");
      return { ignored: true };
    }
    if (event.status === "SIGNED") await completeSigning(contract.id, event.envelopeId);
    else {
      await db.contract.update({
        where: { id: contract.id },
        data: { status: event.status, ...(event.status === "VIEWED" ? { viewedAt: new Date() } : {}) },
      });
    }
    await finishWebhook(source, event.eventId, "PROCESSED");
    return { processed: true };
  } catch (error) {
    await finishWebhook(source, event.eventId, "FAILED", error instanceof Error ? error.message : "Unknown error");
    throw error;
  }
}

async function completeSigning(contractId: string, envelopeId: string) {
  const contract = await db.contract.findUniqueOrThrow({
    where: { id: contractId },
    include: { agreement: { include: { allocation: true } }, documents: true },
  });
  const original = contract.documents[0];
  const pdf = await getESignature().downloadSigned(envelopeId, async () => (await renderContractPdf(contractId)).pdf);
  await storeVersion({
    documentId: original?.id,
    title: `Signed rental agreement ${contract.agreement.reference}`,
    contractId,
    studentId: contract.studentId,
    propertyId: contract.agreement.propertyId,
    storageKey: `contracts/${contractId}/signed.pdf`,
    fileName: `${contract.agreement.reference}-signed.pdf`,
    pdf,
  });
  const settings = await getSettings();
  const { agreement } = contract;
  await db.$transaction(async (tx) => {
    const { count } = await tx.contract.updateMany({ where: { id: contractId, status: { not: "SIGNED" } }, data: { status: "SIGNED", signedAt: new Date() } });
    if (count === 0) return;
    await tx.rentalAgreement.update({ where: { id: agreement.id }, data: { status: "ACTIVE" } });
    await tx.roomAllocation.update({ where: { id: agreement.allocationId }, data: { status: "ACTIVE" } });
    await tx.student.update({ where: { id: contract.studentId }, data: { status: "ACTIVE" } });
    await tx.rentSchedule.upsert({
      where: { rentalAgreementId: agreement.id },
      update: {},
      create: {
        rentalAgreementId: agreement.id,
        studentId: contract.studentId,
        monthlyAmount: agreement.monthlyRent,
        currency: agreement.currency,
        dueDay: settings.rentDueDay,
        startDate: agreement.startDate,
        endDate: agreement.endDate,
      },
    });
    await audit("system", { action: "contract.signed", entityType: "Contract", entityId: contractId }, tx);
  });
  const schedule = await db.rentSchedule.findUniqueOrThrow({ where: { rentalAgreementId: agreement.id } });
  await generateInvoices(todayIn(settings.timeZone), { scheduleId: schedule.id });
  await notifyManagers(agreement.propertyId, {
    type: "contract.signed",
    title: "Rental agreement signed",
    body: `Agreement ${agreement.reference} has been signed.`,
    link: `/bo/contracts/${contractId}`,
    dedupeKey: `contract-signed:${contractId}`,
  });
  await emitEvent("contract.signed", { contractId });
  logger.info("Contract signed", { contractId });
}

export async function expireContracts(now = new Date()) {
  const { count } = await db.contract.updateMany({
    where: { status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] }, expiresAt: { lt: now } },
    data: { status: "EXPIRED" },
  });
  return { expired: count };
}

// The student's current agreement and contract, for the portal.
export async function studentAgreement(actor: Actor) {
  if (!actor.studentId) throw new NotFoundError();
  const contract = await db.contract.findFirst({ where: { studentId: actor.studentId }, include: contractInclude, orderBy: { createdAt: "desc" } });
  if (!contract) return null;
  const signingUrl = contract.envelopeId && ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(contract.status) ? getESignature().signingUrl(contract.envelopeId) : null;
  return { contract, signingUrl };
}
