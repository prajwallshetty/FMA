import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/crypto";
import { env } from "@/lib/env";
import { runDueAutomations, watchDailyJobs } from "@/modules/jobs/service";
import { runScheduledReminders } from "@/modules/messaging/reminders";
import { watchOperations } from "@/modules/monitoring/service";

export const maxDuration = 300;

// Call this every hour (any scheduler that can send a Bearer header works).
// Each reminder is sent once at its configured local time; running it more often
// than that, or twice at once, never produces a duplicate. Automations that have
// become due run in the same call.
export async function GET(request: NextRequest) {
  const secret = env("CRON_SECRET");
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ...(await runScheduledReminders()), automations: await runDueAutomations(), watch: await watchDailyJobs(), operations: await watchOperations() });
}
