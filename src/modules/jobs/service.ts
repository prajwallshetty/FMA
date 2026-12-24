import "server-only";
import { db } from "@/lib/database/client";
import { isoDate, titleCase, todayIn } from "@/lib/format";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";
import { findEndingStays, runAutomations } from "@/modules/automation/engine";
import { remindInspections } from "@/modules/inspections/service";
import { closeAllocation } from "@/modules/allocations/service";
import { generateDueCleaningTasks, markMissedCleaning } from "@/modules/cleaning/service";
import { expireContracts } from "@/modules/contracts/service";
import { expireInvitations } from "@/modules/invitations/service";
import { deliverNotifications, notifyManagers } from "@/modules/notifications/service";
import { generateInvoices, processOverdue } from "@/modules/rent/service";
import { reconcilePayments } from "@/modules/rent/online";
import { applyRetention } from "@/modules/privacy/retention";
import type { Prisma } from "@/generated/prisma/client";

async function endDueAllocations(today: Date) {
  const due = await db.roomAllocation.findMany({ where: { status: "ACTIVE", endDate: { lte: today } }, select: { id: true } });
  for (const { id } of due) await closeAllocation(id, null);
  return { ended: due.length };
}

const AUTOMATIONS = "run-automations";
const HOURLY = ["send-reminders", AUTOMATIONS];

async function cleanup() {
  const now = new Date();
  const [sessions, tokens, accessTokens, buckets] = await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.authToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.portalVerification.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
    // These run hourly; a month of their runs is plenty to diagnose with.
    db.jobRun.deleteMany({ where: { job: { in: HOURLY }, startedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } }),
    // Runs go with their event. Messages that were sent stay in their own history.
    db.errorEvent.deleteMany({ where: { occurredAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } }),
    db.automationEvent.deleteMany({ where: { status: "PROCESSED", occurredAt: { lt: new Date(now.getTime() - 365 * 86_400_000) }, runs: { none: { status: "PENDING" } } } }),
  ]);
  return { sessions: sessions.count, tokens: tokens.count, verifications: accessTokens.count, buckets: buckets.count };
}

const JOBS: Record<string, (today: Date) => Promise<Prisma.InputJsonValue>> = {
  "end-allocations": endDueAllocations,
  "generate-invoices": (today) => generateInvoices(today),
  "process-overdue": processOverdue,
  "reconcile-payments": () => reconcilePayments(),
  "generate-cleaning": () => generateDueCleaningTasks(),
  "mark-missed-cleaning": () => markMissedCleaning(),
  "find-ending-stays": findEndingStays,
  "remind-inspections": remindInspections,
  "expire-contracts": () => expireContracts(),
  "expire-invitations": () => expireInvitations(),
  "deliver-notifications": () => deliverNotifications(500),
  "apply-retention": () => applyRetention(),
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
    await tellAdmins(`job-failed:${name}:${isoDate(today)}`, "A daily job failed", `"${titleCase(name.replaceAll("-", "_"))}" did not finish. It is tried again with the next run. The reason is shown under Settings, System health.`);
    return { job: name, failed: true };
  }
}

export async function runDailyJobs(options: { force?: boolean } = {}) {
  const today = todayIn((await getSettings()).timeZone);
  const results = [];
  for (const name of JOB_NAMES) results.push(await runJob(name, today, options));
  return results;
}

/** Works through new events and everything that has become due since. */
export async function runDueAutomations(now = new Date()) {
  const run = await db.jobRun.create({ data: { job: AUTOMATIONS, periodKey: `${now.toISOString()}:${Math.random().toString(36).slice(2, 8)}`, startedAt: now } });
  try {
    const result = await runAutomations(500, now);
    await db.jobRun.update({ where: { id: run.id }, data: { status: "SUCCEEDED", result, finishedAt: new Date() } });
    return result;
  } catch (error) {
    logger.error("Job failed", { job: AUTOMATIONS, error });
    await db.jobRun.update({ where: { id: run.id }, data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error", finishedAt: new Date() } });
    return { failed: true };
  }
}

export const MAX_JOB_AGE_HOURS = 26;

/** What is wrong with the last run of a job, or null when it is fine. */
export async function jobProblem(job: string, now = new Date()) {
  const last = await db.jobRun.findFirst({ where: { job }, orderBy: { startedAt: "desc" } });
  if (!last) return "never ran";
  if (last.status !== "SUCCEEDED") return `last run ${last.status.toLowerCase()}`;
  const hours = Math.round((now.getTime() - last.startedAt.getTime()) / 3_600_000);
  return hours > MAX_JOB_AGE_HOURS ? `last ran ${hours} hours ago` : null;
}

/** The hourly job looks after the daily ones: if they stop, invoices stop, and nobody would see it. */
export async function watchDailyJobs(now = new Date()) {
  // A new system has nothing to watch until the first night.
  if ((await db.jobRun.count({ where: { job: { in: JOB_NAMES } } })) === 0) return { late: 0 };
  const problems = (await Promise.all(JOB_NAMES.map(async (job) => ({ job, problem: await jobProblem(job, now) })))).filter((j) => j.problem);
  // A job that failed has already been reported. This is about jobs nobody started.
  const late = problems.filter((j) => j.problem!.includes("ago"));
  if (late.length > 0) {
    await tellAdmins(`jobs-late:${isoDate(now)}`, "The daily jobs have stopped", `${late.length} of ${JOB_NAMES.length} daily jobs have not run for more than a day. Invoices, overdue rent and cleaning turns depend on them. Check the scheduler of your hosting.`);
  }
  return { late: late.length };
}

/** Never lets a problem with telling people become a second problem. */
async function tellAdmins(dedupeKey: string, title: string, body: string) {
  await notifyManagers(null, { type: "system.alert", title, body, link: "/bo/settings/health", dedupeKey, whatsapp: false }).catch((error) => logger.error("Admins could not be told about a problem", { title, error }));
}

export const recentJobRuns = () => Promise.all([
  db.jobRun.findMany({ where: { job: { notIn: HOURLY } }, orderBy: { startedAt: "desc" }, take: 12 }),
  db.jobRun.findMany({ where: { job: { in: HOURLY } }, orderBy: { startedAt: "desc" }, take: 4 }),
]).then(([daily, hourly]) => [...hourly, ...daily]);
