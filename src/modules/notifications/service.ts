import "server-only";
import { db } from "@/lib/database/client";
import { appUrl } from "@/lib/env";
import { getEmailProvider } from "@/lib/integrations/email";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/permissions/actor";
import type { ListParams, Paged } from "@/lib/list";
import { getSettings } from "@/lib/settings";
import { dispatchMessages, queueMessage, type Recipient } from "@/modules/messaging/service";
import { DEFAULT_TEMPLATES, renderTemplate, UPDATE_TEMPLATE } from "@/modules/messaging/templates";
import { NotificationChannel, RoleName } from "@/generated/prisma/enums";
import type { Notification } from "@/generated/prisma/client";

export type Notice = {
  userId?: string;
  studentId?: string;
  landlordId?: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  dedupeKey: string;
  /** Set to false when another path already covers that channel. In-app is always written. */
  email?: boolean;
  whatsapp?: boolean;
};

const MAX_ATTEMPTS = 5;

export async function notify(notices: Notice | Notice[]) {
  const list = Array.isArray(notices) ? notices : [notices];
  if (list.length === 0) return;

  const userIds = [...new Set(list.map((n) => n.userId).filter((v): v is string => Boolean(v)))];
  const studentIds = [...new Set(list.map((n) => n.studentId).filter((v): v is string => Boolean(v)))];
  const landlordIds = [...new Set(list.map((n) => n.landlordId).filter((v): v is string => Boolean(v)))];

  const [users, students, landlords] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true, name: true, phone: true, whatsappOptIn: true } }) : [],
    studentIds.length ? db.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true, phone: true, whatsappOptIn: true, processingRestrictedAt: true } }) : [],
    landlordIds.length ? db.landlord.findMany({ where: { id: { in: landlordIds }, archivedAt: null }, select: { id: true } }) : [],
  ]);

  const people = new Map<string, { name: string; phone: string | null; whatsappOptIn: boolean } | null>([
    ...users.map((u) => [u.id, u] as const),
    ...students.map((s) => [s.id, s] as const),
    ...landlords.map((l) => [l.id, null] as const), // landlords are reached by email and in their portal
  ]);
  const now = new Date();
  const known = list.filter((n) => people.has((n.userId ?? n.studentId ?? n.landlordId)!));

  // While someone's data is restricted they still find news in their portal, but nothing is sent out.
  const restricted = new Set(students.filter((s) => s.processingRestrictedAt).map((s) => s.id));

  const rows = known.flatMap((notice) => {
    const { email: wantsEmail = true, whatsapp: _whatsapp, ...base } = notice;
    void _whatsapp;
    const email = wantsEmail && !restricted.has(notice.studentId ?? "");
    return [
      { ...base, channel: NotificationChannel.IN_APP, status: "SENT" as const, sentAt: now },
      ...(email ? [{ ...base, channel: NotificationChannel.EMAIL, status: "PENDING" as const }] : []),
    ];
  });
  if (rows.length === 0) return;
  await db.notification.createMany({ data: rows, skipDuplicates: true });

  // WhatsApp goes through the messaging module, so automatic news, reminders and
  // manual messages share one history, one consent check and one provider switch.
  const viaWhatsApp = known.flatMap((notice) => {
    const person = people.get((notice.userId ?? notice.studentId ?? notice.landlordId)!);
    return person?.whatsappOptIn && person.phone && notice.whatsapp !== false && !restricted.has(notice.studentId ?? "") ? [{ notice, person }] : [];
  });
  if (viaWhatsApp.length > 0) {
    const [{ organizationName }, saved] = await Promise.all([getSettings(), db.messageTemplate.findUnique({ where: { key: UPDATE_TEMPLATE } })]);
    const body = saved?.body ?? DEFAULT_TEMPLATES.find((t) => t.key === UPDATE_TEMPLATE)!.body;
    for (const { notice, person } of viaWhatsApp) {
      const recipient: Recipient = { studentId: notice.studentId, userId: notice.userId, name: person.name, phone: person.phone, optIn: true };
      await queueMessage({
        recipient,
        // One line: WhatsApp refuses template values that contain line breaks.
        body: renderTemplate(body, { name: person.name.split(" ")[0], message: `${notice.title}. ${notice.body}`.replace(/\s+/g, " "), org: organizationName }),
        dedupeKey: `notice:${notice.userId ?? notice.studentId}:${notice.dedupeKey}`,
        templateKey: UPDATE_TEMPLATE,
      });
    }
    await dispatchMessages(25);
  }
  await deliverNotifications(25);
}

export async function propertyManagers(propertyId: string | null) {
  const users = await db.user.findMany({
    where: {
      isActive: true,
      OR: [
        { roles: { some: { role: { name: RoleName.ADMIN } } } },
        ...(propertyId ? [{ propertyAssignments: { some: { propertyId } } }] : []),
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

export async function notifyManagers(propertyId: string | null, notice: Omit<Notice, "userId" | "studentId" | "landlordId">) {
  const ids = await propertyManagers(propertyId);
  await notify(ids.map((userId) => ({ ...notice, userId })));
}

export async function deliverNotifications(limit = 100) {
  const pending = await db.notification.findMany({
    where: { status: "PENDING", channel: "EMAIL", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
    include: {
      user: { select: { email: true } },
      student: { select: { email: true } },
      landlord: { select: { email: true } },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let sent = 0;
  for (const n of pending) {
    const claim = await db.notification.updateMany({
      where: { id: n.id, status: "PENDING", attempts: n.attempts },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 60_000 * 2 ** n.attempts) },
    });
    if (claim.count === 0) continue;
    const recipient = n.user ?? n.student ?? n.landlord;
    if (!recipient) continue;
    try {
      const url = n.link ? `${appUrl()}${n.link}` : null;
      const text = url ? `${n.body}\n\n${url}` : n.body;
      const { id } = await getEmailProvider().send({ to: recipient.email, subject: n.title, text, idempotencyKey: `notification-${n.id}` });
      await db.notification.update({ where: { id: n.id }, data: { status: "SENT", sentAt: new Date(), lastError: null, providerMessageId: id } });
      sent++;
    } catch (error) {
      logger.error("Notification delivery failed", { notificationId: n.id, channel: n.channel, error });
      await db.notification.update({
        where: { id: n.id },
        data: {
          status: n.attempts + 1 >= MAX_ATTEMPTS ? "FAILED" : "PENDING",
          lastError: error instanceof Error ? error.message.slice(0, 300) : "Unknown error",
        },
      });
    }
  }
  return { sent, considered: pending.length };
}

/**
 * What the email provider learned after accepting a message. A bounce or a spam
 * complaint means the person did not get it, so an admin is told.
 */
export async function applyEmailReport(report: { messageId?: string; outcome: "delivered" | "bounced" | "complained"; to: string; subject?: string; at: Date }) {
  const sent = report.messageId ? await db.notification.findFirst({ where: { providerMessageId: report.messageId, channel: "EMAIL" } }) : null;
  if (report.outcome === "delivered") {
    if (sent) await db.notification.update({ where: { id: sent.id }, data: { deliveredAt: report.at } });
    return;
  }
  const why = report.outcome === "bounced" ? "The address refused the message." : "The recipient marked it as spam.";
  if (sent) await db.notification.update({ where: { id: sent.id }, data: { status: "FAILED", lastError: why } });
  const admins = await db.user.findMany({ where: { isActive: true, roles: { some: { role: { name: RoleName.ADMIN } } } }, select: { id: true } });
  // Never by email: a message about a bounced email must not be able to bounce itself for ever.
  await notify(
    admins.map(({ id }) => ({
      userId: id,
      type: "email.bounced",
      title: "An email did not arrive",
      body: `The email to ${report.to} was not delivered. ${why} Check the address on their record.`,
      dedupeKey: `email-bounce:${report.messageId ?? `${report.to}:${report.at.toISOString().slice(0, 10)}`}`,
      email: false,
      whatsapp: false,
    })),
  );
}

export async function listNotifications(actor: Actor, params: ListParams): Promise<Paged<Notification>> {
  const where = {
    userId: actor.userId,
    channel: NotificationChannel.IN_APP,
    ...(params.filter("unread") ? { readAt: null } : {}),
  };
  const [rows, total] = await Promise.all([
    db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: params.skip, take: params.pageSize }),
    db.notification.count({ where }),
  ]);
  return { rows, total };
}

export const unreadCount = (actor: Actor) =>
  db.notification.count({ where: { userId: actor.userId, channel: "IN_APP", readAt: null } });

export const recentNotifications = (actor: Actor, take = 5) =>
  db.notification.findMany({ where: { userId: actor.userId, channel: "IN_APP" }, orderBy: { createdAt: "desc" }, take });

export async function markRead(actor: Actor, id?: string) {
  await db.notification.updateMany({
    where: { userId: actor.userId, channel: "IN_APP", readAt: null, ...(id ? { id } : {}) },
    data: { readAt: new Date() },
  });
}

export async function portalNotifications(target: { studentId?: string; landlordId?: string }, take = 10) {
  return db.notification.findMany({
    where: { ...target, channel: NotificationChannel.IN_APP },
    orderBy: { createdAt: "desc" },
    take,
  });
}
