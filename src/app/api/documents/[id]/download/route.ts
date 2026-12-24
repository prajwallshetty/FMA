import type { NextRequest } from "next/server";
import { authedRoute, redirectTo } from "@/lib/route";
import { documentDownloadUrl } from "@/modules/documents/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const version = Number(request.nextUrl.searchParams.get("version")) || undefined;
  const inline = request.nextUrl.searchParams.get("inline") === "1";
  return authedRoute(async (actor) => redirectTo(await documentDownloadUrl(actor, id, { version, inline })));
}
