"use server";
import { z } from "zod";
import { getActor } from "@/lib/auth/session";
import { action } from "@/lib/forms/action";
import { checkbox, id, integer, stringList, text } from "@/lib/forms/fields";
import { DELAY_UNITS, type AutomationAction, type Operator } from "./definitions";
import { runAutomations } from "./engine";
import * as service from "./service";

const optional = (max: number) => z.string().max(max).default("");
const SLOTS = [0, 1, 2] as const;
const slot = (i: number) => ({
  [`field${i}`]: optional(40), [`op${i}`]: optional(4), [`value${i}`]: optional(40),
  [`to${i}`]: optional(12), [`title${i}`]: optional(160), [`body${i}`]: optional(1000), [`email${i}`]: checkbox, [`whatsapp${i}`]: checkbox,
});

const schema = z.object({
  id: z.string().max(64).optional(),
  name: text(120),
  trigger: text(40),
  delay: integer(0, 10_000).default(0),
  unit: z.enum(["minutes", "hours", "days"]),
  propertyIds: stringList,
  ...slot(0), ...slot(1), ...slot(2),
});

export const saveAutomation = action({ schema, permission: "settings.manage" }, async (raw, actor) => {
  const input = raw as z.output<typeof schema> & Record<string, string | boolean>;
  const rule = await service.saveRule(
    actor,
    {
      name: raw.name, trigger: raw.trigger, delayMinutes: raw.delay * DELAY_UNITS[raw.unit], propertyIds: raw.propertyIds,
      conditions: SLOTS.filter((i) => input[`field${i}`]).map((i) => ({ field: String(input[`field${i}`]), op: input[`op${i}`] as Operator, value: String(input[`value${i}`]) })),
      actions: SLOTS.filter((i) => input[`to${i}`]).map((i) => ({ to: input[`to${i}`] as AutomationAction["to"], title: String(input[`title${i}`]), body: String(input[`body${i}`]), email: Boolean(input[`email${i}`]), whatsapp: Boolean(input[`whatsapp${i}`]) })),
    },
    raw.id,
  );
  return raw.id ? "Automation saved." : { redirect: `/bo/settings/automations/${rule.id}?new=1` };
});

// Called straight from a switch, so it checks the session itself.
export async function toggleAutomation(ruleId: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
  const actor = await getActor();
  if (!actor) return { ok: false, message: "Please sign in again." };
  try {
    await service.setRuleEnabled(actor, String(ruleId), enabled === true);
    return { ok: true, message: enabled ? "Automation switched on." : "Automation switched off." };
  } catch {
    return { ok: false, message: "You cannot change this automation." };
  }
}

export const deleteAutomation = action({ schema: z.object({ id }), permission: "settings.manage" }, async (input, actor) => {
  await service.archiveRule(actor, input.id);
  return { redirect: "/bo/settings/automations" };
});

export const retryAutomation = action({ schema: z.object({ id }), permission: "settings.manage" }, async (input, actor) => {
  await service.retryRun(actor, input.id);
  await runAutomations(100);
  return "Tried again. See the result in the list.";
});
