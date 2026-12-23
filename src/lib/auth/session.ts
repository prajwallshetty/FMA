import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/database/client";
import { sha256 } from "./crypto";
import { issueSession, resolveSession } from "./resolve";
import { ROLE_HOME, type Actor } from "@/lib/permissions/actor";
import type { RoleName } from "@/generated/prisma/enums";

export const SESSION_COOKIE = "sams_session";

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? "unknown";
}

export async function requestMeta() {
  const h = await headers();
  return { ipAddress: await clientIp(), userAgent: h.get("user-agent")?.slice(0, 200) };
}

export async function setSessionCookie(token: string, maxAgeSeconds: number) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export async function createSession(userId: string) {
  const { token, maxAgeSeconds } = await issueSession(userId, await requestMeta());
  await setSessionCookie(token, maxAgeSeconds);
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(SESSION_COOKIE);
}

// Cached per request, so a page and its layout share one lookup.
export const getSessionState = cache(async () => resolveSession((await cookies()).get(SESSION_COOKIE)?.value));

// Null for anyone without a usable session. Every permission check starts here.
export const getActor = cache(async (): Promise<Actor | null> => {
  const state = await getSessionState();
  return state.kind === "active" ? state.actor : null;
});

export async function requireActor(...roles: RoleName[]): Promise<Actor> {
  const state = await getSessionState();
  if (state.kind !== "active") redirect("/login");
  if (roles.length > 0 && !roles.includes(state.actor.role)) redirect(ROLE_HOME[state.actor.role]);
  return state.actor;
}
