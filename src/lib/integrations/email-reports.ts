import "server-only";
import { createHmac } from "node:crypto";
import { safeEqual } from "@/lib/auth/crypto";
import { env } from "@/lib/env";
import { WebhookSignatureError } from "./payments";

// Resend signs its delivery reports the Svix way: HMAC-SHA256 over
// "<id>.<timestamp>.<body>" with the secret after its "whsec_" prefix.
const MAX_AGE_SECONDS = 300;

export function verifyResendSignature(rawBody: string, headers: Headers, now = Date.now()) {
  const secret = env("RESEND_WEBHOOK_SECRET");
  const id = headers.get("svix-id") ?? "";
  const timestamp = headers.get("svix-timestamp") ?? "";
  if (!secret || !id || !(Math.abs(now / 1000 - Number(timestamp)) <= MAX_AGE_SECONDS)) throw new WebhookSignatureError("Invalid signature");
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  // Several signatures are sent while the secret is being changed.
  const given = (headers.get("svix-signature") ?? "").split(" ").map((part) => part.replace(/^v1,/, ""));
  if (!given.some((signature) => safeEqual(signature, expected))) throw new WebhookSignatureError("Invalid signature");
  return id;
}

const OUTCOMES = { "email.delivered": "delivered", "email.bounced": "bounced", "email.complained": "complained" } as const;

export function parseResendReport(rawBody: string) {
  const event = JSON.parse(rawBody) as { type?: string; created_at?: string; data?: { email_id?: string; to?: string[]; subject?: string } };
  const outcome = OUTCOMES[event.type as keyof typeof OUTCOMES];
  const at = new Date(event.created_at ?? Date.now());
  return { type: event.type ?? "unknown", report: outcome ? { messageId: event.data?.email_id, outcome, to: event.data?.to?.[0] ?? "an unknown address", subject: event.data?.subject, at: Number.isNaN(at.getTime()) ? new Date() : at } : null };
}
