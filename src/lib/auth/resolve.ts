import "server-only";
import { db, type Tx } from "@/lib/database/client";
import type { Actor } from "@/lib/permissions/actor";
import { loadActor } from "./actor";
import { newToken, sha256 } from "./crypto";

// Session lifecycle without any Next.js request APIs, so it can be tested.
// One password sign-in is the whole login. Every role gets the same session:
// a random token in an HttpOnly cookie whose hash is stored server-side, so it
// can be revoked, and which slides forward while the person keeps using it.
const LIFETIME_MS = 7 * 86_400_000;
const TOUCH_INTERVAL_MS = 3_600_000;

export type SessionState =
  | { kind: "none" }
  | { kind: "active"; actor: Actor; sessionId: string };

const NONE: SessionState = { kind: "none" };

export async function issueSession(userId: string, meta: { ipAddress?: string; userAgent?: string } = {}, client: Tx | typeof db = db) {
  const token = newToken();
  await client.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + LIFETIME_MS),
      ...meta,
    },
  });
  return { token, maxAgeSeconds: Math.floor(LIFETIME_MS / 1000) };
}

export async function resolveSession(token: string | undefined): Promise<SessionState> {
  if (!token) return NONE;
  const session = await db.session.findUnique({ where: { tokenHash: sha256(token) } });
  if (!session || session.expiresAt < new Date()) return NONE;
  const actor = await loadActor(session.userId);
  if (!actor) return NONE;

  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + LIFETIME_MS) },
    });
  }
  return { kind: "active", actor, sessionId: session.id };
}
