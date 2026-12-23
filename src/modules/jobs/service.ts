import "server-only";
import { db } from "@/lib/database/client";
import { isoDate, todayIn } from "@/lib/format";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";
import { generateCleaningDuties, markMissedDuties } from "@/modules/cleaning/duties";
import { runReminders } from "@/modules/messaging/reminders";
import { closeAllocation } from "@/modules/allocations/service";
import { expireContracts } from "@/modules/contracts/service";
import { expireInvitations } from "@/modules/invitations/service";
import { deliverNotifications } from "@/modules/notifications/service";
import { generateInvoices, processOverdue } from "@/modules/rent/service";
import type { Prisma } from "@/generated/prisma/client";

async function endDueAllocations(today: Date) {
  const due = await db.roomAllocation.findMany({ where: { status: "ACTIVE", endDate: { lte: today } }, select: { id: true } });
  for (const { id } of due) await closeAllocation(id, null);
  return { ended: due.length };
}

async function cleanup() {
  const now = new Date();
  const [sessions, tokens, buckets] = await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.authToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
  ]);
  return { sessions: sessions.count, tokens: tokens.count, buckets: buckets.count };
}

const JOBS: Record<string, (today: Date) => Promise<Prisma.InputJsonValue>> = {
  "end-allocations": endDueAllocations,
  "generate-invoices": (today) => generateInvoices(today),
  "process-overdue": processOverdue,
  "generate-cleaning-duties": generateCleaningDuties,
  "mark-missed-duties": markMissedDuties,
  "expire-contracts": () => expireContracts(),
  "expire-invitations": () => expireInvitations(),
  // The hourly /api/cron/reminders call is what honours each reminder's send time;
  // this daily run is the safety net if that call is not scheduled.
  "send-reminders": () => runReminders(),
  "deliver-notifications": () => deliverNotifications(500),
  cleanup,
};

export const JOB_NAMES = Object.keys(JOBS);

// (job, periodKey) is unique, so a repeated trigger on one day runs nothing.
// A failed run is cleared to allow a retry.
export async function runJob(name: string, today: Date, options: { force?: boolean } = {}) {
  const job = JOBS[name];
  if (!job) throw new Error(`Unknown job ${name}`);
  const periodKey = options.force ? `${isoDate(today)}:${Date.now()}` : isoDate(today);
  await db.jobRun.deleteMany({ where: { job: name, periodKey, status: "FAILED" } });
  const { count } = await db.jobRun.createMany({ data: [{ job: name, periodKey }], skipDuplicates: true });
  if (count === 0) return { job: name, skipped: true };
  try {
    const result = await job(today);
    await db.jobRun.update({ where: { job_periodKey: { job: name, periodKey } }, data: { status: "SUCCEEDED", result, finishedAt: new Date() } });
    return { job: name, result };
  } catch (error) {
    logger.error("Job failed", { job: name, error });
    await db.jobRun.update({
      where: { job_periodKey: { job: name, periodKey } },
      data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error", finishedAt: new Date() },
    });
    return { job: name, failed: true };
  }
}

export async function runDailyJobs(options: { force?: boolean } = {}) {
  const today = todayIn((await getSettings()).timeZone);
  const results = [];
  for (const name of JOB_NAMES) results.push(await runJob(name, today, options));
  return results;
}

export const recentJobRuns = () => db.jobRun.findMany({ orderBy: { startedAt: "desc" }, take: 12 });
