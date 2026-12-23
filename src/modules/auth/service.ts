import "server-only";
import { addHours } from "./time";
import { dummyHash, hashPassword, newToken, sha256, verifyPassword } from "@/lib/auth/crypto";
import { audit, auditUser } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { appUrl } from "@/lib/env";
import { DomainError } from "@/lib/errors";
import { getEmailProvider } from "@/lib/integrations/email";
import { logger } from "@/lib/logger";
import { enforceRateLimit, refundAttempt } from "@/lib/rate-limit";

// Accounts are only created by invitation (modules/invitations). This module
// signs people in and resets passwords for accounts that are already active.
const RESET_HOURS = 1;

const INVALID_LOGIN = "Incorrect email or password.";

// Reset mail is sent directly and not stored in Notification, because the body
// holds a live token.
async function sendMail(to: string, subject: string, text: string) {
  try {
    await getEmailProvider().send({ to, subject, text });
  } catch (error) {
    logger.error("Auth email failed", { subject, error });
  }
}

export async function authenticate(email: string, password: string, ip: string) {
  // Counted before the password is checked, so many guesses at once are limited
  // too. A correct sign-in gives its attempt back: only failures lock anyone out.
  const limits = [`login-ip:${ip}`, `login-account:${sha256(email)}`];
  await enforceRateLimit(limits[0], 30, 900);
  await enforceRateLimit(limits[1], 10, 900);
  const user = await db.user.findUnique({ where: { email } });
  const valid = await verifyPassword(user?.passwordHash ?? (await dummyHash()), password);
  if (!user || !user.passwordHash || !valid || !user.isActive) {
    // Only for accounts that exist: what strangers type into the form is not ours to keep.
    if (user) await auditUser(user, "user.sign_in_failed", ip);
    throw new DomainError(INVALID_LOGIN);
  }
  if (!user.emailVerifiedAt) throw new DomainError("This account has not been activated. Use the invitation link that was emailed to you.");
  await Promise.all(limits.map(refundAttempt));
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await db.authToken.deleteMany({ where: { userId: user.id, type: "PASSWORD_RESET", usedAt: null } });
  await auditUser(user, "user.signed_in", ip);
  return user.id;
}

async function consumeResetToken(token: string) {
  const record = await db.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.type !== "PASSWORD_RESET" || record.usedAt || record.expiresAt < new Date()) {
    throw new DomainError("This link is invalid or has expired.");
  }
  const claim = await db.authToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claim.count === 0) throw new DomainError("This link is invalid or has expired.");
  return record;
}

export async function requestPasswordReset(email: string, ip: string) {
  await enforceRateLimit(`reset:${ip}`, 10, 3600);
  const user = await db.user.findUnique({ where: { email } });
  // Accounts still waiting on an invitation have no password to reset. Letting
  // them through would bypass the invitation's expiry and revocation.
  if (!user || !user.isActive || !user.passwordHash) return;
  const token = newToken();
  await db.authToken.deleteMany({ where: { userId: user.id, type: "PASSWORD_RESET", usedAt: null } });
  await db.authToken.create({ data: { userId: user.id, type: "PASSWORD_RESET", tokenHash: sha256(token), expiresAt: addHours(new Date(), RESET_HOURS) } });
  await sendMail(email, "Reset your password", `Reset your password here:\n\n${appUrl()}/reset-password?token=${token}\n\nThis link expires in one hour. If you did not ask for this, you can ignore this email.`);
}

export async function resetPassword(token: string, password: string) {
  const record = await consumeResetToken(token);
  const passwordHash = await hashPassword(password);
  await db.$transaction([
    db.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    db.session.deleteMany({ where: { userId: record.userId } }),
  ]);
  await audit("system", { action: "user.password_reset", entityType: "User", entityId: record.userId });
}

export async function changePassword(userId: string, current: string, next: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.passwordHash || !(await verifyPassword(user.passwordHash, current))) {
    throw new DomainError("Your current password is incorrect.", { current: "Incorrect password." });
  }
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next) } }),
    db.session.deleteMany({ where: { userId } }),
  ]);
  await auditUser(user, "user.password_changed");
}
