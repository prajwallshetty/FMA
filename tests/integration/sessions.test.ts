import { beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "@/lib/auth/crypto";
import { issueSession, resolveSession } from "@/lib/auth/resolve";
import { db } from "@/lib/database/client";
import { makeActor, resetDatabase } from "../helpers";

describe("sessions after a single password sign-in", () => {
  beforeEach(resetDatabase);

  it.each(["ADMIN", "STAFF", "LANDLORD", "STUDENT", "CLEANER"] as const)("a new %s session is usable straight away", async (role) => {
    const actor = await makeActor(role);
    const { token, maxAgeSeconds } = await issueSession(actor.userId);
    const state = await resolveSession(token);
    expect(state.kind).toBe("active");
    if (state.kind === "active") expect(state.actor.role).toBe(role);
    expect(maxAgeSeconds).toBe(7 * 86_400);
  });

  it("stores only a hash of the token, never the token", async () => {
    const actor = await makeActor("ADMIN");
    const { token } = await issueSession(actor.userId);
    const stored = await db.session.findFirstOrThrow({ where: { userId: actor.userId } });
    expect(stored.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it("rejects unknown, expired and deleted sessions", async () => {
    const actor = await makeActor("ADMIN");
    expect(await resolveSession("not-a-token")).toEqual({ kind: "none" });
    expect(await resolveSession(undefined)).toEqual({ kind: "none" });
    const { token } = await issueSession(actor.userId);
    await db.session.updateMany({ where: { userId: actor.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await resolveSession(token)).toEqual({ kind: "none" });
    const again = await issueSession(actor.userId);
    await db.session.deleteMany({ where: { userId: actor.userId } });
    expect(await resolveSession(again.token)).toEqual({ kind: "none" });
  });

  it("slides the expiry forward for active use, including admins", async () => {
    const actor = await makeActor("ADMIN");
    const { token } = await issueSession(actor.userId);
    const old = new Date(Date.now() - 2 * 3_600_000);
    await db.session.updateMany({ where: { userId: actor.userId }, data: { lastSeenAt: old, expiresAt: new Date(Date.now() + 3_600_000) } });
    expect((await resolveSession(token)).kind).toBe("active");
    const row = await db.session.findFirstOrThrow({ where: { userId: actor.userId } });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  });

  it("stops working for a deactivated account", async () => {
    const actor = await makeActor("STAFF");
    const { token } = await issueSession(actor.userId);
    await db.user.update({ where: { id: actor.userId }, data: { isActive: false } });
    expect(await resolveSession(token)).toEqual({ kind: "none" });
  });
});
