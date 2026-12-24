import "server-only";
import { hmacHex } from "@/lib/auth/crypto";
import { env, hasEnv, requireEnv } from "@/lib/env";
import { fetchWithRetry } from "./http";
import { sandboxRecord } from "./sandbox";

export const automationLive = () => hasEnv("AUTOMATION_WEBHOOK_URL", "AUTOMATION_WEBHOOK_SECRET");

/**
 * Passes an event on to Zapier or Make. Throws when that fails: the caller
 * keeps the event and tries again later, so `id` lets the receiver spot repeats.
 */
export async function forwardEvent(event: { id: string; type: string; occurredAt: Date; data: Record<string, unknown> }) {
  if (!automationLive()) return sandboxRecord("automation", { type: event.type, data: event.data });
  const body = JSON.stringify({ id: event.id, type: event.type, occurredAt: event.occurredAt.toISOString(), data: event.data });
  await fetchWithRetry("automation", requireEnv("AUTOMATION_WEBHOOK_URL"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": hmacHex(env("AUTOMATION_WEBHOOK_SECRET")!, body) },
    body,
  });
}
