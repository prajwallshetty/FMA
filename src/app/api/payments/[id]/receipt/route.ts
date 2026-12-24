import type { NextRequest } from "next/server";
import { authedRoute, redirectTo } from "@/lib/route";
import { documentDownloadUrl } from "@/modules/documents/service";
import { receiptDocumentFor } from "@/modules/rent/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return authedRoute(async (actor) => {
    const document = await receiptDocumentFor(actor, id);
    return redirectTo(await documentDownloadUrl(actor, document.id));
  });
}
