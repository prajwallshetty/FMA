import "server-only";
import { db } from "@/lib/database/client";
import { addHours } from "@/modules/auth/time";
import { JOB_NAMES, jobProblem } from "@/modules/jobs/service";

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
  ];
}
