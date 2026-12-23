import "server-only";
import { audit } from "@/lib/audit";
import { newToken, sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { appUrl } from "@/lib/env";
import { DomainError, NotFoundError } from "@/lib/errors";
import { addDays } from "@/lib/format";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { enforceRateLimit } from "@/lib/rate-limit";

// A student's personal sign-in link. Anyone holding it can open that student's
// account, so it is treated like a password: only a hash is stored, it expires,
// it can be revoked at any time, and issuing a new one retires the old one.
export const ACCESS_LINK_DAYS = 30;

export const accessLinkUrl = (token: string) => `${appUrl()}/access/${token}`;

async function visibleStudent(actor: Actor, studentId: string) {
  const student = await db.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(actor)] }, select: { id: true, user: { select: { isActive: true } } } });
  if (!student) throw new NotFoundError();
  return student;
}

/** Creates a fresh link and returns the only copy of the raw token. */
export async function createAccessLink(actor: Actor, studentId: string) {
  assertCan(actor, "students.write");
  const student = await visibleStudent(actor, studentId);
  if (!student.user.isActive) throw new DomainError("This account is suspended, so a link cannot be issued.");
  await enforceRateLimit(`access-link:${studentId}`, 10, 3600);
  const token = newToken();
  const expiresAt = addDays(new Date(), ACCESS_LINK_DAYS);
  await db.$transaction([
    db.studentAccessLink.updateMany({ where: { studentId, revokedAt: null }, data: { revokedAt: new Date() } }),
    db.studentAccessLink.create({ data: { studentId, tokenHash: sha256(token), expiresAt, createdById: actor.userId } }),
  ]);
  await audit(actor, { action: "student.access_link_created", entityType: "Student", entityId: studentId });
  return { url: accessLinkUrl(token), expiresAt };
}

export async function revokeAccessLink(actor: Actor, studentId: string) {
  assertCan(actor, "students.write");
  await visibleStudent(actor, studentId);
  const { count } = await db.studentAccessLink.updateMany({ where: { studentId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count > 0) await audit(actor, { action: "student.access_link_revoked", entityType: "Student", entityId: studentId });
  return count;
}

/** Status for the staff panel. Never includes the token, which is not stored. */
export async function accessLinkStatus(actor: Actor, studentId: string) {
  await visibleStudent(actor, studentId);
  const link = await db.studentAccessLink.findFirst({ where: { studentId, revokedAt: null }, orderBy: { createdAt: "desc" } });
  if (!link) return { state: "none" as const };
  return {
    state: link.expiresAt < new Date() ? ("expired" as const) : ("active" as const),
    expiresAt: link.expiresAt,
    createdAt: link.createdAt,
    lastUsedAt: link.lastUsedAt,
    useCount: link.useCount,
  };
}

async function findUsable(token: string) {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const link = await db.studentAccessLink.findUnique({
    where: { tokenHash: sha256(token) },
    include: { student: { include: { user: { select: { id: true, name: true, isActive: true } } } } },
  });
  if (!link || link.revokedAt || link.expiresAt < new Date() || !link.student.user.isActive) return null;
  return link;
}

/** Read-only: opening the page must not use the link up (mail and chat apps prefetch). */
export async function previewAccessLink(token: string, ip: string) {
  await enforceRateLimit(`access-preview:${ip}`, 60, 900);
  const link = await findUsable(token);
  return link ? { name: link.student.user.name.split(" ")[0] } : null;
}

/** Called only from the confirm button. Returns the user to sign in as. */
export async function redeemAccessLink(token: string, ip: string) {
  await enforceRateLimit(`access-redeem:${ip}`, 20, 900);
  const link = await findUsable(token);
  if (!link) throw new DomainError("This link is no longer valid. Ask your accommodation team for a new one.");
  await db.studentAccessLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date(), useCount: { increment: 1 } } });
  await db.auditLog.create({
    data: { actorId: link.student.user.id, actorLabel: link.student.user.name, action: "student.access_link_used", entityType: "Student", entityId: link.studentId, ipAddress: ip },
  });
  return link.student.user.id;
}
