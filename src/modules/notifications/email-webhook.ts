import "server-only";
import { parseResendReport, verifyResendSignature } from "@/lib/integrations/email-reports";
import { beginWebhook, finishWebhook } from "@/lib/webhooks";
import { applyEmailReport } from "./service";

export async function handleEmailWebhook(rawBody: string, headers: Headers) {
  const eventId = verifyResendSignature(rawBody, headers);
  const { type, report } = parseResendReport(rawBody);
  if (!(await beginWebhook("resend", eventId, type))) return { duplicate: true };
  try {
    if (report) await applyEmailReport(report);
    await finishWebhook("resend", eventId, report ? "PROCESSED" : "IGNORED");
    return { processed: Boolean(report) };
  } catch (error) {
    await finishWebhook("resend", eventId, "FAILED", error instanceof Error ? error.message : "Unknown error");
    throw error;
  }
}
