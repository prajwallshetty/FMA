import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, NotFoundError } from "@/lib/errors";
import { enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { getSettings } from "@/lib/settings";
import { AutomationRunStatus } from "@/generated/prisma/enums";
import { actionSchema, conditionSchema } from "./schemas";
import { MAX_DELAY_MINUTES, operatorsFor, parseValue, triggerDef, unknownPlaceholders, type AutomationAction, type Condition, type Operator, type Step } from "./definitions";
import { checkConditions, ensureAutomations, messageOf, ruleParts } from "./engine";
import { latestExample, loadFacts } from "./facts";

// Admins only: an automation can write to every student and landlord.
export type RuleInput = {
  name: string;
  trigger: string;
  delayMinutes: number;
  conditions: { field: string; op: Operator; value: string }[];
  actions: AutomationAction[];
  propertyIds: string[];
};

function checked(input: RuleInput): { conditions: Condition[]; actions: AutomationAction[] } {
  const def = triggerDef(input.trigger);
  if (!def) throw new DomainError("Choose what starts this automation.", { trigger: "Choose one." });
  if (input.delayMinutes < 0 || input.delayMinutes > MAX_DELAY_MINUTES) throw new DomainError("Wait at most 180 days.", { delay: "At most 180 days." });
  const conditions = input.conditions.map((c, i) => {
    const field = def.fields[c.field];
    const value = field && operatorsFor(field.kind).includes(c.op) ? parseValue(field, c.value) : null;
    if (value === null) throw new DomainError(`Condition ${i + 1} is not complete.`, { [`value${i}`]: field?.kind === "money" ? "Enter an amount such as 100.00." : field?.kind === "number" ? "Enter a whole number." : "Choose a value." });
    return conditionSchema.parse({ field: c.field, op: c.op, value });
  });
  if (input.actions.length === 0) throw new DomainError("Choose who should be told.", { to0: "Choose at least one." });
  const actions = input.actions.map((a, i) => {
    if (!def.audiences.includes(a.to)) throw new DomainError("That person is not involved in this event.", { [`to${i}`]: "Choose someone else." });
    if (!a.title.trim() || !a.body.trim()) throw new DomainError("Write a subject and a message.", { [`${a.title.trim() ? "body" : "title"}${i}`]: "This field is required." });
    for (const part of ["title", "body"] as const) {
      const unknown = unknownPlaceholders(def, a[part]);
      if (unknown.length) throw new DomainError(`Unknown placeholder: ${unknown.map((u) => `{${u}}`).join(", ")}.`, { [`${part}${i}`]: "Use only the listed placeholders." });
    }
    return actionSchema.parse({ ...a, whatsapp: a.to === "student" && a.whatsapp });
  });
  return { conditions, actions };
}

export async function listRules(actor: Actor) {
  assertCan(actor, "settings.manage");
  await ensureAutomations();
  const [rules, runs] = await Promise.all([
    db.automationRule.findMany({ where: { archivedAt: null }, orderBy: [{ enabled: "desc" }, { name: "asc" }] }),
    db.automationRun.groupBy({ by: ["ruleId", "status"], _count: true, _max: { finishedAt: true } }),
  ]);
  return rules.map((rule) => {
    const mine = runs.filter((r) => r.ruleId === rule.id);
    const count = (status: AutomationRunStatus) => mine.find((r) => r.status === status)?._count ?? 0;
    const last = mine.map((r) => r._max.finishedAt).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return { ...rule, ...ruleParts(rule), waiting: count("PENDING"), done: count("SUCCEEDED"), failed: count("FAILED"), lastRunAt: last };
  });
}

export async function getRule(actor: Actor, id: string) {
  assertCan(actor, "settings.manage");
  const rule = await db.automationRule.findFirst({ where: { id, archivedAt: null } });
  if (!rule) throw new NotFoundError();
  return { ...rule, ...ruleParts(rule) };
}

export async function saveRule(actor: Actor, input: RuleInput, id?: string) {
  assertCan(actor, "settings.manage");
  const { conditions, actions } = checked(input);
  if (id) await getRule(actor, id);
  const data = { name: input.name, trigger: input.trigger, delayMinutes: input.delayMinutes, conditions, actions, propertyIds: input.propertyIds };
  return db.$transaction(async (tx) => {
    const rule = id ? await tx.automationRule.update({ where: { id }, data }) : await tx.automationRule.create({ data: { ...data, enabled: false } });
    await audit(actor, { action: id ? "automation.updated" : "automation.created", entityType: "AutomationRule", entityId: rule.id, metadata: { name: rule.name, trigger: rule.trigger } }, tx);
    return rule;
  });
}

export async function setRuleEnabled(actor: Actor, id: string, enabled: boolean) {
  const rule = await getRule(actor, id);
  await db.automationRule.update({ where: { id }, data: { enabled } });
  await audit(actor, { action: enabled ? "automation.enabled" : "automation.disabled", entityType: "AutomationRule", entityId: id, metadata: { name: rule.name } });
}

/** Taken off the list. Its history stays, and what was still waiting will not be sent. */
export async function archiveRule(actor: Actor, id: string) {
  const rule = await getRule(actor, id);
  await db.automationRule.update({ where: { id }, data: { archivedAt: new Date(), enabled: false } });
  await audit(actor, { action: "automation.deleted", entityType: "AutomationRule", entityId: id, metadata: { name: rule.name } });
}

/** What the rule would do with the newest matching record. Sends nothing. */
export async function previewRule(actor: Actor, id: string) {
  const rule = await getRule(actor, id);
  const entityId = await latestExample(rule.trigger);
  const facts = entityId ? await loadFacts(rule.trigger, entityId) : null;
  if (!facts) return null;
  const { organizationName, currency } = await getSettings();
  const steps = checkConditions(rule.trigger, rule.conditions, facts, currency);
  if (rule.propertyIds.length > 0) steps.push({ kind: "condition", text: "It is about one of the chosen properties", ok: Boolean(facts.propertyId && rule.propertyIds.includes(facts.propertyId)) });
  return { subject: facts.subject, link: facts.link, settled: facts.settled, steps, wouldSend: !facts.settled && steps.every((s) => s.ok), messages: rule.actions.map((a) => ({ to: a.to, ...messageOf(a, facts, organizationName) })) };
}

export async function runHistory(actor: Actor, params: ListParams) {
  assertCan(actor, "settings.manage");
  const status = enumFilter(params.filter("status"), AutomationRunStatus);
  const ruleId = params.filter("rule");
  const where = { ...(status ? { status } : {}), ...(ruleId ? { ruleId } : {}) };
  const [runs, total] = await Promise.all([
    db.automationRun.findMany({ where, include: { rule: { select: { name: true, trigger: true } }, event: { select: { occurredAt: true } } }, orderBy: { createdAt: "desc" }, skip: params.skip, take: params.pageSize }),
    db.automationRun.count({ where }),
  ]);
  const steps = (run: (typeof runs)[number]) => (Array.isArray(run.steps) ? (run.steps as unknown as Step[]) : []);
  const keys = runs.flatMap((r) => steps(r).flatMap((s) => s.key ?? []));
  // How each message really ended is read from the message records, not remembered here.
  const [mails, chats] = keys.length
    ? await Promise.all([
        db.notification.groupBy({ by: ["dedupeKey", "status"], where: { dedupeKey: { in: keys }, channel: "EMAIL" }, _count: true }),
        db.messageLog.findMany({ where: { dedupeKey: { in: runs.flatMap((r) => steps(r).flatMap((s) => (s.key && r.studentId ? `notice:${r.studentId}:${s.key}` : []))) } }, select: { dedupeKey: true, status: true, error: true } }),
      ])
    : [[], []];
  const rows = runs.map((r) => ({
    ...r,
    steps: steps(r).map((s) => ({
      ...s,
      email: s.key ? mails.filter((m) => m.dedupeKey === s.key).map((m) => ({ status: m.status, count: m._count })) : [],
      whatsapp: s.key ? (chats.find((c) => c.dedupeKey === `notice:${r.studentId}:${s.key}`) ?? null) : null,
    })),
  }));
  return { rows, total };
}

/** Tries a failed run again. Whatever it had already sent is not sent twice. */
export async function retryRun(actor: Actor, id: string) {
  assertCan(actor, "settings.manage");
  const { count } = await db.automationRun.updateMany({ where: { id, status: "FAILED" }, data: { status: "PENDING", attempts: 0, error: null, scheduledFor: new Date(), finishedAt: null } });
  if (count === 0) throw new DomainError("Only failed runs can be tried again.");
  await audit(actor, { action: "automation.retried", entityType: "AutomationRun", entityId: id });
}
