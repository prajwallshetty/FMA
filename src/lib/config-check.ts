// Looks at the server's settings for mistakes that would otherwise only show up
// when something silently fails. Names variables; never shows their values.
export type ConfigCheck = { name: string; level: "error" | "warning"; ok: boolean; detail: string };

type Env = Record<string, string | undefined>;

export function configChecks(env: Env): ConfigCheck[] {
  const has = (...names: string[]) => names.every((n) => env[n]?.trim());
  const some = (...names: string[]) => names.some((n) => env[n]?.trim());
  const staging = env.APP_ENV === "staging" || env.VERCEL_ENV === "preview";
  const check = (level: ConfigCheck["level"], name: string, ok: boolean, detail: string): ConfigCheck => ({ level, name, ok, detail: ok ? "Set up" : detail });

  const storage = has("S3_BUCKET", "AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY");
  const email = has("EMAIL_FROM") && (some("RESEND_API_KEY") || has("MS365_TENANT_ID", "MS365_CLIENT_ID", "MS365_CLIENT_SECRET", "MS365_SENDER"));
  const checks = [
    check("error", "Database", has("DATABASE_URL"), "DATABASE_URL is missing."),
    check("error", "Public address", /^https:\/\//.test(env.APP_URL ?? ""), "APP_URL must be the https:// address people use."),
    check("error", "Application secret", (env.APP_SECRET?.length ?? 0) >= 32, "APP_SECRET must be at least 32 characters."),
    check("error", "Scheduled jobs", (env.CRON_SECRET?.length ?? 0) >= 16, "CRON_SECRET is missing or too short, so scheduled jobs cannot run."),
    check("error", "Test mode off", staging || env.ALLOW_SANDBOX !== "true", "ALLOW_SANDBOX lets test payments pass as real. Remove it from production."),
    check("error", "File storage", storage || (!env.VERCEL && !env.S3_BUCKET), env.VERCEL ? "Vercel does not keep files on disk. Set S3_BUCKET, AWS_REGION and the two AWS keys." : "S3 is only partly set."),
    check("warning", "File storage in a bucket", storage, "Files are kept on this server's disk. Make sure it is backed up and survives a new release."),
    check("warning", "File storage in the EU", !storage || /^eu-/.test(env.AWS_REGION!), "AWS_REGION is not an EU region."),
    check("error", "Email", email, "No email provider: invitations, codes and reminders cannot be delivered. Set EMAIL_FROM and RESEND_API_KEY or the MS365 variables."),
    check("warning", "Email delivery reports", !env.RESEND_API_KEY || has("RESEND_WEBHOOK_SECRET"), "Set RESEND_WEBHOOK_SECRET to learn about bounced email."),
    check("error", "Stripe reports", !env.STRIPE_SECRET_KEY || has("STRIPE_WEBHOOK_SECRET"), "STRIPE_SECRET_KEY without STRIPE_WEBHOOK_SECRET: card payments stay switched off."),
    check("warning", "Stripe live payments", !/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? "") || env.STRIPE_LIVE_APPROVED === "true", "A live key is set but not approved (STRIPE_LIVE_APPROVED), so no card payments are taken."),
    check("warning", "WhatsApp reports", !env.WHATSAPP_META_TOKEN || has("WHATSAPP_META_APP_SECRET", "WHATSAPP_META_VERIFY_TOKEN"), "Set WHATSAPP_META_APP_SECRET and WHATSAPP_META_VERIFY_TOKEN to receive delivery reports and STOP replies."),
    check("warning", "Virus scanning", has("CLAMAV_HOST"), "No virus scanner: uploads are checked for type and active content only."),
    check("warning", "Backup results", (env.VERIFICATION_TOKEN?.length ?? 0) >= 32, "VERIFICATION_TOKEN is missing, so the nightly backup cannot report to this system."),
  ];
  return checks;
}
