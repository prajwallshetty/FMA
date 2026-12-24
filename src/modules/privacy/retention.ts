import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { addMonths } from "@/lib/format";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/permissions/actor";
import { getSettings, saveSettings } from "@/lib/settings";
import { ConflictError } from "@/lib/errors";
import { erase, erasureBlockers } from "./service";
import type { Prisma } from "@/generated/prisma/client";

// How long personal data is kept (GDPR article 5(1)(e)). Every period is in
// months and 0 means "keep", which is where a new system starts: erasing cannot
// be undone, so an admin has to decide on each period first.
export type Retention = { retentionApplicantMonths: number; retentionFormerMonths: number; retentionMessageMonths: number; retentionIpMonths: number };

/** A wrong setting should be noticed long before everyone is gone. */
const PER_RUN = 50;

const applicants = (before: Date): Prisma.StudentWhereInput => ({
  erasedAt: null,
  processingRestrictedAt: null,
  createdAt: { lt: before },
  allocations: { none: {} },
  invoices: { none: {} },
  applications: { every: { status: { in: ["REJECTED", "CANCELLED"] }, updatedAt: { lt: before } } },
});

const formerResidents = (before: Date): Prisma.StudentWhereInput => ({
  erasedAt: null,
  processingRestrictedAt: null,
  allocations: { some: { status: "ENDED" }, every: { OR: [{ status: "CANCELLED" }, { status: "ENDED", endDate: { lt: before } }] } },
  applications: { none: { updatedAt: { gte: before } } },
});

async function duePeople(retention: Retention, now: Date) {
  const { retentionApplicantMonths: a, retentionFormerMonths: f } = retention;
  const groups = [...(a ? [applicants(addMonths(now, -a))] : []), ...(f ? [formerResidents(addMonths(now, -f))] : [])];
  if (groups.length === 0) return [];
  return db.student.findMany({ where: { OR: groups }, select: { id: true }, orderBy: { createdAt: "asc" } });
}

/** How many people these periods would erase if they applied now. */
export const countDuePeople = async (retention: Retention, now = new Date()) => (await duePeople(retention, now)).length;

export async function applyRetention(now = new Date()) {
  const settings = await getSettings();
  let erased = 0;
  let waiting = 0;
  for (const { id } of await duePeople(settings, now)) {
    if (erased >= PER_RUN) break;
    // Unpaid rent or a deposit still held is a reason to keep someone's details.
    if ((await erasureBlockers("student", id)).length > 0) {
      waiting++;
      continue;
    }
    try {
      await erase("system", "student", id);
      erased++;
    } catch (error) {
      logger.error("A person whose data is due could not be erased", { studentId: id, error });
      waiting++;
    }
  }
  const { retentionMessageMonths: m, retentionIpMonths: i } = settings;
  const messages = m
    ? (await db.messageLog.updateMany({ where: { createdAt: { lt: addMonths(now, -m) }, body: { not: "Erased" }, status: { not: "QUEUED" } }, data: { body: "Erased", toAddress: null, error: null } })).count +
      (await db.notification.deleteMany({ where: { createdAt: { lt: addMonths(now, -m) }, status: { not: "PENDING" } } })).count
    : 0;
  const addresses = i ? (await db.auditLog.updateMany({ where: { createdAt: { lt: addMonths(now, -i) }, ipAddress: { not: null } }, data: { ipAddress: null } })).count : 0;
  return { erased, waiting, messages, addresses };
}

export async function saveRetention(actor: Actor, retention: Retention, confirmed: boolean) {
  const due = await countDuePeople(retention);
  if (due > 0 && !confirmed) {
    throw new ConflictError(`With these periods the personal data of ${due} ${due === 1 ? "person" : "people"} would be erased, starting tonight. Tick the box below if that is right.`);
  }
  await saveSettings(retention);
  await audit(actor, { action: "retention.updated", entityType: "SystemSetting", metadata: { ...retention } });
}
