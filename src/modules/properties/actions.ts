"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { checkbox, csvList, id, integer, money, optionalText, text } from "@/lib/forms/fields";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { BedStatus, PropertyType, RoomStatus, RoomType } from "@/generated/prisma/enums";
import * as service from "./service";

const coordinate = z.coerce.number().min(-180).max(180).optional();

const property = z.object({
  landlordId: id,
  name: text(120),
  type: z.enum(PropertyType),
  addressLine1: text(200),
  addressLine2: optionalText(200),
  city: text(100),
  postcode: text(20),
  country: text(100),
  latitude: coordinate,
  longitude: coordinate,
  description: optionalText(4000),
  timeZone: optionalText(64).refine((v) => {
    if (!v) return true;
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Enter a valid time zone, such as Europe/Berlin."),
  rentDetails: optionalText(500),
  depositAmount: z
    .string()
    .optional()
    .transform((v) => {
      if (!v || !v.trim()) return 0;
      const n = Number(v.replace(",", "."));
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
    }),
  amenities: csvList,
  isListed: checkbox,
});

const room = z.object({
  roomNumber: text(20),
  type: z.enum(RoomType),
  capacity: integer(1, 20),
  monthlyRent: money,
  status: z.enum(RoomStatus).optional(),
  amenities: csvList,
});

export const createProperty = action({ schema: property, permission: "properties.write" }, async (input, actor) => {
  const created = await service.createProperty(actor, input);
  return { redirect: `/bo/properties/${created.id}` };
});

export const updateProperty = action({ schema: property.extend({ id }), permission: "properties.write" }, async ({ id: propertyId, ...input }, actor) => {
  await service.updateProperty(actor, propertyId, input);
  return { redirect: `/bo/properties/${propertyId}` };
});

export const archiveProperty = action({ schema: z.object({ id }), permission: "properties.write" }, async (input, actor) => {
  await service.archiveProperty(actor, input.id);
  return { redirect: "/bo/properties" };
});

export const restoreProperty = action({ schema: z.object({ id }), permission: "properties.write" }, async (input, actor) => {
  await service.restoreProperty(actor, input.id);
  return "Property restored.";
});

export const uploadPropertyImage = action({ schema: z.object({ id, altText: optionalText(200) }), permission: "properties.write" }, async (input, actor, form) => {
  await service.assertPropertyAccess(actor, input.id);
  const stored = await storeUpload(form.get("file"), `properties/${input.id}`, IMAGE_TYPES, actor.userId);
  await service.addPropertyImage(actor, input.id, stored.storageKey, input.altText);
  return "Image added.";
});

export const removePropertyImage = action({ schema: z.object({ id }), permission: "properties.write" }, async (input, actor) => {
  await service.removePropertyImage(actor, input.id);
  return "Image removed.";
});

export const createRoom = action({ schema: room.extend({ propertyId: id }), permission: "properties.write" }, async ({ propertyId, ...input }, actor) => {
  await service.createRoom(actor, propertyId, input);
  return "Room added.";
});

export const updateRoom = action({ schema: room.extend({ id }), permission: "properties.write" }, async ({ id: roomId, ...input }, actor) => {
  await service.updateRoom(actor, roomId, input);
  return "Room updated.";
});

export const setRoomStatus = action({ schema: z.object({ id, status: z.enum(RoomStatus) }), permission: "properties.write" }, async (input, actor) => {
  await service.setRoomStatus(actor, input.id, input.status);
  return "Room status updated.";
});

export const archiveRoom = action({ schema: z.object({ id }), permission: "properties.write" }, async (input, actor) => {
  await service.archiveRoom(actor, input.id);
  return "Room archived.";
});

export const setBedStatus = action({ schema: z.object({ id, status: z.enum(BedStatus) }), permission: "properties.write" }, async (input, actor) => {
  await service.setBedStatus(actor, input.id, input.status);
  return "Bed updated.";
});
