"use server";
import { z } from "zod";
import { DomainError } from "@/lib/errors";
import { action } from "@/lib/forms/action";
import { checkbox, date, id, money, optionalText, text } from "@/lib/forms/fields";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { RoomStatus } from "@/generated/prisma/enums";
import * as service from "./service";

const MAX_PHOTOS = 8;

const inventory = z
  .string()
  .max(20_000)
  .transform((raw, ctx) => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      ctx.addIssue({ code: "custom", message: "The inventory could not be read. Reload the page and try again." });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.object({ item: text(120), condition: text(60), quantity: z.number().int().min(0).max(99), notes: optionalText(200) })).max(60));

const optionalMoney = z.preprocess((v) => (typeof v === "string" && v.trim() ? v : "0"), money);

async function storePhotos(form: FormData, prefix: string, userId: string) {
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_PHOTOS) throw new DomainError(`Add at most ${MAX_PHOTOS} photos at a time.`, { photos: `At most ${MAX_PHOTOS} photos.` });
  const keys: string[] = [];
  for (const file of files) keys.push((await storeUpload(file, prefix, IMAGE_TYPES, userId, "photos")).storageKey);
  return keys;
}

export const submitCheckIn = action(
  {
    schema: z.object({
      allocationId: id,
      checkInDate: date,
      roomCondition: text(1000),
      inventory,
      depositConfirmed: checkbox,
      signedDocsVerified: checkbox,
      notes: optionalText(2000),
    }),
    permission: "checkin.write",
  },
  async (input, actor, form) => {
    await service.assertCanInspect(actor, input.allocationId);
    const photoStorageKeys = await storePhotos(form, `checkin/${input.allocationId}`, actor.userId);
    await service.createCheckIn(actor, { ...input, photoStorageKeys });
    return "Check-in completed.";
  },
);

export const submitCheckOut = action(
  {
    schema: z.object({
      allocationId: id,
      checkOutDate: date,
      roomInspection: text(1000),
      inventory,
      damages: optionalText(2000),
      damageCost: optionalMoney,
      cleaningVerified: checkbox,
      cleaningNotes: optionalText(1000),
      depositDeductions: optionalMoney,
      invoiceRemainder: checkbox,
      roomStatusAfter: z.enum(RoomStatus).default(RoomStatus.AVAILABLE),
      settlementNotes: optionalText(1000),
      refundReference: optionalText(120),
    }),
    permission: "checkin.write",
  },
  async ({ inventory: inventoryVerification, ...input }, actor, form) => {
    await service.assertCanInspect(actor, input.allocationId);
    const photoStorageKeys = await storePhotos(form, `checkout/${input.allocationId}`, actor.userId);
    await service.createCheckOut(actor, { ...input, inventoryVerification, photoStorageKeys });
    return "Check-out completed. The deposit is settled and the room is updated.";
  },
);
