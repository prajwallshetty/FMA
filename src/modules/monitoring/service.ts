import "server-only";
import { randomUUID } from "node:crypto";
import { configChecks } from "@/lib/config-check";
import { db } from "@/lib/database/client";
import { isoDate } from "@/lib/format";
import { getStorage } from "@/lib/integrations/storage";
import { pingScanner, scannerConfigured } from "@/lib/integrations/scanner";
import { livePaymentsBlocked, liveKey, getPaymentGateway } from "@/lib/integrations/payments";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { addHours } from "@/modules/auth/time";
import { JOB_NAMES, jobProblem } from "@/modules/jobs/service";
import { notifyManagers } from "@/modules/notifications/service";
import { CASES } from "@/modules/verification/catalogue";
import { environmentName } from "@/modules/verification/checks";

// One night missed is a late schedule. Longer than this and a day of data is at risk.
export const MAX_BACKUP_AGE_HOURS = 36;
const BACKUP_CASE = CASES.find((c) => c.check === "backup")!.id;

export type HealthCheck = { name: string; ok: boolean; detail: string };

/** For an outside monitor. Numbers and job names only, never anything about a person. */
export async function systemHealth(now = new Date()): Promise<HealthCheck[]> {
  const start = performance.now();
  await db.$queryRaw`SELECT 1`;
  const ms = Math.round(performance.now() - start);
  const day = addHours(now, -24);
  const [jobs, hourly, stuckEmails, failedEmails, stuckEvents, failedRuns, webhooks] = await Promise.all([
    Promise.all(JOB_NAMES.map(async (job) => ({ job, problem: await jobProblem(job, now) }))),
    jobProblem("send-reminders", now),
    db.notification.count({ where: { channel: "EMAIL", status: "PENDING", createdAt: { lt: addHours(now, -6) } } }),
    db.notification.count({ where: { channel: "EMAIL", status: "FAILED", createdAt: { gt: day } } }),
    db.automationEvent.count({ where: { status: "PENDING", occurredAt: { lt: addHours(now, -3) } } }),
    db.automationRun.count({ where: { status: "FAILED", finishedAt: { gt: day } } }),
    db.webhookEvent.count({ where: { status: "FAILED", receivedAt: { gt: day } } }),
  ]);
  const broken = jobs.filter((j) => j.problem);
  // Only the live system is expected to have backups and complete settings.
  const production = environmentName() === "Production";
  const backup = production ? await backupProblem(now) : null;
  const wrong = production ? configChecks(process.env).filter((c) => !c.ok && c.level === "error") : [];
  const none = (count: number, what: string) => ({ ok: count === 0, detail: `${count} ${what}` });
  return [
    { name: "database", ok: ms < 1000, detail: `answered in ${ms} ms` },
    { name: "daily-jobs", ok: broken.length === 0, detail: broken.length ? broken.map((j) => `${j.job}: ${j.problem}`).join("; ") : `${jobs.length} up to date` },
    { name: "reminder-job", ok: !hourly, detail: hourly ?? "up to date" },
    { name: "emails-waiting", ...none(stuckEmails, "waiting for more than 6 hours") },
    { name: "emails-failed", ...none(failedEmails, "failed in 24 hours") },
    { name: "automations-waiting", ...none(stuckEvents, "waiting for more than 3 hours") },
    { name: "automations-failed", ...none(failedRuns, "failed in 24 hours") },
    { name: "webhooks-failed", ...none(webhooks, "failed in 24 hours") },
    ...(production
      ? [
          { name: "backup", ok: !backup, detail: backup ?? "restored and compared within the last day and a half" },
          { name: "configuration", ok: wrong.length === 0, detail: wrong.length ? wrong.map((c) => c.name).join(", ") : "complete" },
        ]
      : []),
  ];
}

/** The newest results the nightly backup-and-restore run reported, from the workflow that makes it. */
export async function backupHistory() {
  const newest = (status: "PASS" | "FAIL") => db.verificationResult.findFirst({ where: { testId: BACKUP_CASE, status, method: "AUTOMATED" }, orderBy: { executedAt: "desc" }, select: { executedAt: true, environment: true } });
  const [passed, failed] = await Promise.all([newest("PASS"), newest("FAIL")]);
  return { passed: passed?.executedAt ?? null, failed: failed?.executedAt ?? null };
}

/** What is wrong with the backups, or null. Silence counts as wrong. */
export async function backupProblem(now = new Date()) {
  const { passed, failed } = await backupHistory();
  if (failed && (!passed || failed > passed)) return "the last backup run failed";
  if (!passed) return "no successful backup has ever been reported";
  const hours = Math.round((now.getTime() - passed.getTime()) / 3_600_000);
  return hours > MAX_BACKUP_AGE_HOURS ? `the last successful backup was ${hours} hours ago` : null;
}

/** Writes, reads back and removes a small file, which is the only proof that storage works. */
export async function probeStorage() {
  const storage = getStorage();
  const key = `health/probe-${randomUUID()}.txt`;
  const wrote = new TextEncoder().encode("ok");
  const start = performance.now();
  try {
    await storage.put(key, wrote, "text/plain");
    const read = await storage.get(key);
    await storage.delete(key);
    return { ok: Buffer.from(read).equals(wrote), adapter: storage.key, ms: Math.round(performance.now() - start) };
  } catch (error) {
    logger.error("Storage probe failed", { error });
    return { ok: false, adapter: storage.key, ms: Math.round(performance.now() - start) };
  }
}

function paymentState() {
  if (getPaymentGateway().key !== "STRIPE") return "Not connected";
  if (livePaymentsBlocked()) return "Live key set, waiting for the account owner's approval";
  return liveKey() ? "Live" : "Test mode";
}

/** Run every hour: tells administrators about the two failures nothing else would show them. */
export async function watchOperations(now = new Date()) {
  const problems: { key: string; title: string; body: string }[] = [];
  const backup = environmentName() === "Production" ? await backupProblem(now) : null;
  if (backup) problems.push({ key: "backup", title: "Backups need attention", body: `Check the nightly backup: ${backup}. Details under Settings, System health.` });
  if (!(await probeStorage()).ok) problems.push({ key: "storage", title: "File storage is not working", body: "A test file could not be written and read back. Uploads and downloads may be failing." });
  for (const p of problems) {
    await notifyManagers(null, { type: "system.alert", title: p.title, body: p.body, link: "/bo/settings/health", dedupeKey: `ops-${p.key}:${isoDate(now)}`, whatsapp: false }).catch((error) => logger.error("Admins could not be told about a problem", { title: p.title, error }));
  }
  return { problems: problems.map((p) => p.key) };
}

/** Everything the health page shows. Counts, kinds and times only: no addresses, contents or secrets. */
export async function operationsOverview(actor: Actor, now = new Date()) {
  assertCan(actor, "settings.manage");
  const week = addHours(now, -7 * 24);
  const [checks, backups, storage, jobs, notifications, messages, webhooks, stuckPayments, errors, scanner] = await Promise.all([
    systemHealth(now),
    backupHistory(),
    probeStorage(),
    db.jobRun.findMany({ where: { status: "FAILED", startedAt: { gt: week } }, orderBy: { startedAt: "desc" }, take: 10, select: { id: true, job: true, startedAt: true } }),
    db.notification.findMany({ where: { channel: "EMAIL", status: "FAILED", createdAt: { gt: week } }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, type: true, createdAt: true } }),
    db.messageLog.findMany({ where: { status: "FAILED", createdAt: { gt: week } }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, templateKey: true, createdAt: true } }),
    db.webhookEvent.findMany({ where: { status: "FAILED", receivedAt: { gt: week } }, orderBy: { receivedAt: "desc" }, take: 10, select: { id: true, provider: true, type: true, receivedAt: true } }),
    db.paymentTransaction.count({ where: { status: "PENDING", createdAt: { lt: addHours(now, -26) } } }),
    db.errorEvent.findMany({ where: { occurredAt: { gt: week } }, orderBy: { occurredAt: "desc" }, take: 15 }),
    scannerConfigured() ? pingScanner().catch(() => false) : null,
  ]);
  return { checks, backups, storage, jobs, notifications, messages, webhooks, errors, config: configChecks(process.env), payments: { state: paymentState(), unfinished: stuckPayments }, scanner };
}
