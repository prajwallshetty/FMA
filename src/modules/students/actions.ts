"use server";
import { z } from "zod";
import { getActor } from "@/lib/auth/session";
import { action, publicAction } from "@/lib/forms/action";
import { checkbox, email, id, optionalDate, optionalText, text } from "@/lib/forms/fields";
import { DomainError } from "@/lib/errors";
import { clientIp, createSession } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions/actor";
import { createAccessLink, redeemAccessLink, revokeAccessLink } from "./access-link";
import * as service from "./service";

const profile = z.object({
  dateOfBirth: optionalDate,
  nationality: optionalText(80),
  addressLine: optionalText(200),
  city: optionalText(100),
  postcode: optionalText(20),
  country: optionalText(100),
  institution: optionalText(160),
  courseOfStudy: optionalText(160),
  studentNumber: optionalText(40),
  emergencyName: optionalText(120),
  emergencyPhone: optionalText(40),
  emergencyRelation: optionalText(60),
});

export const createStudent = action({ schema: profile.extend({ name: text(120), email, phone: optionalText(40) }), permission: "students.write" }, async (input, actor) => {
  const student = await service.createStudent(actor, input);
  return { redirect: `/bo/students/${student.id}` };
});

// Permission is checked in the service: students may edit themselves.
export const updateStudent = action({ schema: profile.extend({ id, name: text(120), phone: optionalText(40), whatsappOptIn: checkbox }) }, async ({ id: studentId, ...input }, actor) => {
  await service.updateStudent(actor, studentId, input);
  return "Profile saved.";
});

// Returns the raw link once, for the staff panel to show. Called directly by a
// client component, so it checks the session itself.
export async function generateAccessLink(studentId: string): Promise<{ url?: string; expiresAt?: string; error?: string }> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    const { url, expiresAt } = await createAccessLink(actor, studentId);
    return { url, expiresAt: expiresAt.toISOString() };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    return { error: "You cannot create a link for this student." };
  }
}

export const revokeLink = action({ schema: z.object({ id }), permission: "students.write" }, async (input, actor) => {
  await revokeAccessLink(actor, input.id);
  return "The access link no longer works.";
});

export const redeemLink = publicAction(z.object({ token: text(120) }), async (input) => {
  const userId = await redeemAccessLink(input.token, await clientIp());
  await createSession(userId);
  return { redirect: ROLE_HOME.STUDENT };
});

export const addNote = action({ schema: z.object({ id, body: text(2000) }), permission: "students.write" }, async (input, actor) => {
  await service.addStudentNote(actor, input.id, input.body);
  return "Note added.";
});

export const uploadPhoto = action({ schema: z.object({ id }), permission: "students.write" }, async (input, actor, form) => {
  await service.setStudentPhoto(actor, input.id, form.get("photo"));
  return "Photo updated.";
});
