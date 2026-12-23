import "server-only";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { hmacHex, safeEqual } from "@/lib/auth/crypto";
import { DomainError } from "@/lib/errors";
import { appSecret, appUrl, hasEnv, requireEnv, sandboxAllowed } from "@/lib/env";
import { ProviderError } from "./http";

export type CheckoutInput = {
  transactionId: string;
  invoiceId: string;
  description: string;
  amount: number;
  currency: string;
  customerEmail: string;
};

// A provider event reduced to what settlement needs.
export type PaymentEvent = {
  eventId: string;
  type: string;
  outcome: "succeeded" | "failed" | "expired" | "ignored";
  providerRef?: string;
  transactionId?: string;
  message?: string;
};

export interface PaymentGateway {
  key: "STRIPE" | "SANDBOX";
  createCheckout(input: CheckoutInput): Promise<{ providerRef: string; url: string }>;
  parseWebhook(rawBody: string, headers: Headers): Promise<PaymentEvent>;
  /** `key` names this refund, so a retry is not paid twice and a second partial refund is not mistaken for the first. */
  refund(providerRef: string, amount: number, key: string): Promise<void>;
}

const stripeClient = () => new Stripe(requireEnv("STRIPE_SECRET_KEY"), { maxNetworkRetries: 3, timeout: 10_000 });

export class WebhookSignatureError extends Error {}

const stripeGateway: PaymentGateway = {
  key: "STRIPE",
  async createCheckout({ transactionId, invoiceId, description, amount, currency, customerEmail }) {
    const session = await stripeClient().checkout.sessions.create(
      {
        mode: "payment",
        // Short window: an open session for an invoice that gets paid elsewhere is a double-payment risk.
        expires_at: Math.floor(Date.now() / 1000) + 1800,
        customer_email: customerEmail,
        client_reference_id: invoiceId,
        metadata: { transactionId, invoiceId },
        payment_intent_data: { metadata: { transactionId, invoiceId } },
        line_items: [
          { quantity: 1, price_data: { currency: currency.toLowerCase(), unit_amount: amount, product_data: { name: description } } },
        ],
        success_url: `${appUrl()}/student/payments/${invoiceId}?checkout=returned`,
        cancel_url: `${appUrl()}/student/payments/${invoiceId}?checkout=cancelled`,
      },
      { idempotencyKey: transactionId },
    );
    if (!session.url) throw new ProviderError("stripe", "checkout session has no URL");
    return { providerRef: session.id, url: session.url };
  },
  async parseWebhook(rawBody, headers) {
    let event: Stripe.Event;
    try {
      event = stripeClient().webhooks.constructEvent(rawBody, headers.get("stripe-signature") ?? "", requireEnv("STRIPE_WEBHOOK_SECRET"));
    } catch {
      throw new WebhookSignatureError("Invalid Stripe signature");
    }
    const base = { eventId: event.id, type: event.type };
    switch (event.type) {
      case "checkout.session.completed":
        return event.data.object.payment_status === "paid"
          ? { ...base, outcome: "succeeded", providerRef: event.data.object.id }
          : { ...base, outcome: "ignored" }; // Async methods settle in a later event.
      case "checkout.session.async_payment_succeeded":
        return { ...base, outcome: "succeeded", providerRef: event.data.object.id };
      case "checkout.session.async_payment_failed":
        return { ...base, outcome: "failed", providerRef: event.data.object.id, message: "Payment failed." };
      case "checkout.session.expired":
        return { ...base, outcome: "expired", providerRef: event.data.object.id };
      case "payment_intent.payment_failed":
        return {
          ...base,
          outcome: "failed",
          transactionId: event.data.object.metadata.transactionId,
          message: event.data.object.last_payment_error?.message ?? "Payment failed.",
        };
      default:
        return { ...base, outcome: "ignored" };
    }
  },
  async refund(providerRef, amount, key) {
    const stripe = stripeClient();
    const session = await stripe.checkout.sessions.retrieve(providerRef);
    const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (!paymentIntent) throw new ProviderError("stripe", "session has no payment intent");
    await stripe.refunds.create({ payment_intent: paymentIntent, amount }, { idempotencyKey: `refund-${key}` });
  },
};

// Sandbox events pass through the same signature check and settlement code as
// real ones, so this exercises the whole pipeline without moving money.
const sandboxSignature = (rawBody: string) => hmacHex(appSecret(), `sandbox-payment:${rawBody}`);

export function signSandboxPaymentEvent(event: PaymentEvent) {
  const rawBody = JSON.stringify(event);
  return { rawBody, signature: sandboxSignature(rawBody) };
}

const sandboxGateway: PaymentGateway = {
  key: "SANDBOX",
  async createCheckout() {
    if (!sandboxAllowed()) throw new DomainError("Online payments are not available right now.");
    const providerRef = `sbx_cs_${randomUUID()}`;
    return { providerRef, url: `/sandbox/checkout/${providerRef}` };
  },
  async parseWebhook(rawBody, headers) {
    if (!sandboxAllowed() || !safeEqual(headers.get("x-sandbox-signature") ?? "", sandboxSignature(rawBody))) {
      throw new WebhookSignatureError("Invalid sandbox signature");
    }
    return JSON.parse(rawBody) as PaymentEvent;
  },
  async refund() {},
};

export const getPaymentGateway = (): PaymentGateway =>
  hasEnv("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET") ? stripeGateway : sandboxGateway;
