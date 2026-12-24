import "server-only";
import { randomUUID } from "node:crypto";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, NotFoundError } from "@/lib/errors";
import { ProviderError } from "@/lib/integrations/http";
import { type WhatsAppMessage, resolveWhatsAppProvider } from "@/lib/integrations/whatsapp";
import { logger } from "@/lib/logger";
import { normalizePhone } from "@/lib/phone";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { getSettings } from "@/lib/settings";
import { recordEvent } from "@/modules/automation/events";
import { notify } from "@/modules/notifications/service";
import type { ReminderKind } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { renderTemplate, TEMPLATE_VARIABLES, unknownVariables, type Vars } from "./templates";

export const WHATSAPP_PROVIDER_KEY = "whatsapp";
const MAX_ATTEMPTS = 3;

export type WhatsAppConfig = { testMode: boolean; defaultCountryCode: string };

/** Test mode is on until an admin turns it off, so supplying credentials never starts real sending by itself. */
export async function whatsappConfig(): Promise<WhatsAppConfig> {
  const row = await db.integrationConfiguration.findUnique({ where: { provider: WHATSAPP_PROVIDER_KEY } });
  const c = (row?.config ?? {}) as Partial<WhatsAppConfig>;
  return { testMode: c.testMode ?? true, defaultCountryCode: c.defaultCountryCode ?? "+49" };
}

export async function saveWhatsappConfig(actor: Actor, config: WhatsAppConfig) {
  assertCan(actor, "settings.manage");
  if (!/^\+[1-9]\d{0,3}$/.test(config.defaultCountryCode)) throw new DomainError("Enter the country code like +49.", { defaultCountryCode: "Use the form +49." });
  await db.integrationConfiguration.upsert({
    where: { provider: WHATSAPP_PROVIDER_KEY },
    create: { provider: WHATSAPP_PROVIDER_KEY, config },
    update: { config },
  });
  await audit(actor, { action: "whatsapp.settings_changed", entityType: "IntegrationConfiguration", entityId: WHATSAPP_PROVIDER_KEY, metadata: { testMode: config.testMode } });
}

// ---------------------------------------------------------------- Queueing

/** Who a message is for: a student, or a member of staff. Students are the only ones reminders go to. */
export type Recipient = { studentId?: string; userId?: string; name: string; phone: string | null; optIn: boolean; restricted?: boolean };

export async function recipientFor(studentId: string): Promise<(Recipient & { studentId: string; firstName: string }) | null> {
  const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, phone: true, whatsappOptIn: true, processingRestrictedAt: true } });
  if (!s) return null;
  return { studentId: s.id, name: s.name, firstName: s.name.split(" ")[0], phone: s.phone, optIn: s.whatsappOptIn, restricted: Boolean(s.processingRestrictedAt) };
}

/** True when a WhatsApp message to this person could be sent at all. */
export async function reachable(recipient: Recipient) {
  return recipient.optIn && !recipient.restricted && normalizePhone(recipient.phone, (await whatsappConfig()).defaultCountryCode).ok;
}

export type QueueInput = {
  recipient: Recipient;
  body: string;
  dedupeKey: string;
  scheduledFor?: Date;
  kind?: ReminderKind | null;
  ruleId?: string | null;
  templateKey?: string | null;
  createdById?: string | null;
};

/**
 * Records a message. Someone who has not agreed to WhatsApp, or has no valid
 * number, gets a SKIPPED row stating why, so the history shows what happened
 * and why nothing was sent. Returns false when this dedupeKey already exists.
 */
export async function queueMessage(input: QueueInput) {
  const { defaultCountryCode } = await whatsappConfig();
  const phone = normalizePhone(input.recipient.phone, defaultCountryCode);
  let status: "QUEUED" | "SKIPPED" = "QUEUED";
  let error: string | null = null;
  if (input.recipient.restricted) {
    status = "SKIPPED";
    error = "Processing of this person's data is restricted.";
  } else if (!input.recipient.optIn) {
    status = "SKIPPED";
    error = "This person has not agreed to receive WhatsApp messages.";
  } else if (!phone.ok) {
    status = "SKIPPED";
    error = `No valid WhatsApp number: ${phone.reason}`;
  }
  const { count } = await db.messageLog.createMany({
    data: [
      {
        ruleId: input.ruleId ?? null,
        studentId: input.recipient.studentId ?? null,
        userId: input.recipient.userId ?? null,
        kind: input.kind ?? null,
        templateKey: input.templateKey ?? null,
        toAddress: phone.ok ? phone.e164 : null,
        body: input.body,
        status,
        error,
        dedupeKey: input.dedupeKey,
        scheduledFor: input.scheduledFor ?? new Date(),
        createdById: input.createdById ?? null,
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

// ---------------------------------------------------------------- Delivery

async function messageFor(log: { templateKey: string | null; kind: ReminderKind | null; body: string; toAddress: string | null }): Promise<WhatsAppMessage> {
  const to = log.toAddress!;
  if (!log.templateKey) return { to, body: log.body };
  const template = await db.messageTemplate.findUnique({ where: { key: log.templateKey } });
  if (!template?.whatsappTemplateName || !template.whatsappApproved) return { to, body: log.body };
  // Values were substituted into `body` already; recover them in template order.
  const vars = extractValues(template.body, log.body);
  return { to, body: log.body, template: { name: template.whatsappTemplateName, language: template.language, variables: vars } };
}

// Reverse of renderTemplate for the placeholders, so WhatsApp gets {{1}}, {{2}}…
function extractValues(templateBody: string, rendered: string): string[] {
  const parts = templateBody.split(/\{\w+\}/);
  const out: string[] = [];
  let pos = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    pos = rendered.indexOf(parts[i], pos) + parts[i].length;
    const next = parts[i + 1] ? rendered.indexOf(parts[i + 1], pos) : rendered.length;
    out.push(rendered.slice(pos, next < 0 ? rendered.length : next));
    pos = next < 0 ? rendered.length : next;
  }
  return out;
}

/**
 * Sends everything that is due. A row is claimed by a conditional update, so
 * overlapping runs cannot send it twice. Failures retry with backoff and end as
 * FAILED with the provider's reason. In test mode rows end as SIMULATED, never
 * SENT, so nobody mistakes a rehearsal for a delivery.
 */
export async function dispatchMessages(limit = 100, now = new Date()) {
  const config = await whatsappConfig();
  const provider = resolveWhatsAppProvider(config.testMode);
  const due = await db.messageLog.findMany({ where: { status: "QUEUED", scheduledFor: { lte: now } }, orderBy: { scheduledFor: "asc" }, take: limit });
  let sent = 0;
  let failed = 0;
  for (const log of due) {
    const claim = await db.messageLog.updateMany({ where: { id: log.id, status: "QUEUED", attempts: log.attempts }, data: { attempts: { increment: 1 } } });
    if (claim.count === 0) continue;
    try {
      if (!log.toAddress) throw new DomainError("No valid WhatsApp number.");
      const message = await messageFor(log);
      // Automatic messages are business-initiated: live sending needs an approved template.
      if (provider.live && log.templateKey && !message.template) {
        throw new DomainError("This message needs a WhatsApp template approved by the provider. Add its name in Notification centre → Templates.");
      }
      const result = await provider.send(message);
      await db.messageLog.update({
        where: { id: log.id },
        data: { status: provider.live ? "SENT" : "SIMULATED", provider: provider.key, providerMessageId: result.providerMessageId ?? null, sentAt: now, error: provider.live ? null : "Test mode: this message was not sent to WhatsApp." },
      });
      sent++;
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
      // A request the provider refused outright (bad number, not on WhatsApp) will not succeed on retry.
      const refused = error instanceof ProviderError && error.status !== undefined && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
      const final = error instanceof DomainError || refused || log.attempts + 1 >= MAX_ATTEMPTS;
      logger.error("WhatsApp send failed", { messageId: log.id, final });
      await db.messageLog.update({
        where: { id: log.id },
        data: { status: final ? "FAILED" : "QUEUED", error: reason, provider: provider.key, scheduledFor: final ? log.scheduledFor : new Date(now.getTime() + 60_000 * 5 ** log.attempts) },
      });
      if (final) {
        failed++;
        // Only written down here. The hourly job acts on it, never this send loop itself.
        if (log.studentId) await recordEvent("message.failed", log.id);
      }
    }
  }
  return { considered: due.length, sent, failed };
}

const RANK = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3 } as const;

/** Applies a provider's delivery report. Statuses only move forward; failure always wins. */
export async function applyDeliveryStatus(providerMessageId: string, status: "sent" | "delivered" | "read" | "failed", at: Date, error?: string) {
  const log = await db.messageLog.findFirst({ where: { providerMessageId } });
  if (!log) return false;
  if (status === "failed") {
    await db.messageLog.update({ where: { id: log.id }, data: { status: "FAILED", error: (error ?? "The provider could not deliver this message.").slice(0, 300) } });
    if (log.studentId) await recordEvent("message.failed", log.id);
    return true;
  }
  const next = status.toUpperCase() as "SENT" | "DELIVERED" | "READ";
  const current = RANK[log.status as keyof typeof RANK] ?? 0;
  if (RANK[next] <= current) return true;
  await db.messageLog.update({
    where: { id: log.id },
    data: { status: next, ...(next === "DELIVERED" ? { deliveredAt: at } : {}), ...(next === "READ" ? { readAt: at, deliveredAt: log.deliveredAt ?? at } : {}) },
  });
  return true;
}

/** "STOP" from a student withdraws consent immediately. */
export async function handleInboundText(fromE164: string, text: string) {
  if (!/^\s*(stop|unsubscribe|opt.?out)\s*$/i.test(text)) return false;
  const { defaultCountryCode } = await whatsappConfig();
  const from = `+${fromE164.replace(/\D/g, "")}`;
  const same = (phone: string | null) => {
    const result = normalizePhone(phone, defaultCountryCode);
    return result.ok && result.e164 === from;
  };
  const [students, users] = await Promise.all([
    db.student.findMany({ where: { whatsappOptIn: true, phone: { not: null } }, select: { id: true, phone: true } }),
    db.user.findMany({ where: { whatsappOptIn: true, phone: { not: null } }, select: { id: true, phone: true } }),
  ]);
  const matchedStudents = students.filter((s) => same(s.phone));
  const matchedUsers = users.filter((u) => same(u.phone));
  for (const s of matchedStudents) {
    await db.student.update({ where: { id: s.id }, data: { whatsappOptIn: false, whatsappOptInAt: null } });
    await db.auditLog.create({ data: { actorLabel: "WhatsApp", action: "whatsapp.opt_out", entityType: "Student", entityId: s.id } });
  }
  for (const u of matchedUsers) {
    await db.user.update({ where: { id: u.id }, data: { whatsappOptIn: false } });
    await db.auditLog.create({ data: { actorId: u.id, actorLabel: "WhatsApp", action: "whatsapp.opt_out", entityType: "User", entityId: u.id } });
  }
  return matchedStudents.length + matchedUsers.length > 0;
}

// ---------------------------------------------------------------- Manual and custom messages

async function visibleStudents(actor: Actor, ids: string[]) {
  const found = await db.student.findMany({ where: { AND: [{ id: { in: ids } }, studentScope(actor)] }, select: { id: true } });
  if (found.length === 0) throw new NotFoundError();
  return found.map((s) => s.id);
}

/** A one-off message from staff, sent now or at a chosen time. */
export async function sendManualMessage(actor: Actor, input: { studentIds: string[]; body: string; at?: Date; emailOthers?: boolean }) {
  assertCan(actor, "notifications.send");
  if (input.studentIds.length > 200) throw new DomainError("Choose at most 200 students at a time.");
  const bad = unknownVariables(input.body).concat([...input.body.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).filter((v) => v in TEMPLATE_VARIABLES && v !== "name" && v !== "org"));
  if (bad.length) throw new DomainError(`A manual message can only use {name} and {org}, not ${[...new Set(bad)].map((b) => `{${b}}`).join(", ")}.`, { body: "Use only {name} and {org}." });
  if (input.emailOthers && input.at && input.at > new Date()) throw new DomainError("Email copies are sent at once, so they cannot be scheduled.", { emailOthers: "Send now, or untick this." });
  const ids = await visibleStudents(actor, input.studentIds);
  const settings = await getSettings();
  const batch = randomUUID();
  let queued = 0;
  let skipped = 0;
  const others: { studentId: string; name: string }[] = [];
  for (const id of ids) {
    const recipient = await recipientFor(id);
    if (!recipient) continue;
    const vars: Vars = { name: recipient.firstName, org: settings.organizationName };
    const created = await queueMessage({
      recipient,
      body: renderTemplate(input.body, vars),
      dedupeKey: `manual:${batch}:${id}`,
      scheduledFor: input.at ?? new Date(),
      kind: null,
      createdById: actor.userId,
    });
    if (created) queued++;
    else skipped++;
    if (!(await reachable(recipient))) others.push({ studentId: id, name: recipient.firstName });
  }
  // Those WhatsApp cannot reach get the same words by email, with a copy in their portal.
  if (input.emailOthers) {
    await notify(others.map(({ studentId, name }) => ({ studentId, type: "announcement", title: `A message from ${settings.organizationName}`, body: renderTemplate(input.body, { name, org: settings.organizationName }), whatsapp: false, dedupeKey: `manual:${batch}:${studentId}` })));
  }
  await audit(actor, { action: "whatsapp.manual_message", entityType: "MessageLog", metadata: { recipients: ids.length, scheduled: Boolean(input.at) } });
  if (!input.at || input.at <= new Date()) await dispatchMessages(ids.length + 5);
  return { recipients: ids.length, queued, skipped, emailed: input.emailOthers ? others.length : 0 };
}

// ---------------------------------------------------------------- Reading

export type HistoryFilters = { studentId?: string; propertyId?: string; status?: string; kind?: string; from?: Date; to?: Date; q?: string };

export function historyWhere(actor: Actor, f: HistoryFilters): Prisma.MessageLogWhereInput {
  // An empty scope (administrators) means "everyone"; as a relation filter it would match nothing.
  const scope = studentScope(actor);
  return {
    AND: [
      Object.keys(scope).length === 0 ? {} : { student: scope },
      f.studentId ? { studentId: f.studentId } : {},
      f.propertyId ? { student: { allocations: { some: { status: { in: ["ACTIVE", "RESERVED"] }, bed: { room: { propertyId: f.propertyId } } } } } } : {},
      f.status ? { status: f.status as never } : {},
      f.kind ? { kind: f.kind as never } : {},
      f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {},
      f.q ? { OR: [{ body: { contains: f.q, mode: "insensitive" } }, { student: { name: { contains: f.q, mode: "insensitive" } } }] } : {},
    ],
  };
}

export async function messageHistory(actor: Actor, f: HistoryFilters, skip: number, take: number) {
  assertCan(actor, "notifications.read");
  const where = historyWhere(actor, f);
  const [rows, total] = await Promise.all([
    db.messageLog.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, include: { student: { select: { id: true, name: true } }, rule: { select: { name: true } } } }),
    db.messageLog.count({ where }),
  ]);
  return { rows, total };
}

export async function messageCounts(actor: Actor) {
  assertCan(actor, "notifications.read");
  const where = historyWhere(actor, {});
  const grouped = await db.messageLog.groupBy({ by: ["status"], where, _count: true });
  const by = Object.fromEntries(grouped.map((g) => [g.status, g._count]));
  return { queued: by.QUEUED ?? 0, sent: (by.SENT ?? 0) + (by.DELIVERED ?? 0) + (by.READ ?? 0), failed: by.FAILED ?? 0, simulated: by.SIMULATED ?? 0, skipped: by.SKIPPED ?? 0 };
}

export async function retryMessage(actor: Actor, id: string) {
  assertCan(actor, "notifications.send");
  const log = await db.messageLog.findFirst({ where: { AND: [{ id }, historyWhere(actor, {})] } });
  if (!log) throw new NotFoundError();
  if (log.status !== "FAILED") throw new DomainError("Only failed messages can be retried.");
  await db.messageLog.update({ where: { id }, data: { status: "QUEUED", attempts: 0, error: null, scheduledFor: new Date() } });
  await audit(actor, { action: "whatsapp.retry", entityType: "MessageLog", entityId: id });
  await dispatchMessages(5);
}
