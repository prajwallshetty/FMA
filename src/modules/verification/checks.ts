import "server-only";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/database/client";
import { appUrl, env, sandboxAllowed } from "@/lib/env";
import { getEmailProvider } from "@/lib/integrations/email";
import { getPaymentGateway } from "@/lib/integrations/payments";
import { getStorage } from "@/lib/integrations/storage";
import { getSettings } from "@/lib/settings";
import { getWhatsAppProvider } from "@/lib/integrations/whatsapp";
import { JOB_NAMES, jobProblem, MAX_JOB_AGE_HOURS } from "@/modules/jobs/service";
import { whatsappConfig } from "@/modules/messaging/service";

// Checks of the system that is running right now. BLOCKED means something
// outside the code is missing, such as the client's credentials.
export type CheckOutcome = { status: "PASS" | "FAIL" | "BLOCKED" | "NOT_TESTED"; actual: string };

const pass = (actual: string): CheckOutcome => ({ status: "PASS", actual });
const fail = (actual: string): CheckOutcome => ({ status: "FAIL", actual });
const blocked = (actual: string): CheckOutcome => ({ status: "BLOCKED", actual });
const notTested = (actual: string): CheckOutcome => ({ status: "NOT_TESTED", actual });

/** Production, Staging or Development. Set APP_ENV where the platform does not say. */
export function environmentName() {
  const name = (env("APP_ENV") ?? env("VERCEL_ENV") ?? "").toLowerCase();
  if (name === "production") return "Production";
  if (name === "staging" || name === "preview") return "Staging";
  return process.env.NODE_ENV === "production" ? "Unnamed deployment" : "Development";
}
export const runningCommit = () => env("VERCEL_GIT_COMMIT_SHA") ?? env("APP_COMMIT") ?? null;

const isProduction = () => environmentName() === "Production";
const hoursAgo = (date: Date) => Math.round((Date.now() - date.getTime()) / 3_600_000);

export const CHECKS: Record<string, () => Promise<CheckOutcome>> = {
  async database() {
    const start = performance.now();
    await db.$queryRaw`SELECT 1`;
    const ms = Math.round(performance.now() - start);
    return ms < 1000 ? pass(`The database answered in ${ms} ms.`) : fail(`The database took ${ms} ms to answer.`);
  },

  async migrations() {
    const folder = path.join(process.cwd(), "prisma", "migrations");
    const expected = (await readdir(/*turbopackIgnore: true*/ folder, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    const rows = await db.$queryRaw<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]>`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`;
    const applied = new Set(rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name));
    const missing = expected.filter((name) => !applied.has(name));
    return missing.length === 0 && expected.length > 0 ? pass(`All ${expected.length} migrations are applied.`) : fail(expected.length === 0 ? "The migration files were not found on the server." : `Not applied: ${missing.join(", ")}.`);
  },

  async storage() {
    const storage = getStorage();
    if (storage.key === "local" && isProduction()) return fail("Production stores files on the server's own disk. Connect the storage bucket.");
    const key = `verification/${randomUUID()}.txt`;
    const content = `check ${randomUUID()}`;
    await storage.put(key, new TextEncoder().encode(content), "text/plain");
    const back = new TextDecoder().decode(await storage.get(key));
    await storage.delete(key);
    const gone = await storage.get(key).then(() => false, () => true);
    if (back !== content) return fail("The file came back changed.");
    if (!gone) return fail("The file could not be deleted.");
    return storage.key === "local" ? blocked("The local folder works. The production storage bucket is not connected here.") : pass("A file was written to the storage bucket, read back unchanged and deleted.");
  },

  async secrets() {
    const weak = ["APP_SECRET", "CRON_SECRET"].filter((name) => (env(name) ?? "").length < 32);
    return weak.length === 0 ? pass("Both secrets are set and at least 32 characters long.") : fail(`Missing or too short: ${weak.join(", ")}.`);
  },

  async address() {
    const url = appUrl();
    if (!url.startsWith("https://")) return environmentName() === "Development" ? blocked("This is a development server. Run the check on the deployed site.") : fail("APP_URL is not an https address.");
    const response = await fetch(`${url}/login`, { redirect: "manual", signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (response.status !== 200) return fail(`The sign-in page answered with status ${response.status}.`);
    const wanted = ["content-security-policy", "strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy"];
    const missing = wanted.filter((name) => !response.headers.has(name));
    return missing.length === 0 ? pass("The site answers over HTTPS with all five security headers.") : fail(`Missing headers: ${missing.join(", ")}.`);
  },

  async sandbox() {
    if (!isProduction()) return blocked(`This is ${environmentName().toLowerCase()}, where test adapters are expected. Run the check on production.`);
    return sandboxAllowed() ? fail("ALLOW_SANDBOX is on. Remove it from production.") : pass("Test adapters are switched off.");
  },

  async jobs() {
    const problems = (await Promise.all(JOB_NAMES.map(async (job) => [job, await jobProblem(job)] as const))).filter(([, problem]) => problem);
    if (problems.length === JOB_NAMES.length && problems.every(([, p]) => p === "never ran")) return notTested("The daily jobs have never run here.");
    return problems.length === 0 ? pass(`All ${JOB_NAMES.length} daily jobs succeeded within ${MAX_JOB_AGE_HOURS} hours.`) : fail(problems.map(([job, problem]) => `${job}: ${problem}`).join("; "));
  },

  async reminders() {
    const problem = await jobProblem("send-reminders");
    if (problem === "never ran") return notTested("The reminder job has never run here.");
    return problem ? fail(`Reminder job: ${problem}.`) : pass(`The reminder job succeeded within ${MAX_JOB_AGE_HOURS} hours.`);
  },

  async email() {
    const provider = getEmailProvider().key;
    if (provider === "sandbox") return blocked("No email provider is connected. Needs the client's Resend or Microsoft 365 credentials.");
    const [sent, failed] = await Promise.all([
      db.notification.count({ where: { channel: "EMAIL", status: "SENT", sentAt: { gt: new Date(Date.now() - 7 * 86_400_000) } } }),
      db.notification.count({ where: { channel: "EMAIL", status: "FAILED", createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } } }),
    ]);
    if (failed > 0) return fail(`${provider} is connected, but ${failed} emails failed in the last 7 days.`);
    return sent > 0 ? pass(`${provider} accepted ${sent} emails in the last 7 days and none failed.`) : notTested(`${provider} is connected but no email has been sent yet.`);
  },

  async legal() {
    const { privacyNotice, imprint } = await getSettings();
    const missing = [...(privacyNotice ? [] : ["privacy notice"]), ...(imprint ? [] : ["imprint"])];
    if (missing.length === 0) return pass("The privacy notice and the imprint are published. A lawyer has to confirm what they say.");
    return isProduction() ? fail(`Not published: ${missing.join(" and ")}.`) : blocked(`Not published: ${missing.join(" and ")}. The client's lawyer has to provide the text.`);
  },

  async payments() {
    if (getPaymentGateway().key !== "STRIPE") return blocked("Stripe is not connected. Needs the client's Stripe credentials.");
    if (env("STRIPE_SECRET_KEY")?.startsWith("sk_test_")) return blocked("Stripe is connected in its test mode. Needs the live key.");
    const paid = await db.paymentTransaction.count({ where: { provider: "STRIPE", type: "CHARGE", status: "SUCCEEDED" } });
    return paid > 0 ? pass(`${paid} card payments were confirmed by Stripe.`) : notTested("Stripe is connected but no card payment has been confirmed yet.");
  },

  async whatsapp() {
    const provider = getWhatsAppProvider();
    if (!provider.live) return blocked("No WhatsApp provider is connected. Needs the client's WhatsApp Business credentials and approved templates.");
    if ((await whatsappConfig()).testMode) return blocked("A provider is connected, but test mode is on, so nothing is sent.");
    const confirmed = await db.messageLog.count({ where: { provider: provider.key, status: { in: ["DELIVERED", "READ"] }, deliveredAt: { not: null } } });
    return confirmed > 0 ? pass(`WhatsApp confirmed delivery of ${confirmed} messages.`) : notTested("Live sending is on, but WhatsApp has not confirmed a delivery yet.");
  },

  async backup() {
    const last = await db.verificationResult.findFirst({ where: { testId: "BKP-05", method: "AUTOMATED" }, orderBy: { executedAt: "desc" } });
    if (!last) return blocked("No nightly restore has reported here. Needs the backup secrets in GitHub.");
    if (last.status !== "PASS") return fail(`The last nightly restore failed: ${last.actual}`);
    return hoursAgo(last.executedAt) > 36 ? fail(`The last successful restore was ${hoursAgo(last.executedAt)} hours ago.`) : pass(`Last night's backup was restored and compared ${hoursAgo(last.executedAt)} hours ago.`);
  },

  async version() {
    const running = runningCommit();
    if (!running) return notTested("This server does not say which commit it runs. Set APP_COMMIT.");
    const tested = await db.verificationRun.findFirst({ where: { method: "AUTOMATED", buildOk: { not: null } }, orderBy: { finishedAt: "desc" } });
    if (!tested) return notTested("No full test report has been imported here.");
    if (tested.commit !== running) return fail(`Running ${running.slice(0, 7)}, but the last tested version is ${tested.commit?.slice(0, 7)}.`);
    return tested.dirty ? fail("The tested code had changes that were never committed.") : pass(`Version ${running.slice(0, 7)} is the version that was tested.`);
  },
};

/** One failing check must not stop the others, and its reason is kept. */
export async function runCheck(name: string): Promise<CheckOutcome> {
  try {
    return await CHECKS[name]();
  } catch (error) {
    return fail(`The check itself failed: ${error instanceof Error ? error.message.slice(0, 300) : "unknown error"}`);
  }
}
