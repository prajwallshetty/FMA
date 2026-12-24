"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { checkbox, id, optionalText, text } from "@/lib/forms/fields";
import { zonedDateTime } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { storePhotos } from "@/lib/uploads";
import { MaintenanceCategory, MaintenancePriority, RoomInspectionType } from "@/generated/prisma/enums";
import * as service from "./service";

const when = z.string({ error: "Choose a date and time." }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time.");
const inZone = async (local: string) => zonedDateTime(local, (await getSettings()).timeZone);

export const planInspection = action(
  {
    schema: z.object({
      propertyId: id,
      roomId: z.string().max(64).optional(),
      type: z.enum(RoomInspectionType),
      scheduledFor: when,
      message: optionalText(500),
      checklist: optionalText(2000).transform((v) => (v ?? "").split("\n").map((l) => l.trim().slice(0, 120)).filter(Boolean).slice(0, 30)),
      tell: checkbox,
    }),
    permission: "checkin.write",
  },
  async (input, actor) => {
    const { inspection } = await service.planInspection(actor, { ...input, scheduledFor: await inZone(input.scheduledFor) });
    return { redirect: `/bo/inspections/${inspection.id}` };
  },
);

export const moveInspection = action({ schema: z.object({ id, scheduledFor: when }), permission: "checkin.write" }, async (input, actor) => {
  const told = await service.moveInspection(actor, input.id, await inZone(input.scheduledFor));
  return told > 0 ? "New time saved. The residents have been told." : "New time saved.";
});

export const cancelInspection = action({ schema: z.object({ id }), permission: "checkin.write" }, async (input, actor) => {
  await service.cancelInspection(actor, input.id);
  return "Inspection cancelled.";
});

export const completeInspection = action({ schema: z.object({ id, summary: optionalText(2000) }), permission: "checkin.write" }, async (input, actor, form) => {
  const { checklist, status } = await service.getInspection(actor, input.id);
  const findings = service.itemsOf(checklist).map((_, i) => {
    const state = form.get(`item${i}`);
    return { ok: state === "ok" ? true : state === "problem" ? false : null, note: String(form.get(`note${i}`) ?? "").trim().slice(0, 300) };
  });
  // Checked again when saving. Here it keeps photos of a refused request out of storage.
  const photoStorageKeys = status === "SCHEDULED" ? await storePhotos(form, `inspections/${input.id}`, actor.userId) : [];
  const result = await service.completeInspection(actor, input.id, { findings, summary: input.summary, photoStorageKeys });
  return result === "PASSED" ? "Inspection saved. Everything is in order." : "Inspection saved. Something needs to be done.";
});

export const openRepair = action({ schema: z.object({ id, title: text(160), category: z.enum(MaintenanceCategory), priority: z.enum(MaintenancePriority) }), permission: "maintenance.create" }, async (input, actor) => {
  const request = await service.openRepair(actor, input.id, input);
  return { redirect: `/bo/maintenance/${request.id}` };
});
