import "server-only";
import { db, type Tx } from "@/lib/database/client";
import type { Actor } from "@/lib/permissions/actor";
import type { Prisma } from "@/generated/prisma/client";

type Entry = {
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
};

// Pass a transaction client so the audit row commits with the change it records.
export async function audit(actor: Actor | "system", entry: Entry, client: Tx | typeof db = db) {
  await client.auditLog.create({
    data: {
      actorId: actor === "system" ? null : actor.userId,
      actorLabel: actor === "system" ? "System" : actor.email,
      ...entry,
    },
  });
}

/** For things people do without a back-office session: students in their portal, or someone signing in. */
export async function auditStudent(studentId: string, entry: Entry, client: Tx | typeof db = db) {
  const student = await client.student.findUnique({ where: { id: studentId }, select: { email: true } });
  await client.auditLog.create({ data: { actorLabel: student?.email ?? "Student", ...entry } });
}

export async function auditUser(user: { id: string; email: string }, action: string, ipAddress?: string) {
  await db.auditLog.create({ data: { actorId: user.id, actorLabel: user.email, action, entityType: "User", entityId: user.id, ipAddress } });
}
