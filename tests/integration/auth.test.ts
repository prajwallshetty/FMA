import { readFileSync, rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { hashPassword, sha256 } from "@/lib/auth/crypto";
import { loadActor } from "@/lib/auth/actor";
import { db } from "@/lib/database/client";
import { logger } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit";
import { authenticate, changePassword, requestPasswordReset, resetPassword } from "@/modules/auth/service";
import { setUserActive } from "@/modules/users/service";
import { makeActor, resetDatabase } from "../helpers";

const MAIL = `${process.env.SANDBOX_DIR}/sandbox-mail.log`;
const mails = () => {
  try {
    return readFileSync(MAIL, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const lastLink = () => mails().at(-1)?.text.match(/token=([\w-]+)/)?.[1] as string;

async function activeUser(role: "ADMIN" | "MANAGER", password = "right-password-1") {
  const actor = await makeActor(role);
  await db.user.update({ where: { id: actor.userId }, data: { passwordHash: await hashPassword(password) } });
  return actor;
}

describe("authentication", () => {
  beforeEach(async () => {
    await resetDatabase();
    rmSync(MAIL, { force: true });
  });

  it("signs in an activated account and stores only an Argon2id hash", async () => {
    const actor = await activeUser("MANAGER");
    expect(await authenticate(actor.email, "right-password-1", "1.1.1.1")).toBe(actor.userId);
    const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain("right-password");
  });

  it("does not let an account that is still waiting on its invitation sign in", async () => {
    const actor = await makeActor("MANAGER");
    await db.user.update({ where: { id: actor.userId }, data: { emailVerifiedAt: null } });
    await expect(authenticate(actor.email, "", "1.1.1.2")).rejects.toThrow("Incorrect email or password.");
  });

  it("rejects wrong passwords, unknown accounts and suspended accounts with one message", async () => {
    const actor = await activeUser("MANAGER");
    await expect(authenticate(actor.email, "wrong-password", "1.1.1.4")).rejects.toThrow("Incorrect email or password.");
    await expect(authenticate("missing@test.local", "x", "1.1.1.4")).rejects.toThrow("Incorrect email or password.");
    await db.user.update({ where: { id: actor.userId }, data: { isActive: false } });
    await expect(authenticate(actor.email, "right-password-1", "1.1.1.4")).rejects.toThrow("Incorrect email or password.");
    expect(await loadActor(actor.userId)).toBeNull();
  });

  it("locks an account out after repeated failures", async () => {
    const actor = await activeUser("MANAGER");
    for (let i = 0; i < 10; i++) await authenticate(actor.email, "bad", `2.2.2.${i}`).catch(() => {});
    await expect(authenticate(actor.email, "bad", "2.2.3.1")).rejects.toThrow(/Too many/);
  });

  it("never locks out someone who signs in correctly, however often", async () => {
    const actor = await activeUser("MANAGER");
    for (let i = 0; i < 12; i++) expect(await authenticate(actor.email, "right-password-1", "2.2.4.1")).toBe(actor.userId);
    // Correct sign-ins do not wipe out failed ones either.
    for (let i = 0; i < 9; i++) await authenticate(actor.email, "bad", "2.2.4.2").catch(() => {});
    await authenticate(actor.email, "right-password-1", "2.2.4.1");
    await authenticate(actor.email, "bad", "2.2.4.2").catch(() => {});
    await expect(authenticate(actor.email, "right-password-1", "2.2.4.1")).rejects.toThrow(/Too many/);
  });

  it("rate limits atomically under concurrency", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => consumeRateLimit("burst", 5, 60)));
    expect(results.filter(Boolean)).toHaveLength(5);
  });

  it("uses a reset token once, stores only its hash, and revokes sessions", async () => {
    const actor = await activeUser("MANAGER");
    await db.session.create({ data: { userId: actor.userId, tokenHash: sha256("old"), expiresAt: new Date(Date.now() + 86400000) } });
    await requestPasswordReset(actor.email, "3.3.3.3");
    const token = lastLink();
    expect(await db.authToken.count({ where: { tokenHash: token } })).toBe(0);
    await resetPassword(token, "brand-new-password");
    expect(await db.session.count({ where: { userId: actor.userId } })).toBe(0);
    await expect(resetPassword(token, "another-password-2")).rejects.toThrow(/invalid or has expired/);
    expect(await authenticate(actor.email, "brand-new-password", "3.3.3.3")).toBe(actor.userId);
  });

  it("sends no reset link to an account that has not accepted its invitation", async () => {
    const pending = await makeActor("MANAGER");
    await requestPasswordReset(pending.email, "3.3.3.4");
    expect(mails()).toHaveLength(0);
    expect(await db.authToken.count({ where: { userId: pending.userId } })).toBe(0);
  });

  it("does not accept an invitation-type token as a reset token", async () => {
    const actor = await makeActor("MANAGER");
    await db.authToken.create({ data: { userId: actor.userId, type: "INVITE", tokenHash: sha256("legacy-invite"), expiresAt: new Date(Date.now() + 86400000) } });
    await expect(resetPassword("legacy-invite", "brand-new-password")).rejects.toThrow(/invalid or has expired/);
  });

  it("rejects expired reset tokens", async () => {
    const actor = await activeUser("MANAGER");
    await requestPasswordReset(actor.email, "4.4.4.4");
    const token = lastLink();
    await db.authToken.updateMany({ where: { userId: actor.userId }, data: { expiresAt: new Date(0) } });
    await expect(resetPassword(token, "brand-new-password")).rejects.toThrow(/expired/);
  });

  it("needs the current password to change it, and revokes sessions", async () => {
    const actor = await activeUser("MANAGER");
    await db.session.create({ data: { userId: actor.userId, tokenHash: sha256("s1"), expiresAt: new Date(Date.now() + 86400000) } });
    await expect(changePassword(actor.userId, "nope", "new-password-123")).rejects.toThrow(/incorrect/i);
    await changePassword(actor.userId, "right-password-1", "new-password-123");
    expect(await db.session.count({ where: { userId: actor.userId } })).toBe(0);
  });

  it("revokes sessions immediately when an account is suspended", async () => {
    const admin = await makeActor("ADMIN");
    const target = await makeActor("MANAGER");
    await db.session.create({ data: { userId: target.userId, tokenHash: sha256("s2"), expiresAt: new Date(Date.now() + 86400000) } });
    await setUserActive(admin, target.userId, false);
    expect(await db.session.count({ where: { userId: target.userId } })).toBe(0);
    await expect(setUserActive(admin, admin.userId, false)).rejects.toThrow(/own account/);
  });

  it("redacts secrets from logs", () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = (line: string) => lines.push(line);
    logger.info("x", { password: "p", nested: { apiKey: "k", token: "t" }, safe: "ok" });
    console.log = original;
    expect(lines[0]).not.toMatch(/"p"|"k"|"t"/);
    expect(lines[0]).toContain('"safe":"ok"');
  });
});
