"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { checkbox, email, id, integer, optionalText, stringList, text } from "@/lib/forms/fields";
import { DEFAULT_APPLICATION_FIELDS, getSettings, saveSettings } from "@/lib/settings";
import { audit } from "@/lib/audit";
import { RoleName } from "@/generated/prisma/enums";
import { deliveryMessage } from "@/modules/invitations/service";
import * as service from "./service";

export const createUser = action({ schema: z.object({ name: text(120), email, phone: optionalText(40), role: z.enum(RoleName) }), permission: "users.manage" }, async (input, actor) => {
  const { delivery } = await service.createUser(actor, input);
  return deliveryMessage(delivery);
});

export const setActive = action({ schema: z.object({ id, active: z.enum(["true", "false"]) }), permission: "users.manage" }, async (input, actor) => {
  await service.setUserActive(actor, input.id, input.active === "true");
  return "User updated.";
});

export const setRole = action({ schema: z.object({ id, role: z.enum(RoleName) }), permission: "users.manage" }, async (input, actor) => {
  await service.setUserRole(actor, input.id, input.role);
  return "Role changed. The user must sign in again.";
});

export const revokeSessions = action({ schema: z.object({ id }), permission: "users.manage" }, async (input, actor) => {
  const count = await service.revokeSessions(actor, input.id);
  return count === 0 ? "That user had no active sessions." : `Signed out of ${count} ${count === 1 ? "session" : "sessions"}.`;
});

export const setProperties = action({ schema: z.object({ id, properties: stringList }), permission: "users.manage" }, async (input, actor) => {
  await service.setManagerProperties(actor, input.id, input.properties);
  return "Assignments saved.";
});

export const setManagerUserPermissions = action({ schema: z.object({ id, permissions: stringList }), permission: "roles.manage" }, async (input, actor) => {
  await service.setManagerPermissions(actor, input.id, input.permissions);
  return "Manager permissions saved.";
});

export const setPermissions = action({ schema: z.object({ role: z.enum(RoleName), permissions: stringList }), permission: "roles.manage" }, async (input, actor) => {
  await service.setRolePermissions(actor, input.role, input.permissions);
  return "Manager role permissions saved.";
});

export const updateSettings = action(
  {
    schema: z.object({
      organizationName: text(120),
      companyAddress: optionalText(300),
      companyEmail: optionalText(160),
      currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code."),
      timeZone: text(60).refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Enter a valid IANA time zone."),
      rentDueDay: integer(1, 28),
      invoiceLeadDays: integer(0, 28),
      contractExpiryDays: integer(1, 90),
      landlordCountersigns: checkbox,
      onlinePayments: checkbox,
      invitationExpiryDays: integer(1, 30),
      accessLinkExpiryDays: integer(1, 365),
      reminderDays: text(60).transform((v, ctx) => {
        const days = v.split(",").map((d) => Number(d.trim()));
        if (days.some((d) => !Number.isInteger(d) || d < 0)) {
          ctx.addIssue({ code: "custom", message: "Use whole days separated by commas." });
          return z.NEVER;
        }
        return days;
      }),
      cleaningChecklist: text(2000).transform((v) => v.split("\n").map((l) => l.trim()).filter(Boolean)),
      agreementTerms: text(20000),
      landlordAgreementTerms: text(20000),
    }),
    permission: "settings.manage",
  },
  async (input, actor) => {
    await getSettings();
    await saveSettings(input);
    await audit(actor, { action: "settings.updated", entityType: "SystemSetting" });
    return "Settings saved.";
  },
);

export const updateApplicationFormConfig = action(
  {
    schema: z.object({
      enabled: stringList,
      required: stringList,
    }),
    permission: "settings.manage",
  },
  async (input, actor) => {
    const enabled = new Set(input.enabled);
    const required = new Set(input.required);
    // Name and email are always enabled & required so student records never duplicate or break.
    enabled.add("name");
    enabled.add("email");
    required.add("name");
    required.add("email");

    const updated = DEFAULT_APPLICATION_FIELDS.map((f) => ({
      ...f,
      enabled: enabled.has(f.key),
      required: enabled.has(f.key) && required.has(f.key),
    }));
    await saveSettings({ applicationFields: updated });
    await audit(actor, { action: "settings.application_form_updated", entityType: "SystemSetting" });
    return "Public application form fields saved.";
  },
);
