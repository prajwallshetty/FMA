import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { safeEqual } from "@/lib/auth/crypto";
import { env } from "@/lib/env";
import { importReport } from "@/modules/verification/service";

// CI posts its test reports here. See scripts/verify/collect.ts.
export async function POST(request: NextRequest) {
  const secret = env("VERIFICATION_TOKEN");
  if (!secret || secret.length < 32 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await importReport(await request.json(), "CI"));
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError) return NextResponse.json({ error: "Not a valid report" }, { status: 400 });
    throw error;
  }
}
