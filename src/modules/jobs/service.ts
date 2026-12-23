import "server-only";
import { db } from "@/lib/database/client";
import { isoDate, todayIn } from "@/lib/format";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";
import { closeAllocation } from "@/modules/allocations/service";
import { generateDueCleaningTasks, markMissedCleaning } from "@/modules/cleaning/service";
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
  const [sessions, tokens, accessTokens, buckets] = await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.authToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.portalVerification.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
    // The reminder job runs hourly; a month of its runs is plenty to diagnose with.
    db.jobRun.deleteMany({ where: { job: "send-reminders", startedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } }),
  ]);
  return { sessions: sessions.count, tokens: tokens.count, verifications: accessTokens.count, buckets: buckets.count };
}

const JOBS: Record<string, (today: Date) => Promise<Prisma.InputJsonValue>> = {
  "end-allocations": endDueAllocations,
  "generate-invoices": (today) => generateInvoices(today),
  "process-overdue": processOverdue,
  "generate-cleaning": () => generateDueCleaningTasks(),
  "mark-missed-cleaning": () => markMissedCleaning(),
  "expire-contracts": () => expireContracts(),
  "expire-invitations": () => expireInvitations(),
  "deliver-notifications": () => deliverNotifications(500),
  cleanup,
};

export const JOB_NAMES = Object.keys(JOBS);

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

export const recentJobRuns = () => Promise.all([
  db.jobRun.findMany({ where: { job: { not: "send-reminders" } }, orderBy: { startedAt: "desc" }, take: 12 }),
  db.jobRun.findMany({ where: { job: "send-reminders" }, orderBy: { startedAt: "desc" }, take: 3 }),
]).then(([daily, hourly]) => [...hourly, ...daily]);
