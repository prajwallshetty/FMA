import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/crypto";
import { env } from "@/lib/env";
import { runDailyJobs, runDueAutomations } from "@/modules/jobs/service";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = env("CRON_SECRET");
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ results: await runDailyJobs(), automations: await runDueAutomations() });
}
