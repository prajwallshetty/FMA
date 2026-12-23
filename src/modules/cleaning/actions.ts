"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { zonedDateTime } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { id, optionalText, text } from "@/lib/forms/fields";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { CleaningFrequency } from "@/generated/prisma/enums";
import * as service from "./service";

const when = z.string({ error: "Choose a date and time." }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time.");

export const createTask = action(
  {
    schema: z.object({
      propertyId: id,
      roomId: z.string().max(64).optional(),
      studentId: z.string().max(64).optional(),
      title: text(160),
      instructions: optionalText(2000),
      scheduledFor: when,
      checklist: optionalText(2000).transform((v) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean)),
    }),
    permission: "cleaning.manage",
  },
  async (input, actor) => {
    const { timeZone } = await getSettings();
    const task = await service.createCleaningTask(actor, { ...input, scheduledFor: zonedDateTime(input.scheduledFor, timeZone) });
    return { redirect: `/bo/cleaning/${task.id}` };
  },
);

export const createSchedule = action(
  {
    schema: z.object({
      propertyId: id,
      roomId: z.string().max(64).optional(),
      studentId: z.string().max(64).optional(),
      title: text(160),
      instructions: optionalText(2000),
      frequency: z.enum(CleaningFrequency),
      nextDueAt: when,
      checklist: optionalText(2000).transform((v) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean)),
    }),
    permission: "cleaning.manage",
  },
  async (input, actor) => {
    const { timeZone } = await getSettings();
    await service.createCleaningSchedule(actor, { ...input, nextDueAt: zonedDateTime(input.nextDueAt, timeZone) });
    return "Cleaning schedule created and task assigned.";
  },
);

export const setScheduleActive = action({ schema: z.object({ id, active: z.enum(["true", "false"]) }), permission: "cleaning.manage" }, async (input, actor) => {
  await service.setCleaningScheduleActive(actor, input.id, input.active === "true");
  return input.active === "true" ? "Schedule resumed." : "Schedule paused. No new turns will be created.";
});

export const assignStudent = action({ schema: z.object({ id, studentId: id }), permission: "cleaning.manage" }, async (input, actor) => {
  await service.assignCleaningStudent(actor, input.id, input.studentId);
  return "Student assigned to cleaning task.";
});

export const verifyTask = action(
  { schema: z.object({ id, outcome: z.enum(["VERIFIED", "MISSED"]), note: optionalText(1000) }), permission: "cleaning.manage" },
  async (input, actor) => {
    await service.verifyCleaningTask(actor, input.id, input.outcome, input.note);
    return input.outcome === "VERIFIED" ? "Cleaning verified." : "Missed cleaning recorded.";
  },
);

export const uploadInspectionPhoto = action({ schema: z.object({ id }), permission: "cleaning.manage" }, async (input, actor, form) => {
  await service.getCleaningTask(actor, input.id);
  const stored = await storeUpload(form.get("file"), `cleaning/${input.id}`, IMAGE_TYPES, actor.userId);
  await service.addInspectionPhoto(actor, input.id, stored.storageKey);
  return "Inspection photo uploaded.";
});
