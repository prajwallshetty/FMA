import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/database/client";
import { sandboxAllowed } from "@/lib/env";
import { getPaymentGateway, signSandboxPaymentEvent } from "@/lib/integrations/payments";
import { handlePaymentWebhook } from "./online";

/** The test payment behind a page, or null wherever test payments are not allowed. */
export async function sandboxCheckout(ref: string) {
  if (!sandboxAllowed() || getPaymentGateway().key !== "SANDBOX") return null;
  return db.paymentTransaction.findUnique({ where: { provider_providerRef: { provider: "SANDBOX", providerRef: ref } }, select: { amount: true, currency: true, status: true } });
}

/** Sends the same kind of signed report a real provider would, through the same settlement code. */
export async function reportSandboxOutcome(ref: string, outcome: "succeeded" | "failed") {
  const checkout = await sandboxCheckout(ref);
  if (checkout?.status !== "PENDING") return false;
  const { rawBody, signature } = signSandboxPaymentEvent({ eventId: `sbx_evt_${randomUUID()}`, type: `sandbox.${outcome}`, outcome, providerRef: ref });
  await handlePaymentWebhook(rawBody, new Headers({ "x-sandbox-signature": signature }));
  return true;
}
