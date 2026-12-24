"use server";
import { z } from "zod";
import { clientIp } from "@/lib/auth/session";
import { action, publicAction } from "@/lib/forms/action";
import { checkbox, email, id, optionalDate, optionalText, stringList, text } from "@/lib/forms/fields";
import { RoomType } from "@/generated/prisma/enums";
import * as service from "./service";

const optionalMoney = z
  .string()
  .optional()
  .transform((v) => {
    if (!v || !v.trim()) return undefined;
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
  });

const backOfficeSchema = z.object({
  studentId: id,
  propertyId: id,
  preferredRoom: z.enum(RoomType).optional(),
  moveInDate: optionalDate,
  moveOutDate: optionalDate,
  message: optionalText(2000),
});

export const createBackOfficeApplication = action({ schema: backOfficeSchema, permission: "applications.review" }, async (input, actor) => {
  const created = await service.createApplicationForStudent(actor, input);
  return { redirect: `/bo/applications/${created.id}` };
});

export const reviewApplication = action(
  {
    schema: z.object({
      id,
      decision: z.enum(["UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED", "APPROVED", "REJECTED", "MOVE_IN_READY"]),
      note: optionalText(2000),
    }),
    permission: "applications.review",
  },
  async (input, actor) => {
    await service.reviewApplication(actor, input.id, input.decision, input.note);
    return "Application updated.";
  },
);

export const cancelApplication = action({ schema: z.object({ id }), permission: "applications.review" }, async (input, actor) => {
  await service.cancelApplication(actor, input.id);
  return "Application cancelled.";
});

export const bulkStartReview = action({ schema: z.object({ ids: stringList }), permission: "applications.review" }, async (input, actor) => {
  const done = await service.bulkStartReview(actor, input.ids);
  return `${done} ${done === 1 ? "application" : "applications"} moved to review.`;
});

const publicSchema = z.object({
  name: text(120),
  email,
  phone: optionalText(40),
  dateOfBirth: optionalDate,
  nationality: optionalText(80),
  institution: optionalText(160),
  courseOfStudy: optionalText(160),
  studentNumber: optionalText(60),
  addressLine: optionalText(200),
  emergencyName: optionalText(120),
  emergencyPhone: optionalText(40),
  whatsappOptIn: checkbox,
  propertyId: z.string().max(64).optional(),
  preferredLocation: optionalText(120),
  preferredRoom: z.enum(RoomType).optional(),
  budget: optionalMoney,
  moveInDate: optionalDate,
  moveOutDate: optionalDate,
  expectedDuration: optionalText(80),
  message: optionalText(2000),
});

export const submitPublicApplication = publicAction(publicSchema, async (input, form) => {
  const ip = await clientIp();
  const result = await service.submitPublicApplication(input, form.get("file"), ip);
  return { redirect: `/apply?submitted=${encodeURIComponent(result.reference)}` };
});
