import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatMoney, isoDate, todayIn } from "@/lib/format";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { notify } from "@/modules/notifications/service";
import type { ReminderKind } from "@/generated/prisma/enums";
import type { ReminderRule } from "@/generated/prisma/client";
import { queueMessage, dispatchMessages, reachable, recipientFor } from "./service";
import { DEFAULT_RULES, DEFAULT_TEMPLATES, KIND_LABEL, renderTemplate, unknownVariables, type Vars } from "./templates";

const DAY = 86_400_000;
const days = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / DAY);

// ---------------------------------------------------------------- Defaults

/** Creates the standard templates and rules once. Edits an admin made are never overwritten. */
export async function ensureDefaults() {
  for (const t of DEFAULT_TEMPLATES) {
    await db.messageTemplate.upsert({ where: { key: t.key }, create: t, update: {} });
  }
  if ((await db.reminderRule.count()) === 0) {
    await db.reminderRule.createMany({ data: DEFAULT_RULES.map((r) => ({ ...r, enabled: r.enabled ?? true, propertyIds: [], studentIds: [] })) });
  }
}

// ---------------------------------------------------------------- Time

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

function localClock(timeZone: string, now: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value]));
  return { today: todayIn(timeZone, now), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// One-off reminders are due on their day; repeating ones on every Nth day from
// the start. A reminder missed by up to a day (a late job run) is still sent,
// except "before" reminders whose wording would then be wrong.
function occurrence(event: Date, rule: Pick<ReminderRule, "offsetDays" | "repeatEveryDays" | "sendTime">, local: { today: Date; minutes: number }, options: { grace: boolean; ignoreTime: boolean }) {
  const start = addDays(event, rule.offsetDays);
  const elapsed = days(local.today, start);
  if (elapsed < 0) return null;
  const every = rule.repeatEveryDays && rule.repeatEveryDays > 0 ? rule.repeatEveryDays : null;
  const index = every ? Math.floor(elapsed / every) : 0;
  const since = elapsed - index * (every ?? 1);
  if (!every && elapsed > 1) return null;
  const scheduled = addDays(start, index * (every ?? 0));
  if (since === 0) return options.ignoreTime || local.minutes >= toMinutes(rule.sendTime) ? scheduled : null;
  if (since === 1 && options.grace && !options.ignoreTime) return scheduled;
  return null;
}

// ---------------------------------------------------------------- Candidates

type Candidate = { studentId: string; propertyId: string | null; event: Date; entity: string; vars: Vars };
type Context = { org: string; tz: (propertyId: string | null) => string; window: { from: Date; to: Date } };

const OPEN = ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] as const;

async function candidates(rule: ReminderRule, ctx: Context): Promise<Candidate[]> {
  const win = (offset: number) => ({ gte: addDays(ctx.window.from, -offset - 2), lte: addDays(ctx.window.to, -offset + 2) });
  const repeats = Boolean(rule.repeatEveryDays);
  const kind = rule.kind;

  if (kind === "RENT_BEFORE" || kind === "RENT_DUE" || kind === "RENT_OVERDUE") {
    const invoices = await db.invoice.findMany({ where: { status: { in: [...OPEN] }, ...(repeats ? {} : { dueDate: win(rule.offsetDays) }) } });
    return invoices
      .filter((i) => i.amountPaid < i.amount) // only what the payment record shows as still unpaid
      .map((i) => ({
        studentId: i.studentId, propertyId: i.propertyId, event: i.dueDate, entity: `inv:${i.id}`,
        vars: { amount: formatMoney(i.amount - i.amountPaid, i.currency), due_date: formatDate(i.dueDate) },
      }));
  }

  if (kind === "CLEANING_BEFORE" || kind === "CLEANING_DUE" || kind === "CLEANING_MISSED") {
    const missed = kind === "CLEANING_MISSED";
    const tasks = await db.cleaningTask.findMany({
      // A turn the manager closed as missed is settled; only the student's own open turns are chased.
      where: { studentId: { not: null }, status: missed ? { in: ["ASSIGNED", "MISSED"] } : "ASSIGNED", ...(missed ? { verifiedById: null } : {}), scheduledFor: win(rule.offsetDays) },
    });
    return tasks.map((t) => {
      const day = todayIn(ctx.tz(t.propertyId), t.scheduledFor);
      return { studentId: t.studentId!, propertyId: t.propertyId, event: day, entity: `cleaning:${t.id}`, vars: { date: formatDate(day) } };
    });
  }

  if (kind === "AGREEMENT_SIGNING" || kind === "AGREEMENT_EXPIRING") {
    const contracts = await db.contract.findMany({
      where: {
        studentId: { not: null },
        status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] },
        signatures: { some: { signerType: "STUDENT", status: "PENDING" } }, // nothing left to chase once the student has signed
        ...(kind === "AGREEMENT_EXPIRING" ? { expiresAt: { not: null, ...(repeats ? {} : win(rule.offsetDays)) } } : {}),
      },
      include: { agreement: { select: { propertyId: true } } },
    });
    return contracts
      .filter((c) => !c.expiresAt || c.expiresAt > new Date(ctx.window.from.getTime() - DAY))
      .map((c) => {
        const propertyId = c.agreement?.propertyId ?? c.propertyId;
        const base = kind === "AGREEMENT_EXPIRING" ? c.expiresAt! : (c.sentAt ?? c.createdAt);
        return { studentId: c.studentId!, propertyId, event: todayIn(ctx.tz(propertyId), base), entity: `contract:${c.id}`, vars: { date: formatDate(c.expiresAt) } };
      });
  }

  // Everything below is about where a student lives.
  const statuses = kind === "CHECKIN" || kind === "DOCUMENT_MISSING" ? (["RESERVED", "ACTIVE"] as const) : kind === "CHECKOUT" || kind === "HEATER" || kind === "CUSTOM" ? (["ACTIVE"] as const) : ([] as const);
  if (statuses.length === 0) return [];
  const eventField = kind === "CHECKIN" ? "startDate" : kind === "CHECKOUT" ? "endDate" : null;
  const stays = await db.roomAllocation.findMany({
    where: { status: { in: [...statuses] }, ...(eventField && !repeats ? { [eventField]: win(rule.offsetDays) } : {}) },
    include: { bed: { select: { room: { select: { roomNumber: true, propertyId: true, property: { select: { name: true } } } } } } },
  });

  let missingDocs: Set<string> | null = null;
  if (kind === "DOCUMENT_MISSING") {
    const have = await db.document.findMany({ where: { category: "STUDENT_ID", deletedAt: null, studentId: { in: stays.map((s) => s.studentId) } }, select: { studentId: true } });
    missingDocs = new Set(stays.map((s) => s.studentId));
    for (const d of have) missingDocs.delete(d.studentId!);
  }
  const owed = new Map<string, number>();
  if (kind === "CHECKOUT") {
    const open = await db.invoice.findMany({ where: { studentId: { in: stays.map((s) => s.studentId) }, status: { in: [...OPEN] } }, select: { studentId: true, amount: true, amountPaid: true } });
    for (const i of open) owed.set(i.studentId, (owed.get(i.studentId) ?? 0) + i.amount - i.amountPaid);
  }

  return stays
    .filter((s) => !missingDocs || missingDocs.has(s.studentId))
    .map((s) => {
      const room = s.bed.room;
      const event = kind === "CHECKIN" ? s.startDate : kind === "CHECKOUT" ? s.endDate : kind === "CUSTOM" ? new Date(Date.UTC(...ymd(rule.createdAt))) : kind === "DOCUMENT_MISSING" ? new Date(Date.UTC(...ymd(s.createdAt))) : s.startDate;
      return {
        studentId: s.studentId, propertyId: room.propertyId, event, entity: `stay:${s.id}`,
        vars: { property: room.property.name, room: room.roomNumber, date: formatDate(event), outstanding: formatMoney(owed.get(s.studentId) ?? 0) },
      };
    });
}

const ymd = (d: Date): [number, number, number] => [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];

// ---------------------------------------------------------------- Evaluation

export type Plan = { ruleId: string; ruleName: string; kind: ReminderKind; studentId: string; propertyId: string | null; scheduledDay: Date; dedupeKey: string; templateKey: string; body: string };

const GRACE: Record<ReminderKind, boolean> = {
  RENT_BEFORE: false, RENT_DUE: true, RENT_OVERDUE: true, CLEANING_BEFORE: false, CLEANING_DUE: true, CLEANING_MISSED: true, HEATER: false,
  CHECKIN: false, CHECKOUT: false, AGREEMENT_SIGNING: true, AGREEMENT_EXPIRING: false, DOCUMENT_MISSING: true, CUSTOM: false,
};

async function context(now: Date) {
  const settings = await getSettings();
  const properties = await db.property.findMany({ select: { id: true, timeZone: true } });
  const zones = new Map(properties.map((p) => [p.id, p.timeZone || settings.timeZone]));
  const base = todayIn(settings.timeZone, now);
  const ctx: Context = { org: settings.organizationName, tz: (id) => (id && zones.get(id)) || settings.timeZone, window: { from: base, to: base } };
  return ctx;
}

export async function evaluateRule(rule: ReminderRule & { template: { body: string } }, now: Date, options: { ignoreTime?: boolean; ctx?: Context } = {}): Promise<Plan[]> {
  const ctx = options.ctx ?? (await context(now));
  const list = await candidates(rule, ctx);
  const names = new Map(
    (await db.student.findMany({ where: { id: { in: [...new Set(list.map((c) => c.studentId))] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]),
  );
  const plans: Plan[] = [];
  for (const c of list) {
    if (rule.propertyIds.length > 0 && !(c.propertyId && rule.propertyIds.includes(c.propertyId))) continue;
    if (rule.studentIds.length > 0 && !rule.studentIds.includes(c.studentId)) continue;
    const local = localClock(ctx.tz(c.propertyId), now);
    const scheduled = occurrence(c.event, rule, local, { grace: GRACE[rule.kind], ignoreTime: Boolean(options.ignoreTime) });
    if (!scheduled) continue;
    plans.push({
      ruleId: rule.id, ruleName: rule.name, kind: rule.kind, studentId: c.studentId, propertyId: c.propertyId, scheduledDay: scheduled,
      dedupeKey: `rule:${rule.id}:${c.entity}:${isoDate(scheduled)}`, templateKey: rule.templateKey,
      body: renderTemplate(rule.template.body, { ...c.vars, name: (names.get(c.studentId) ?? "").split(" ")[0], org: ctx.org }),
    });
  }
  return plans;
}

// ---------------------------------------------------------------- Running

const titleFor = (kind: ReminderKind) => KIND_LABEL[kind];

/**
 * Finds every reminder due right now and queues it. The unique dedupeKey makes
 * this safe to run as often as you like: a reminder is created once, however
 * many times the job fires, and each one is a permanent audit record.
 */
export async function runReminders(now = new Date(), options: { ignoreTime?: boolean } = {}) {
  await ensureDefaults();
  const ctx = await context(now);
  const rules = await db.reminderRule.findMany({ where: { enabled: true }, include: { template: true } });
  let due = 0;
  let queued = 0;
  for (const rule of rules) {
    for (const plan of await evaluateRule(rule, now, { ctx, ignoreTime: options.ignoreTime })) {
      due++;
      const recipient = await recipientFor(plan.studentId);
      if (!recipient) continue;
      const created = await queueMessage({ recipient, body: plan.body, dedupeKey: plan.dedupeKey, kind: plan.kind, ruleId: plan.ruleId, templateKey: plan.templateKey, scheduledFor: now });
      if (!created) continue;
      queued++;
      // The portal always shows the reminder. Email steps in for students WhatsApp cannot
      // reach; overdue rent already has its own email from the daily overdue job.
      if (plan.kind !== "RENT_OVERDUE") {
        await notify({
          studentId: plan.studentId,
          type: `reminder.${plan.kind.toLowerCase()}`,
          title: titleFor(plan.kind),
          body: plan.body,
          dedupeKey: plan.dedupeKey,
          email: !(await reachable(recipient)),
          whatsapp: false,
        });
      }
    }
  }
  const sent = await dispatchMessages(500, now);
  return { rules: rules.length, due, queued, ...sent };
}

const HOURLY_JOB = "send-reminders";

/**
 * What the scheduler calls. Run hourly, each reminder goes out at its own local
 * time. If the last run was hours ago (a host that only allows daily schedules,
 * or an outage), everything due today is sent now instead of being lost.
 */
export async function runScheduledReminders(now = new Date()) {
  const last = await db.jobRun.findFirst({ where: { job: HOURLY_JOB, status: "SUCCEEDED" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } });
  const ignoreTime = !last || now.getTime() - last.startedAt.getTime() > 3 * 3_600_000;
  const run = await db.jobRun.create({ data: { job: HOURLY_JOB, periodKey: now.toISOString(), startedAt: now } });
  try {
    const result = { ...(await runReminders(now, { ignoreTime })), catchUp: ignoreTime };
    await db.jobRun.update({ where: { id: run.id }, data: { status: "SUCCEEDED", result, finishedAt: new Date() } });
    return result;
  } catch (error) {
    await db.jobRun.update({ where: { id: run.id }, data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error", finishedAt: new Date() } });
    throw error;
  }
}

// ---------------------------------------------------------------- Upcoming (for the Notification centre)

export type UpcomingItem = { day: Date; ruleName: string; kind: ReminderKind; studentId: string; studentName: string; body: string };

/** What the rules would send over the next few days, using the same logic as the real run. */
export async function upcomingReminders(actor: Actor, daysAhead = 7): Promise<UpcomingItem[]> {
  assertCan(actor, "notifications.read");
  await ensureDefaults();
  const rules = await db.reminderRule.findMany({ where: { enabled: true }, include: { template: true } });
  const out = new Map<string, UpcomingItem>();
  const visible = new Set((await db.student.findMany({ where: studentScope(actor), select: { id: true } })).map((s) => s.id));
  const now = new Date();
  for (let k = 0; k <= daysAhead; k++) {
    const at = addDays(now, k);
    const ctx = await context(at);
    for (const rule of rules) {
      for (const plan of await evaluateRule(rule, at, { ignoreTime: true, ctx })) {
        if (!visible.has(plan.studentId) || out.has(plan.dedupeKey)) continue;
        if (await db.messageLog.findUnique({ where: { dedupeKey: plan.dedupeKey }, select: { id: true } })) continue;
        out.set(plan.dedupeKey, { day: plan.scheduledDay, ruleName: plan.ruleName, kind: plan.kind, studentId: plan.studentId, studentName: "", body: plan.body });
      }
    }
  }
  const items = [...out.values()];
  const names = new Map((await db.student.findMany({ where: { id: { in: items.map((i) => i.studentId) } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  return items
    .map((i) => ({ ...i, studentName: names.get(i.studentId) ?? "" }))
    .sort((a, b) => a.day.getTime() - b.day.getTime() || a.studentName.localeCompare(b.studentName));
}

// ---------------------------------------------------------------- Admin editing

export type RuleInput = { name: string; enabled: boolean; offsetDays: number; sendTime: string; repeatEveryDays: number | null; propertyIds: string[]; studentIds: string[]; templateKey: string };

function validateRule(input: RuleInput) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.sendTime)) throw new DomainError("Enter the time as HH:MM, for example 09:00.", { sendTime: "Use HH:MM." });
  if (input.offsetDays < -90 || input.offsetDays > 90) throw new DomainError("Timing must be within 90 days.", { offsetDays: "Between -90 and 90." });
  if (input.repeatEveryDays !== null && (input.repeatEveryDays < 1 || input.repeatEveryDays > 365)) throw new DomainError("Repeat must be between 1 and 365 days.", { repeatEveryDays: "Between 1 and 365." });
}

// The on/off switch has its own action, so saving the form never flips it back.
export async function updateRule(actor: Actor, id: string, input: Omit<RuleInput, "enabled">) {
  assertCan(actor, "settings.manage");
  validateRule({ ...input, enabled: true });
  const rule = await db.reminderRule.findUnique({ where: { id } });
  if (!rule) throw new NotFoundError();
  if (!(await db.messageTemplate.findUnique({ where: { key: input.templateKey } }))) throw new DomainError("Choose an existing template.", { templateKey: "Unknown template." });
  await db.reminderRule.update({ where: { id }, data: input });
  await audit(actor, { action: "reminder_rule.updated", entityType: "ReminderRule", entityId: id, metadata: { offsetDays: input.offsetDays, sendTime: input.sendTime } });
}

export async function setRuleEnabled(actor: Actor, id: string, enabled: boolean) {
  assertCan(actor, "settings.manage");
  const { count } = await db.reminderRule.updateMany({ where: { id }, data: { enabled } });
  if (!count) throw new NotFoundError();
  await audit(actor, { action: enabled ? "reminder_rule.enabled" : "reminder_rule.disabled", entityType: "ReminderRule", entityId: id });
}

export async function createCustomRule(actor: Actor, input: Omit<RuleInput, "templateKey"> & { body: string }) {
  assertCan(actor, "settings.manage");
  validateRule({ ...input, templateKey: "x" });
  const bad = unknownVariables(input.body);
  if (bad.length) throw new DomainError(`Unknown placeholder: ${bad.map((b) => `{${b}}`).join(", ")}.`, { body: "Use only the listed placeholders." });
  const key = `custom_${Date.now().toString(36)}`;
  const { body, ...rest } = input;
  const rule = await db.$transaction(async (tx) => {
    await tx.messageTemplate.create({ data: { key, name: input.name, kind: "CUSTOM", body } });
    return tx.reminderRule.create({ data: { ...rest, kind: "CUSTOM", templateKey: key } });
  });
  await audit(actor, { action: "reminder_rule.created", entityType: "ReminderRule", entityId: rule.id });
  return rule;
}

export async function deleteCustomRule(actor: Actor, id: string) {
  assertCan(actor, "settings.manage");
  const rule = await db.reminderRule.findUnique({ where: { id } });
  if (!rule) throw new NotFoundError();
  if (rule.kind !== "CUSTOM") throw new DomainError("Built-in reminders can be switched off but not deleted.");
  await db.$transaction([db.reminderRule.delete({ where: { id } }), db.messageTemplate.deleteMany({ where: { key: rule.templateKey } })]);
  await audit(actor, { action: "reminder_rule.deleted", entityType: "ReminderRule", entityId: id });
}

export async function updateTemplate(actor: Actor, key: string, input: { body: string; whatsappTemplateName: string | null; whatsappApproved: boolean; language: string }) {
  assertCan(actor, "settings.manage");
  const bad = unknownVariables(input.body);
  if (bad.length) throw new DomainError(`Unknown placeholder: ${bad.map((b) => `{${b}}`).join(", ")}.`, { body: "Use only the listed placeholders." });
  if (input.body.trim().length < 10) throw new DomainError("The message is too short.", { body: "Write at least a sentence." });
  const { count } = await db.messageTemplate.updateMany({ where: { key }, data: { ...input, whatsappApproved: Boolean(input.whatsappTemplateName) && input.whatsappApproved } });
  if (!count) throw new NotFoundError();
  await audit(actor, { action: "message_template.updated", entityType: "MessageTemplate", entityId: key });
}
