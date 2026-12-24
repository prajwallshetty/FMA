import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { systemHealth } from "@/modules/monitoring/service";

/**
 * Anyone may ask whether the system is up. A monitor that sends
 * "Authorization: Bearer <CRON_SECRET>" also learns whether jobs, emails and
 * automations are working, and gets status 503 when one of them is not.
 */
export async function GET(request: NextRequest) {
  try {
    const secret = env("CRON_SECRET");
    if (secret && safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
      const checks = await systemHealth();
      const ok = checks.every((c) => c.ok);
      return NextResponse.json({ status: ok ? "ok" : "degraded", checks }, { status: ok ? 200 : 503 });
    }
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok" });
  } catch (error) {
    logger.error("Health check failed", { error });
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }
}
