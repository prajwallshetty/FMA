import { NextResponse, type NextRequest } from "next/server";
import { NotFoundError } from "@/lib/errors";
import { authedRoute } from "@/lib/route";
import { exportPersonalData } from "@/modules/privacy/service";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ person: string; id: string }> }) {
  const { person, id } = await params;
  return authedRoute(async (actor) => {
    if (person !== "student" && person !== "landlord") throw new NotFoundError();
    const data = await exportPersonalData(actor, person, id);
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${person}-data-${id}.json"` },
    });
  });
}
