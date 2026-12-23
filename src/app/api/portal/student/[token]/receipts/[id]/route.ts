import { NextResponse, type NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";
import { requireStudentPortal } from "@/modules/access/service";
import { portalDocumentDownloadUrl } from "@/modules/documents/service";
import { portalReceiptDocumentFor } from "@/modules/rent/service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const portal = await requireStudentPortal(token);
  if (!portal) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const document = await portalReceiptDocumentFor(portal.student.id, id);
    const url = await portalDocumentDownloadUrl({ studentId: portal.student.id }, document.id);
    return redirectTo(url);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
