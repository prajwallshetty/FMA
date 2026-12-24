"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { audit } from "@/lib/audit";
import { checkbox, id, integer, optionalText } from "@/lib/forms/fields";
import { saveSettings } from "@/lib/settings";
import { saveRetention } from "./retention";
import { erasePersonalData, setProcessingRestriction } from "./service";

export const erasePerson = action({ schema: z.object({ id, person: z.enum(["student", "landlord"]) }) }, async (input, actor) => {
  await erasePersonalData(actor, input.person, input.id);
  return "Personal data erased. Invoices, payments and signed agreements were kept.";
});

export const restrictProcessing = action({ schema: z.object({ id, restricted: z.enum(["true", "false"]) }) }, async (input, actor) => {
  await setProcessingRestriction(actor, input.id, input.restricted === "true");
  return input.restricted === "true" ? "Processing is restricted. No messages or automations will use this person's data." : "The restriction is lifted.";
});

const months = integer(0, 120);

export const updateRetention = action(
  { schema: z.object({ retentionApplicantMonths: months, retentionFormerMonths: months, retentionMessageMonths: months, retentionIpMonths: months, confirmed: checkbox }), permission: "settings.manage" },
  async ({ confirmed, ...retention }, actor) => {
    await saveRetention(actor, retention, confirmed);
    return "Retention periods saved.";
  },
);

export const updateLegalTexts = action({ schema: z.object({ privacyNotice: optionalText(50_000), imprint: optionalText(10_000) }), permission: "settings.manage" }, async (input, actor) => {
  await saveSettings({ privacyNotice: input.privacyNotice ?? "", imprint: input.imprint ?? "" });
  await audit(actor, { action: "legal_texts.updated", entityType: "SystemSetting" });
  return "Legal texts saved.";
});
