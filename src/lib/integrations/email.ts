import "server-only";
import { appUrl, env, hasEnv, requireEnv, sandboxAllowed } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { emailHtml } from "./email-html";
import { fetchWithRetry, ProviderError } from "./http";
import { sandboxRecord } from "./sandbox";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  /** Sending twice with the same key delivers once, where the provider supports it. */
  idempotencyKey?: string;
};
/** `id` is the provider's own name for the message, used to match delivery reports. */
export type EmailResult = { id?: string };

export interface EmailProvider {
  key: "resend" | "microsoft365" | "sandbox";
  send(message: EmailMessage): Promise<EmailResult>;
}

async function html({ subject, text }: EmailMessage) {
  const { organizationName, privacyNotice, imprint } = await getSettings();
  const links = [...(privacyNotice ? [{ label: "Privacy notice", href: `${appUrl()}/privacy` }] : []), ...(imprint ? [{ label: "Imprint", href: `${appUrl()}/imprint` }] : [])];
  return emailHtml({ subject, text, organization: organizationName, links });
}

const resend: EmailProvider = {
  key: "resend",
  async send(message) {
    const { to, subject, text, idempotencyKey } = message;
    const response = await fetchWithRetry("resend", "https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requireEnv("RESEND_API_KEY")}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: requireEnv("EMAIL_FROM"), to, subject, text, html: await html(message) }),
    });
    const json = (await response.json().catch(() => ({}))) as { id?: string };
    return { id: json.id };
  },
};

async function graphToken() {
  const response = await fetchWithRetry(
    "microsoft365",
    `https://login.microsoftonline.com/${requireEnv("MS365_TENANT_ID")}/oauth2/v2.0/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        client_id: requireEnv("MS365_CLIENT_ID"),
        client_secret: requireEnv("MS365_CLIENT_SECRET"),
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    },
  );
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new ProviderError("microsoft365", "no access token returned");
  return access_token;
}

const microsoft365: EmailProvider = {
  key: "microsoft365",
  async send(message) {
    const { to, subject } = message;
    const sender = encodeURIComponent(requireEnv("MS365_SENDER"));
    await fetchWithRetry("microsoft365", `https://graph.microsoft.com/v1.0/users/${sender}/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await graphToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: "HTML", content: await html(message) },
          toRecipients: [{ emailAddress: { address: to } }],
        },
      }),
    });
    return {};
  },
};

const sandbox: EmailProvider = {
  key: "sandbox",
  async send({ to, subject, text }) {
    // Never pretend in production: a message that was not sent must count as failed.
    if (!sandboxAllowed()) throw new ProviderError("email", "no email provider is configured");
    await sandboxRecord("email", { to, subject, text });
    return {};
  },
};

export function getEmailProvider(): EmailProvider {
  if (hasEnv("RESEND_API_KEY", "EMAIL_FROM")) return resend;
  if (hasEnv("MS365_TENANT_ID", "MS365_CLIENT_ID", "MS365_CLIENT_SECRET", "MS365_SENDER")) return microsoft365;
  return sandbox;
}

export const emailFrom = () => env("EMAIL_FROM");
