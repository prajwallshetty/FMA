import "server-only";
import { db } from "@/lib/database/client";
import { appUrl } from "@/lib/env";
import { getEmailProvider } from "@/lib/integrations/email";
import { getWhatsAppProvider } from "@/lib/integrations/whatsapp";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/permissions/actor";
import type { ListParams, Paged } from "@/lib/list";
import { NotificationChannel, RoleName } from "@/generated/prisma/enums";
import type { Notification } from "@/generated/prisma/client";

export type Notice = {
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  // The same key for the same user and channel never produces a second message.
  dedupeKey: string;
  // Set when WhatsApp is delivered by another path (the reminder engine) so the
  // person does not get the same message twice.
  skipWhatsApp?: boolean;
  // In-app only: no email and no WhatsApp row.
  inAppOnly?: boolean;
};

const MAX_ATTEMPTS = 5;

export async function notify(notices: Notice | Notice[]) {
  const list = Array.isArray(notices) ? notices : [notices];
  if (list.length === 0) return;
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(list.map((n) => n.userId))] }, isActive: true },
    select: { id: true, phone: true, whatsappOptIn: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  const now = new Date();
  const rows = list.flatMap((notice) => {
    const user = byId.get(notice.userId);
    if (!user) return [];
    const { skipWhatsApp, inAppOnly, ...base } = notice;
    return [
      { ...base, channel: NotificationChannel.IN_APP, status: "SENT" as const, sentAt: now },
      ...(inAppOnly ? [] : [{ ...base, channel: NotificationChannel.EMAIL, status: "PENDING" as const }]),
      ...(user.whatsappOptIn && user.phone && !skipWhatsApp && !inAppOnly ? [{ ...base, channel: NotificationChannel.WHATSAPP, status: "PENDING" as const }] : []),
    ];
  });
  await db.notification.createMany({ data: rows, skipDuplicates: true });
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

export async function notifyManagers(propertyId: string | null, notice: Omit<Notice, "userId">) {
  const ids = await propertyManagers(propertyId);
  await notify(ids.map((userId) => ({ ...notice, userId })));
}

// Outbox delivery. A failure never fails the business action that queued the
// message; the job retries with backoff. The conditional update claims a row
// so overlapping runs cannot send it twice.
export async function deliverNotifications(limit = 100) {
  const pending = await db.notification.findMany({
    where: { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
    include: { user: { select: { email: true, phone: true } } },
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
    try {
      const url = n.link ? `${appUrl()}${n.link}` : null;
      const text = url ? `${n.body}\n\n${url}` : n.body;
      if (n.channel === "EMAIL") await getEmailProvider().send({ to: n.user.email, subject: n.title, text });
      if (n.channel === "WHATSAPP" && n.user.phone) await getWhatsAppProvider().send({ to: n.user.phone, body: `${n.title}\n${text}` });
      await db.notification.update({ where: { id: n.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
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
