"use server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getActor } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { action } from "@/lib/forms/action";
import { checkbox, id, integer, optionalText, stringList, text } from "@/lib/forms/fields";
import { zonedDateTime } from "@/lib/format";
import { getSettings, saveSettings } from "@/lib/settings";
import { completeDuty } from "@/modules/cleaning/duties";
import { createCustomRule, deleteCustomRule, runReminders, setRuleEnabled, updateRule, updateTemplate } from "./reminders";
import { retryMessage, saveWhatsappConfig, sendManualMessage } from "./service";

const rule = z.object({
  name: text(120),
  timing: z.enum(["before", "on", "after"]),
  days: integer(0, 90).default(0),
  sendTime: text(5),
  repeatEveryDays: z.preprocess((v) => (v === undefined || v === "" ? null : v), integer(1, 365).nullable()),
  propertyIds: stringList,
  studentIds: stringList,
  enabled: checkbox,
});
const offset = (r: { timing: "before" | "on" | "after"; days: number }) => (r.timing === "before" ? -r.days : r.timing === "after" ? r.days : 0);

export const sendMessage = action(
  { schema: z.object({ studentIds: stringList, body: text(1000), sendAt: optionalText(20) }), permission: "notifications.send" },
  async (input, actor) => {
    if (input.studentIds.length === 0) throw new DomainError("Choose at least one student.", { studentIds: "Choose at least one student." });
    const at = input.sendAt ? zonedDateTime(input.sendAt, (await getSettings()).timeZone) : undefined;
    const r = await sendManualMessage(actor, { studentIds: input.studentIds, body: input.body, at });
    const skipped = r.queued < r.recipients ? ` ${r.recipients - r.queued} could not be queued.` : "";
    return at && at > new Date() ? `Scheduled for ${r.recipients} student(s).${skipped}` : `Queued for ${r.recipients} student(s). Check the history for the delivery result.${skipped}`;
  },
);

export const retry = action({ schema: z.object({ id }), permission: "notifications.send" }, async (input, actor) => {
  await retryMessage(actor, input.id);
  return "Retried. Check the history for the result.";
});

export const saveRule = action({ schema: rule.extend({ id, templateKey: text(80) }), permission: "settings.manage" }, async (input, actor) => {
  await updateRule(actor, input.id, { name: input.name, offsetDays: offset(input), sendTime: input.sendTime, repeatEveryDays: input.repeatEveryDays, propertyIds: input.propertyIds, studentIds: input.studentIds, templateKey: input.templateKey });
  return "Reminder saved.";
});

export const createRule = action({ schema: rule.extend({ body: text(1000) }), permission: "settings.manage" }, async (input, actor) => {
  await createCustomRule(actor, { name: input.name, enabled: input.enabled, offsetDays: offset(input), sendTime: input.sendTime, repeatEveryDays: input.repeatEveryDays, propertyIds: input.propertyIds, studentIds: input.studentIds, body: input.body });
  return { message: "Custom reminder created.", redirect: "/bo/settings/reminders" };
});

export const removeRule = action({ schema: z.object({ id }), permission: "settings.manage" }, async (input, actor) => {
  await deleteCustomRule(actor, input.id);
  return "Reminder deleted.";
});

// Called straight from a switch, so it checks the session itself.
export async function toggleRule(ruleId: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
  const actor = await getActor();
  if (!actor) return { ok: false, message: "Please sign in again." };
  try {
    await setRuleEnabled(actor, ruleId, enabled);
    return { ok: true, message: enabled ? "Reminder switched on." : "Reminder switched off." };
  } catch {
    return { ok: false, message: "You cannot change this reminder." };
  }
}

export const saveTemplate = action(
  { schema: z.object({ key: text(80), body: text(1000), whatsappTemplateName: optionalText(120), language: text(10), whatsappApproved: checkbox }), permission: "settings.manage" },
  async (input, actor) => {
    await updateTemplate(actor, input.key, { body: input.body, whatsappTemplateName: input.whatsappTemplateName || null, whatsappApproved: input.whatsappApproved, language: input.language });
    return "Template saved.";
  },
);

export const saveWhatsapp = action({ schema: z.object({ testMode: checkbox, defaultCountryCode: text(5) }), permission: "settings.manage" }, async (input, actor) => {
  await saveWhatsappConfig(actor, { testMode: input.testMode, defaultCountryCode: input.defaultCountryCode });
  return input.testMode ? "Saved. Test mode is on: messages are recorded but not sent." : "Saved. Live sending is on.";
});

export const runRemindersNow = action({ schema: z.object({}), permission: "settings.manage" }, async (_input, actor) => {
  const r = await runReminders();
  await audit(actor, { action: "reminders.run_manually", entityType: "ReminderRule", metadata: { queued: r.queued } });
  return `Checked ${r.rules} reminder(s): ${r.queued} new message(s) queued, ${r.sent} handled, ${r.failed} failed.`;
});

export const saveCleaningSchedule = action(
  { schema: z.object({ enabled: checkbox, weekday: integer(0, 6), everyWeeks: integer(1, 8), missedAlertAfter: integer(1, 20), propertyIds: stringList }), permission: "settings.manage" },
  async (input, actor) => {
    await saveSettings({ studentCleaning: { enabled: input.enabled, weekday: input.weekday, everyWeeks: input.everyWeeks, missedAlertAfter: input.missedAlertAfter, propertyIds: input.propertyIds } });
    await audit(actor, { action: "settings.updated", entityType: "SystemSetting", metadata: { studentCleaning: input.enabled } });
    return "Cleaning schedule saved.";
  },
);

export const markDutyDone = action({ schema: z.object({ id }) }, async (input, actor) => {
  await completeDuty(actor, input.id);
  return "Marked as done. Thank you!";
});

