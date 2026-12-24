import { NextResponse, type NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";
import { requireLandlordPortal } from "@/modules/access/service";
import { portalPhotoUrl } from "@/modules/documents/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; kind: string; id: string }> }) {
  const { token, kind, id } = await params;
  const portal = await requireLandlordPortal(token);
  if (!portal) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const url = await portalPhotoUrl({ landlordId: portal.landlord.id }, kind, id);
    return redirectTo(url);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
