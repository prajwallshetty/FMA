import "server-only";
import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/session";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type { Actor } from "@/lib/permissions/actor";

// Session and error mapping for authenticated GET routes. Forbidden and missing
// records look the same from outside.
export async function authedRoute(handler: (actor: Actor) => Promise<Response>) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return await handler(actor);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return NextResponse.json({ error: "Not found" }, { status: 404 });
    throw error;
  }
}

/**
 * A redirect without a host name, so the browser stays on the address it is
 * using. request.url cannot be used for this: behind a proxy it holds the
 * server's internal address, which nobody outside can open.
 */
export const redirectTo = (url: string) => new Response(null, { status: 302, headers: { Location: url } });
