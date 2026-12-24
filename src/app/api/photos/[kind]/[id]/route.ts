import type { NextRequest } from "next/server";
import { authedRoute, redirectTo } from "@/lib/route";
import { photoUrl } from "@/modules/documents/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  return authedRoute(async (actor) => redirectTo(await photoUrl(actor, kind, id)));
}
