import "server-only";
import { env, hasEnv } from "@/lib/env";
import { getAccounting } from "./accounting";
import { automationLive } from "./automation";
import { cleaningLive } from "./cleaning";
import { getEmailProvider } from "./email";
import { getESignature } from "./esignature";
import { getPaymentGateway } from "./payments";
import { getStorage } from "./storage";
import { getWhatsAppProvider } from "./whatsapp";

export type IntegrationStatus = { key: string; name: string; purpose: string; mode: "live" | "sandbox"; adapter: string };

const live = (isLive: boolean): "live" | "sandbox" => (isLive ? "live" : "sandbox");

// "live" means credentials are configured and the real adapter is selected. It
// does not assert the adapter has been verified against the provider.
export function integrationStatuses(): IntegrationStatus[] {
  const payment = getPaymentGateway();
  const esign = getESignature();
  const email = getEmailProvider();
  const whatsapp = getWhatsAppProvider();
  const accounting = getAccounting();
  const storage = getStorage();
  return [
    { key: "stripe", name: "Stripe", purpose: "Online rent payments", mode: live(payment.key === "STRIPE"), adapter: payment.key.toLowerCase() },
    { key: "docusign", name: "DocuSign", purpose: "Contract e-signature", mode: live(esign.key === "docusign"), adapter: esign.key },
    { key: "email", name: "Email", purpose: "Resend or Microsoft 365", mode: live(email.key !== "sandbox"), adapter: email.key },
    { key: "whatsapp", name: "WhatsApp", purpose: "Reminders and messages to students", mode: live(whatsapp.live), adapter: whatsapp.key },
    { key: "accounting", name: "Accounting", purpose: "Xero sync or DATEV export", mode: live(accounting.key !== "sandbox"), adapter: accounting.key },
    { key: "maps", name: "Google Maps", purpose: "Property location embed", mode: live(hasEnv("NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY")), adapter: env("NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY") ? "embed" : "directions link" },
    { key: "cleaning", name: "Cleaning API", purpose: "External cleaning service", mode: live(cleaningLive()), adapter: cleaningLive() ? "http" : "sandbox" },
    { key: "automation", name: "Zapier / Make", purpose: "Signed outbound events", mode: live(automationLive()), adapter: automationLive() ? "webhook" : "sandbox" },
    { key: "storage", name: "Cloud storage", purpose: "Files and photographs", mode: live(storage.key === "s3"), adapter: storage.key },
  ];
}
