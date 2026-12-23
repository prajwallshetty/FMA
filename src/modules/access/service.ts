import "server-only";
import { randomInt } from "node:crypto";
import { audit } from "@/lib/audit";
import { hmacHex, newToken, safeEqual, sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { appSecret, appUrl } from "@/lib/env";
import { DomainError, NotFoundError } from "@/lib/errors";
import { addDays, formatDateTime } from "@/lib/format";
import { getEmailProvider } from "@/lib/integrations/email";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { landlordScope, studentScope } from "@/lib/permissions/scope";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";
import { AccessSubjectType } from "@/generated/prisma/enums";

export function portalPath(type: AccessSubjectType, token: string) {
  return type === AccessSubjectType.STUDENT ? `/student/${token}` : `/landlord/${token}`;
}

export async function getActiveAccessTokenMeta(subjectType: AccessSubjectType, subjectId: string) {
  return db.accessToken.findFirst({
    where: {
      subjectType,
      ...(subjectType === AccessSubjectType.STUDENT ? { studentId: subjectId } : { landlordId: subjectId }),
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, expiresAt: true, lastAccessedAt: true, accessCount: true, sentAt: true, createdAt: true },
  });
}

export async function generateAccessLink(
  actor: Actor,
  input: { subjectType: AccessSubjectType; subjectId: string; sendEmail?: boolean; actionName?: string },
) {
  if (input.subjectType === AccessSubjectType.STUDENT) {
    assertCan(actor, "students.write");
    const student = await db.student.findFirst({ where: { AND: [{ id: input.subjectId }, studentScope(actor)] } });
    if (!student) throw new NotFoundError();
    return issueForSubject(actor, {
      subjectType: AccessSubjectType.STUDENT,
      studentId: student.id,
      name: student.name,
      email: student.email,
      sendEmail: input.sendEmail ?? true,
      actionName: input.actionName ?? "access_link.generated",
    });
  }

  assertCan(actor, "landlords.write");
  const landlord = await db.landlord.findFirst({ where: { id: input.subjectId, ...landlordScope(actor), archivedAt: null } });
  if (!landlord) throw new NotFoundError();
  return issueForSubject(actor, {
    subjectType: AccessSubjectType.LANDLORD,
    landlordId: landlord.id,
    name: landlord.contactName,
    email: landlord.email,
    sendEmail: input.sendEmail ?? true,
    actionName: input.actionName ?? "access_link.generated",
  });
}

async function issueForSubject(
  actor: Actor,
  target: {
    subjectType: AccessSubjectType;
    studentId?: string;
    landlordId?: string;
    name: string;
    email: string;
    sendEmail: boolean;
    actionName: string;
  },
) {
  const settings = await getSettings();
  const rawToken = newToken();
  const tokenHash = sha256(rawToken);
  const expiresAt = addDays(new Date(), settings.accessLinkExpiryDays);
  const now = new Date();

  const record = await db.$transaction(async (tx) => {
    await tx.accessToken.updateMany({
      where: {
        subjectType: target.subjectType,
        ...(target.studentId ? { studentId: target.studentId } : { landlordId: target.landlordId }),
        revokedAt: null,
      },
      data: { revokedAt: now, revokedById: actor.userId },
    });
    return tx.accessToken.create({
      data: {
        subjectType: target.subjectType,
        studentId: target.studentId,
        landlordId: target.landlordId,
        tokenHash,
        expiresAt,
        createdById: actor.userId,
      },
    });
  });

  const path = portalPath(target.subjectType, rawToken);
  const url = `${appUrl()}${path}`;
  let emailSent = false;

  if (target.sendEmail) {
    try {
      await getEmailProvider().send({
        to: target.email,
        subject: `Your secure ${target.subjectType === "STUDENT" ? "Student" : "Landlord"} Portal link – ${settings.organizationName}`,
        text: [
          `Hello ${target.name},`,
          `Use your personal secure link below to access your ${target.subjectType === "STUDENT" ? "accommodation, rent, cleaning, agreements and maintenance" : "properties, occupancy, maintenance and agreements"} portal:`,
          url,
          `This link expires on ${formatDateTime(expiresAt, settings.timeZone)}. Keep it private and do not share it with anyone.`,
        ].join("\n\n"),
      });
      await db.accessToken.update({ where: { id: record.id }, data: { sentAt: new Date() } });
      emailSent = true;
    } catch (error) {
      logger.error("Failed to email portal access link", { accessTokenId: record.id, error });
    }
  }

  await audit(actor, {
    action: target.actionName,
    entityType: "AccessToken",
    entityId: record.id,
    metadata: { subjectType: target.subjectType, studentId: target.studentId, landlordId: target.landlordId, emailSent },
  });

  return { id: record.id, path, url, expiresAt, emailSent };
}

export async function revokeAccessLinks(actor: Actor, subjectType: AccessSubjectType, subjectId: string) {
  if (subjectType === AccessSubjectType.STUDENT) {
    assertCan(actor, "students.write");
    const student = await db.student.findFirst({ where: { AND: [{ id: subjectId }, studentScope(actor)] } });
    if (!student) throw new NotFoundError();
  } else {
    assertCan(actor, "landlords.write");
    const landlord = await db.landlord.findFirst({ where: { id: subjectId, ...landlordScope(actor) } });
    if (!landlord) throw new NotFoundError();
  }

  const { count } = await db.accessToken.updateMany({
    where: {
      subjectType,
      ...(subjectType === AccessSubjectType.STUDENT ? { studentId: subjectId } : { landlordId: subjectId }),
      revokedAt: null,
    },
    data: { revokedAt: new Date(), revokedById: actor.userId },
  });

  await audit(actor, {
    action: "access_link.revoked",
    entityType: subjectType === AccessSubjectType.STUDENT ? "Student" : "Landlord",
    entityId: subjectId,
    metadata: { revokedCount: count },
  });
  return count;
}

export type PortalContext =
  | {
      type: "STUDENT";
      tokenId: string;
      rawToken: string;
      student: { id: string; name: string; email: string; phone: string | null; status: string };
    }
  | {
      type: "LANDLORD";
      tokenId: string;
      rawToken: string;
      landlord: { id: string; contactName: string; companyName: string | null; email: string; phone: string | null };
    };

export async function inspectAccessToken(rawToken: string, expectedType: AccessSubjectType) {
  if (!rawToken || rawToken.length < 16) return { state: "invalid" as const };
  const record = await db.accessToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { student: true, landlord: true },
  });
  if (!record || record.subjectType !== expectedType) return { state: "invalid" as const };
  if (record.revokedAt) return { state: "revoked" as const };
  if (record.expiresAt < new Date()) return { state: "expired" as const };
  if (expectedType === AccessSubjectType.STUDENT && !record.student) return { state: "invalid" as const };
  if (expectedType === AccessSubjectType.LANDLORD && (!record.landlord || record.landlord.archivedAt)) return { state: "invalid" as const };

  // Record access timestamp cleanly without noisy per-request writes if accessed seconds apart.
  const staleTouch = !record.lastAccessedAt || Date.now() - record.lastAccessedAt.getTime() > 60_000;
  if (staleTouch) {
    await db.accessToken.update({
      where: { id: record.id },
      data: { lastAccessedAt: new Date(), accessCount: { increment: 1 } },
    });
  }

  return { state: "valid" as const, record };
}

export async function requireStudentPortal(rawToken: string) {
  const result = await inspectAccessToken(rawToken, AccessSubjectType.STUDENT);
  if (result.state !== "valid" || !result.record.student) return null;
  return { tokenId: result.record.id, rawToken, student: result.record.student };
}

export async function requireLandlordPortal(rawToken: string) {
  const result = await inspectAccessToken(rawToken, AccessSubjectType.LANDLORD);
  if (result.state !== "valid" || !result.record.landlord) return null;
  return { tokenId: result.record.id, rawToken, landlord: result.record.landlord };
}

// ---------------------------------------------------------------- Sensitive action verification (OTP)

// Keyed, because a plain hash of six digits can be reversed by trying them all.
const codeHash = (accessTokenId: string, purpose: string, code: string) => hmacHex(appSecret(), `portal-otp:${accessTokenId}:${purpose}:${code}`);

export async function sendPortalVerificationCode(rawToken: string, expectedType: AccessSubjectType, purpose: string, ipAddress = "unknown") {
  const result = await inspectAccessToken(rawToken, expectedType);
  if (result.state !== "valid") throw new DomainError("Your access link is invalid or has expired.");
  const { record } = result;
  await enforceRateLimit(`portal-otp:${record.id}`, 8, 900);

  const email = expectedType === AccessSubjectType.STUDENT ? record.student!.email : record.landlord!.email;
  const name = expectedType === AccessSubjectType.STUDENT ? record.student!.name : record.landlord!.contactName;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + 15 * 60_000);

  await db.$transaction([
    db.portalVerification.updateMany({ where: { accessTokenId: record.id, purpose, usedAt: null }, data: { usedAt: new Date() } }),
    db.portalVerification.create({ data: { accessTokenId: record.id, purpose, codeHash: codeHash(record.id, purpose, code), expiresAt } }),
  ]);

  const settings = await getSettings();
  const provider = getEmailProvider();
  await provider.send({
    to: email,
    subject: `Verification code: ${code} – ${settings.organizationName}`,
    text: `Hello ${name},\n\nYour 6-digit verification code ${purpose.startsWith("SIGN_") ? "to sign your agreement" : "to change your details"} is:\n\n${code}\n\nThis code expires in 15 minutes. If you did not ask for it, you can ignore this email.`,
  });

  await db.auditLog.create({
    data: {
      accessTokenId: record.id,
      actorLabel: email,
      action: "portal.verification_sent",
      entityType: "PortalVerification",
      metadata: { purpose },
      ipAddress,
    },
  });

  return {
    expiresAt,
    maskedEmail: email.replace(/(^.).*(@.*$)/, "$1***$2"),
    previewCode: provider.key === "sandbox" && process.env.NODE_ENV !== "production" ? code : undefined,
  };
}

export async function verifyAndConsumePortalCode(
  accessTokenId: string,
  purpose: string,
  code: string,
  actorEmail: string,
  ipAddress = "unknown",
) {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) throw new DomainError("Enter the 6-digit verification code.", { verificationCode: "Enter a valid 6-digit code." });

  const latest = await db.portalVerification.findFirst({
    where: { accessTokenId, purpose, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!latest) throw new DomainError("Request a fresh verification code first.", { verificationCode: "No active verification code." });
  // Claim an attempt before comparing, so guesses sent at the same moment all count.
  const claimed = await db.portalVerification.updateMany({ where: { id: latest.id, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } });
  if (claimed.count === 0) throw new DomainError("Too many wrong verification codes. Request a new code.", { verificationCode: "Code locked." });

  if (!safeEqual(latest.codeHash, codeHash(accessTokenId, purpose, cleanCode))) {
    await db.auditLog.create({
      data: { accessTokenId, actorLabel: actorEmail, action: "portal.verification_failed", entityType: "PortalVerification", entityId: latest.id, ipAddress },
    });
    throw new DomainError("That verification code is incorrect.", { verificationCode: "Incorrect verification code." });
  }

  const now = new Date();
  const { count } = await db.portalVerification.updateMany({
    where: { id: latest.id, usedAt: null },
    data: { verifiedAt: now, usedAt: now },
  });
  if (count === 0) throw new DomainError("This verification code has already been used.");

  await db.auditLog.create({
    data: {
      accessTokenId,
      actorLabel: actorEmail,
      action: "portal.verification_succeeded",
      entityType: "PortalVerification",
      entityId: latest.id,
      metadata: { purpose },
      ipAddress,
    },
  });
  return latest;
}
