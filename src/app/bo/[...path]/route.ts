import type { NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";
import { getActor } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions/actor";

// Notifications and actions link to /bo/...; this resolves to the viewer's area.
export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const actor = await getActor();
  if (!actor) return redirectTo("/login");
  const area = actor.role === "ADMIN" ? "admin" : actor.role === "MANAGER" ? "manager" : null;
  const safe = path.filter((p) => /^[\w-]+$/.test(p)).join("/");
  return redirectTo(area ? `/${area}/${safe}` : ROLE_HOME[actor.role]);
}
