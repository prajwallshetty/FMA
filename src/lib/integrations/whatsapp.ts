import "server-only";
import { appUrl, env, hasEnv, requireEnv } from "@/lib/env";
import { fetchWithRetry } from "./http";
import { sandboxRecord } from "./sandbox";

// The rest of the application talks only to this interface. Connecting a
// different WhatsApp provider means adding one adapter here, nothing else.
export type WhatsAppMessage = {
  /** E.164, for example +4915155501234. */
  to: string;
  /** Rendered text. Used for free-form messages and as the simulation record. */
  body: string;
  /** Approved template to use. Required by the platform outside the 24-hour reply window. */
  template?: { name: string; language: string; variables: string[] };
};

export type WhatsAppResult = { providerMessageId?: string };

export type WhatsAppProviderKey = "mock" | "twilio" | "meta";

export interface WhatsAppProvider {
  key: WhatsAppProviderKey;
  /** False for the test adapter: nothing leaves the system. */
  live: boolean;
  send(message: WhatsAppMessage): Promise<WhatsAppResult>;
}

// ---------------------------------------------------------------- Adapters

const mock: WhatsAppProvider = {
  key: "mock",
  live: false,
  async send(message) {
    await sandboxRecord("whatsapp", { to: message.to, body: message.body, template: message.template?.name });
    return {};
  },
};

const twilio: WhatsAppProvider = {
  key: "twilio",
  live: true,
  async send({ to, body, template }) {
    const sid = requireEnv("TWILIO_ACCOUNT_SID");
    const auth = Buffer.from(`${sid}:${requireEnv("TWILIO_AUTH_TOKEN")}`).toString("base64");
    const response = await fetchWithRetry("twilio", `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}` },
      body: new URLSearchParams({
        From: requireEnv("TWILIO_WHATSAPP_FROM"),
        To: `whatsapp:${to}`,
        StatusCallback: `${appUrl()}/api/webhooks/whatsapp/twilio`,
        // Twilio identifies an approved template by its content id (HX…).
        ...(template?.name.startsWith("HX")
          ? { ContentSid: template.name, ContentVariables: JSON.stringify(Object.fromEntries(template.variables.map((v, i) => [String(i + 1), v]))) }
          : { Body: body }),
      }),
    });
    const json = (await response.json().catch(() => ({}))) as { sid?: string };
    return { providerMessageId: json.sid };
  },
};

// WhatsApp Business Platform (Cloud API). Credentials come only from the
// environment: WHATSAPP_META_TOKEN and WHATSAPP_META_PHONE_NUMBER_ID.
// Meta retires each API version after about two years, so it can be raised without a release.
export const metaApiVersion = () => {
  const wanted = env("WHATSAPP_META_API_VERSION");
  return wanted && /^v\d{1,3}\.\d$/.test(wanted) ? wanted : "v25.0";
};

const meta: WhatsAppProvider = {
  key: "meta",
  live: true,
  async send({ to, body, template }) {
    const phoneId = requireEnv("WHATSAPP_META_PHONE_NUMBER_ID");
    const payload = template
      ? {
          messaging_product: "whatsapp",
          to: to.replace(/^\+/, ""),
          type: "template",
          template: {
            name: template.name,
            language: { code: template.language },
            components: template.variables.length ? [{ type: "body", parameters: template.variables.map((text) => ({ type: "text", text })) }] : [],
          },
        }
      : { messaging_product: "whatsapp", to: to.replace(/^\+/, ""), type: "text", text: { body, preview_url: false } };
    const response = await fetchWithRetry("whatsapp", `https://graph.facebook.com/${metaApiVersion()}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${requireEnv("WHATSAPP_META_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await response.json().catch(() => ({}))) as { messages?: { id?: string }[] };
    return { providerMessageId: json.messages?.[0]?.id };
  },
};

const ADAPTERS: Record<WhatsAppProviderKey, WhatsAppProvider> = { mock, twilio, meta };

// ---------------------------------------------------------------- Selection

export const metaConfigured = () => hasEnv("WHATSAPP_META_TOKEN", "WHATSAPP_META_PHONE_NUMBER_ID");
export const twilioConfigured = () => hasEnv("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM");

/** Which adapters have credentials in this environment. Never exposes the values. */
export function credentialStatus() {
  return {
    meta: { configured: metaConfigured(), needs: ["WHATSAPP_META_TOKEN", "WHATSAPP_META_PHONE_NUMBER_ID", "WHATSAPP_META_APP_SECRET", "WHATSAPP_META_VERIFY_TOKEN"], webhookReady: hasEnv("WHATSAPP_META_APP_SECRET", "WHATSAPP_META_VERIFY_TOKEN") },
    twilio: { configured: twilioConfigured(), needs: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM"], webhookReady: hasEnv("TWILIO_AUTH_TOKEN") },
  };
}

/**
 * The adapter this environment would use: WHATSAPP_PROVIDER when set and its
 * credentials exist, otherwise whichever provider has credentials, otherwise the
 * test adapter. Production without credentials therefore simulates, loudly.
 */
export function environmentProvider(): WhatsAppProvider {
  const wanted = env("WHATSAPP_PROVIDER");
  if (wanted === "mock") return mock;
  if (wanted === "meta" && metaConfigured()) return meta;
  if (wanted === "twilio" && twilioConfigured()) return twilio;
  if (!wanted && metaConfigured()) return meta;
  if (!wanted && twilioConfigured()) return twilio;
  return mock;
}

/** `forceTest` is the admin's "test mode" switch: it overrides live credentials. */
export const resolveWhatsAppProvider = (forceTest: boolean): WhatsAppProvider => (forceTest ? mock : environmentProvider());

export const getWhatsAppProvider = environmentProvider;
export { ADAPTERS as whatsappAdapters };
