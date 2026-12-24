import "server-only";
import { db, type Tx } from "@/lib/database/client";
import { logger } from "@/lib/logger";
import type { TriggerKey } from "./definitions";

/**
 * Writes down that something happened. Pass the transaction of the change, so
 * the event is saved with it or not at all. The same key is only kept once.
 */
export async function recordEvent(type: TriggerKey, entityId: string, client: Tx | typeof db = db, options: { key?: string; occurredAt?: Date } = {}) {
  await client.automationEvent.createMany({
    data: [{ type, entityId, dedupeKey: `${type}:${options.key ?? entityId}`, ...(options.occurredAt ? { occurredAt: options.occurredAt } : {}) }],
    skipDuplicates: true,
  });
}

/**
 * Deals with new events right after a change was saved. The change must never
 * fail because of an automation, and whatever goes wrong here is picked up by
 * the hourly job. Loaded late because the engine itself sends messages.
 */
export async function processEventsSoon() {
  try {
    const { runAutomations } = await import("./engine");
    await runAutomations(25);
  } catch (error) {
    logger.error("Automations will be retried by the hourly job", { error });
  }
}
