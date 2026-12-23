import "server-only";
import { db } from "@/lib/database/client";
import { addDays } from "@/lib/format";
import { forwardEvent } from "@/lib/integrations/automation";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";
import { notify, propertyManagers } from "@/modules/notifications/service";
import type { AutomationEvent, AutomationRule, Prisma } from "@/generated/prisma/client";
import { actionSchema, conditionSchema } from "./schemas";
import { conditionText, DEFAULT_AUTOMATIONS, fill, holds, triggerDef, type AutomationAction, type Condition, type Step } from "./definitions";
import { loadFacts, type Facts } from "./facts";
import { recordEvent } from "./events";

const MAX_ATTEMPTS = 5;
const MINUTE = 60_000;
// A claim holds for this long. If the server dies half way, someone else takes over afterwards.
const CLAIM_MS = 10 * MINUTE;
const retryAt = (attempts: number, now: Date) => new Date(now.getTime() + 5 * MINUTE * 3 ** attempts);
const reason = (error: unknown) => (error instanceof Error ? error.message : "Unknown error").slice(0, 500);

export const ruleParts = (rule: Pick<AutomationRule, "conditions" | "actions">) => ({
  conditions: conditionSchema.array().catch([]).parse(rule.conditions),
  actions: actionSchema.array().catch([]).parse(rule.actions),
});

/** Adds the standard rules once. A rule an admin changed or archived is left alone. */
export async function ensureAutomations() {
  await db.automationRule.createMany({ data: DEFAULT_AUTOMATIONS.map((r) => ({ ...r, propertyIds: [] })), skipDuplicates: true });
}

// ---------------------------------------------------------------- Events → runs

// Kept as it was before the engine existed, so connected Zaps go on working.
const ID_NAME: Record<string, string> = { "payment.received": "paymentId", "maintenance.resolved": "requestId", "contract.signed": "contractId", "application.submitted": "applicationId" };

async function forward(event: AutomationEvent) {
  const data: Record<string, unknown> = { [ID_NAME[event.type] ?? "entityId"]: event.entityId };
  if (event.type === "payment.received") Object.assign(data, await db.payment.findUnique({ where: { id: event.entityId }, select: { amount: true, currency: true } }));
  await forwardEvent({ id: event.id, type: event.type, occurredAt: event.occurredAt, data });
}

async function planRuns(limit: number, now: Date) {
  const events = await db.automationEvent.findMany({
    where: { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    orderBy: { occurredAt: "asc" },
    take: limit,
  });
  let planned = 0;
  for (const event of events) {
    const claim = await db.automationEvent.updateMany({ where: { id: event.id, status: "PENDING", attempts: event.attempts }, data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + CLAIM_MS) } });
    if (claim.count === 0) continue;
    try {
      const rules = await db.automationRule.findMany({ where: { trigger: event.type, enabled: true, archivedAt: null }, select: { id: true, delayMinutes: true } });
      // One run per rule and event, however often this is repeated.
      const { count } = await db.automationRun.createMany({
        data: rules.map((r) => ({ ruleId: r.id, eventId: event.id, scheduledFor: new Date(event.occurredAt.getTime() + r.delayMinutes * MINUTE) })),
        skipDuplicates: true,
      });
      planned += count;
      await forward(event);
      await db.automationEvent.update({ where: { id: event.id }, data: { status: "PROCESSED", processedAt: new Date(), error: null, nextAttemptAt: null } });
    } catch (error) {
      const final = event.attempts + 1 >= MAX_ATTEMPTS;
      logger.error("Automation event failed", { eventId: event.id, type: event.type, final, error });
      await db.automationEvent.update({ where: { id: event.id }, data: { status: final ? "FAILED" : "PENDING", error: reason(error), nextAttemptAt: retryAt(event.attempts, now) } });
    }
  }
  return { events: events.length, planned };
}

// ---------------------------------------------------------------- Runs → messages

/** Checks every condition, so the history shows all of them and not only the first that failed. */
export function checkConditions(trigger: string, conditions: Condition[], facts: Facts, currency?: string): Step[] {
  return conditions.map((c) => ({ kind: "condition", text: conditionText(trigger, c, currency), ok: holds(c, facts.values[c.field]) }));
}

export const messageOf = (action: AutomationAction, facts: Facts, org: string) => {
  const vars = { ...facts.vars, org };
  return { title: fill(action.title, vars).slice(0, 200), body: fill(action.body, vars) };
};

async function perform(action: AutomationAction, facts: Facts, key: string, org: string): Promise<Step> {
  const { title, body } = messageOf(action, facts, org);
  const base = { type: "automation", title, body, dedupeKey: key, email: action.email };
  const step = (text: string, ok = true): Step => ({ kind: "action", text, ok, key });
  if (action.to === "managers") {
    const ids = await propertyManagers(facts.propertyId);
    // Never by WhatsApp: a failing message about a failed message would go round in circles.
    await notify(ids.map((userId) => ({ ...base, userId, link: facts.link, whatsapp: false })));
    return step(ids.length ? `Told ${ids.length} ${ids.length === 1 ? "manager" : "managers"}: ${title}` : "There is no manager to tell.", ids.length > 0);
  }
  if (action.to === "student") {
    if (!facts.studentId) return step("No student is involved, so nobody was told.", false);
    await notify({ ...base, studentId: facts.studentId, whatsapp: action.whatsapp });
    return step(`Told ${facts.vars.student}: ${title}`);
  }
  if (!facts.landlordId) return step("No landlord is involved, so nobody was told.", false);
  await notify({ ...base, landlordId: facts.landlordId });
  return step(`Told the landlord ${facts.vars.landlord}: ${title}`);
}

type Outcome = { status: "SUCCEEDED" | "SKIPPED"; steps: Step[]; facts?: Facts };

async function execute(run: Prisma.AutomationRunGetPayload<{ include: { rule: true; event: true } }>, now: Date): Promise<Outcome> {
  const { rule, event } = run;
  const skip = (text: string, facts?: Facts, steps: Step[] = []): Outcome => ({ status: "SKIPPED", steps: [...steps, { kind: "note", text, ok: false }], facts });
  if (!rule.enabled || rule.archivedAt) return skip("The automation was switched off in the meantime.");
  if (!triggerDef(rule.trigger)) return skip("This kind of automation no longer exists.");
  const facts = await loadFacts(event.type, event.entityId, now);
  if (!facts) return skip("The record no longer exists.");
  if (facts.settled) return skip(facts.settled, facts);
  if (rule.propertyIds.length > 0 && !(facts.propertyId && rule.propertyIds.includes(facts.propertyId))) return skip("It is about a property this automation does not cover.", facts);
  const { organizationName, currency } = await getSettings();
  const { conditions, actions } = ruleParts(rule);
  const steps = checkConditions(rule.trigger, conditions, facts, currency);
  if (steps.some((s) => !s.ok)) return skip("A condition was not met, so nothing was sent.", facts, steps);
  // Each message has a fixed key, so a repeated run never writes to anyone twice.
  const sent: Step[] = [];
  for (const [i, action] of actions.entries()) sent.push(await perform(action, facts, `automation:${run.id}:${i}`, organizationName));
  // Reaching nobody is not a success, and must not look like one in the history.
  return { status: sent.some((s) => s.ok) ? "SUCCEEDED" : "SKIPPED", steps: [...steps, ...sent], facts };
}

async function executeRuns(limit: number, now: Date) {
  const due = await db.automationRun.findMany({ where: { status: "PENDING", scheduledFor: { lte: now } }, include: { rule: true, event: true }, orderBy: { scheduledFor: "asc" }, take: limit });
  const tally = { succeeded: 0, skipped: 0, failed: 0 };
  for (const run of due) {
    const claim = await db.automationRun.updateMany({ where: { id: run.id, status: "PENDING", attempts: run.attempts }, data: { attempts: { increment: 1 }, scheduledFor: new Date(now.getTime() + CLAIM_MS) } });
    if (claim.count === 0) continue;
    try {
      const { status, steps, facts } = await execute(run, now);
      await db.automationRun.update({
        where: { id: run.id },
        data: { status, steps, error: null, finishedAt: new Date(), scheduledFor: run.scheduledFor, subject: facts?.subject.slice(0, 200), studentId: facts?.studentId, propertyId: facts?.propertyId },
      });
      tally[status === "SUCCEEDED" ? "succeeded" : "skipped"]++;
    } catch (error) {
      const final = run.attempts + 1 >= MAX_ATTEMPTS;
      logger.error("Automation run failed", { runId: run.id, rule: run.rule.name, final, error });
      await db.automationRun.update({
        where: { id: run.id },
        data: { error: reason(error), ...(final ? { status: "FAILED", finishedAt: new Date(), scheduledFor: run.scheduledFor } : { scheduledFor: retryAt(run.attempts, now) }) },
      });
      if (!final) continue;
      tally.failed++;
      const admins = await propertyManagers(null);
      await notify(admins.map((userId) => ({ userId, type: "automation.failed", title: "An automation failed", body: `"${run.rule.name}" could not finish after ${MAX_ATTEMPTS} tries: ${reason(error)}`, link: "/bo/settings/automations/history?status=FAILED", dedupeKey: `automation-failed:${run.id}`, whatsapp: false }))).catch((e) => logger.error("Could not report the failed automation", { error: e }));
    }
  }
  return tally;
}

/** Safe to call as often as you like, also at the same time. */
export async function runAutomations(limit = 500, now = new Date()) {
  await ensureAutomations();
  const planned = await planRuns(limit, now);
  return { ...planned, ...(await executeRuns(limit, now)) };
}

const STAY_ENDING_DAYS = 60;

/** The daily look at what is coming up. Each stay is reported once per end date. */
export async function findEndingStays(today: Date) {
  const stays = await db.roomAllocation.findMany({ where: { status: "ACTIVE", endDate: { gt: today, lte: addDays(today, STAY_ENDING_DAYS) } }, select: { id: true, endDate: true } });
  for (const s of stays) await recordEvent("stay.ending", s.id, db, { key: `${s.id}:${s.endDate.toISOString().slice(0, 10)}` });
  return { ending: stays.length };
}
