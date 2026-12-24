import { NextResponse, type NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";
import { requireLandlordPortal } from "@/modules/access/service";
import { markContractViewed } from "@/modules/contracts/service";
import { portalDocumentDownloadUrl } from "@/modules/documents/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const portal = await requireLandlordPortal(token);
  if (!portal) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const inline = request.nextUrl.searchParams.get("inline") === "1";
  try {
    const url = await portalDocumentDownloadUrl({ landlordId: portal.landlord.id }, id, { inline });
    await markContractViewed({ landlordId: portal.landlord.id }, id);
    return redirectTo(url);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
