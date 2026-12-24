"use server";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { clientIp } from "@/lib/auth/session";
import { db } from "@/lib/database/client";
import { appUrl } from "@/lib/env";
import { enforceRateLimit } from "@/lib/rate-limit";
import { DomainError } from "@/lib/errors";
import { publicAction } from "@/lib/forms/action";
import { checkbox, id, money, optionalDate, optionalText, text } from "@/lib/forms/fields";
import { IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import {
  requireLandlordPortal,
  requireStudentPortal,
  sendPortalVerificationCode,
  verifyAndConsumePortalCode,
} from "@/modules/access/service";
import { acknowledgeCheckIn } from "@/modules/checkin/service";
import {
  addStudentCleaningPhoto,
  completeStudentCleaningTask,
  toggleStudentChecklistItem,
} from "@/modules/cleaning/service";
import { portalDeclineContract, portalSignContract } from "@/modules/contracts/service";
import { createStudentPortalMaintenance } from "@/modules/maintenance/service";
import { startOnlinePayment } from "@/modules/rent/online";
import { PAY_RETURN_COOKIE } from "@/modules/rent/pay-return";
import { contactChange } from "@/modules/students/service";
import {
  AccessSubjectType,
  MaintenanceCategory,
  MaintenancePriority,
  PhotoStage,
  SignerType,
} from "@/generated/prisma/enums";

async function reqUserAgent() {
  return (await headers()).get("user-agent")?.slice(0, 200);
}

export const requestVerificationCode = publicAction(
  z.object({
    token: text(200),
    subjectType: z.enum(AccessSubjectType),
    purpose: text(100),
  }),
  async (input) => {
    const ip = await clientIp();
    const res = await sendPortalVerificationCode(input.token, input.subjectType, input.purpose, ip);
    return res.previewCode
      ? `Verification code sent to ${res.maskedEmail}. (Sandbox preview code: ${res.previewCode})`
      : `A 6-digit verification code has been sent to ${res.maskedEmail}.`;
  },
);

export const signStudentAgreement = publicAction(
  z.object({
    token: text(200),
    contractId: id,
    signatureText: text(120),
    signatureImage: z.string().max(420_000).optional(),
    verificationCode: text(10),
    agreeTerms: checkbox,
  }),
  async (input) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    if (!input.agreeTerms) throw new DomainError("Confirm that you agree to the terms before signing.", { agreeTerms: "Required." });
    const ip = await clientIp();
    const { complete } = await portalSignContract({
      contractId: input.contractId,
      accessTokenId: portal.tokenId,
      signerType: SignerType.STUDENT,
      subjectId: portal.student.id,
      signerName: portal.student.name,
      signerEmail: portal.student.email,
      signatureText: input.signatureText,
      signatureImage: input.signatureImage,
      verificationCode: input.verificationCode,
      ipAddress: ip,
      userAgent: await reqUserAgent(),
    });
    return complete ? "Agreement signed by everyone. The final PDF is ready to download." : "Your signature is recorded. We will tell you when everyone has signed.";
  },
);

export const signLandlordAgreement = publicAction(
  z.object({
    token: text(200),
    contractId: id,
    signatureText: text(120),
    signatureImage: z.string().max(420_000).optional(),
    verificationCode: text(10),
    agreeTerms: checkbox,
  }),
  async (input) => {
    const portal = await requireLandlordPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    if (!input.agreeTerms) throw new DomainError("Confirm that you agree to the terms before signing.", { agreeTerms: "Required." });
    const ip = await clientIp();
    const { complete } = await portalSignContract({
      contractId: input.contractId,
      accessTokenId: portal.tokenId,
      signerType: SignerType.LANDLORD,
      subjectId: portal.landlord.id,
      signerName: portal.landlord.contactName,
      signerEmail: portal.landlord.email,
      signatureText: input.signatureText,
      signatureImage: input.signatureImage,
      verificationCode: input.verificationCode,
      ipAddress: ip,
      userAgent: await reqUserAgent(),
    });
    return complete ? "Agreement signed by everyone. The final PDF is ready to download." : "Your signature is recorded. We will tell you when everyone has signed.";
  },
);

export const submitPortalMaintenance = publicAction(
  z.object({
    token: text(200),
    category: z.enum(MaintenanceCategory),
    priority: z.enum(MaintenancePriority),
    title: text(160),
    description: text(4000),
  }),
  async (input, form) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    let photoKey: string | undefined;
    const file = form.get("file");
    if (file instanceof File && file.size > 0) {
      const stored = await storeUpload(file, `maintenance/student-${portal.student.id}`, IMAGE_TYPES, `student:${portal.student.id}`);
      photoKey = stored.storageKey;
    }
    await createStudentPortalMaintenance(portal.student.id, portal.tokenId, portal.student.email, input, photoKey);
    return "Maintenance request submitted.";
  },
);

export const togglePortalCleaningChecklist = publicAction(
  z.object({ token: text(200), itemId: id, isDone: checkbox }),
  async (input) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    await toggleStudentChecklistItem(portal.student.id, input.itemId, input.isDone);
    return "Checklist updated.";
  },
);

export const uploadPortalCleaningPhoto = publicAction(
  z.object({ token: text(200), taskId: id, stage: z.enum([PhotoStage.BEFORE, PhotoStage.AFTER]) }),
  async (input, form) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    const stored = await storeUpload(form.get("file"), `cleaning/${input.taskId}`, IMAGE_TYPES, `student:${portal.student.id}`);
    await addStudentCleaningPhoto(portal.student.id, input.taskId, input.stage, stored.storageKey);
    return "Cleaning photo added.";
  },
);

export const completePortalCleaning = publicAction(
  z.object({ token: text(200), taskId: id, note: optionalText(1000) }),
  async (input) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    await completeStudentCleaningTask(portal.student.id, input.taskId, input.note);
    return "Cleaning marked as completed. Waiting for manager verification.";
  },
);

export const acknowledgePortalCheckIn = publicAction(
  z.object({ token: text(200), checkInId: id, note: optionalText(500) }),
  async (input) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    await acknowledgeCheckIn(portal.student.id, input.checkInId, input.note);
    return "Check-in inventory acknowledged.";
  },
);

export const updateStudentPortalProfile = publicAction(
  z.object({
    token: text(200),
    phone: optionalText(40),
    whatsappOptIn: checkbox,
    dateOfBirth: optionalDate,
    nationality: optionalText(80),
    institution: optionalText(160),
    courseOfStudy: optionalText(160),
    addressLine: optionalText(200),
    city: optionalText(100),
    postcode: optionalText(20),
    country: optionalText(100),
    emergencyName: optionalText(120),
    emergencyPhone: optionalText(40),
    emergencyRelation: optionalText(60),
    verificationCode: text(10),
  }),
  async (input) => {
    const portal = await requireStudentPortal(input.token);
    if (!portal) throw new DomainError("This access link is invalid, expired or revoked.");
    const ip = await clientIp();
    await verifyAndConsumePortalCode(portal.tokenId, "UPDATE_PROFILE", input.verificationCode, portal.student.email, ip);

    const { token: _t, verificationCode: _v, ...patch } = input;
    void _t;
    void _v;
    const contact = await contactChange(portal.student, patch);
    await db.$transaction([
      db.student.update({ where: { id: portal.student.id }, data: { ...patch, ...contact.data } }),
      ...(contact.consent
        ? [db.auditLog.create({ data: { accessTokenId: portal.tokenId, actorLabel: portal.student.email, action: contact.consent, entityType: "Student", entityId: portal.student.id, ipAddress: ip } })]
        : []),
      db.auditLog.create({
        data: {
          accessTokenId: portal.tokenId,
          actorLabel: portal.student.email,
          action: "student.portal_profile_updated",
          entityType: "Student",
          entityId: portal.student.id,
          ipAddress: ip,
        },
      }),
    ]);
    return "Personal information updated.";
  },
);

export const payOnline = publicAction(
  z.object({ token: text(200), invoiceId: id.optional(), depositId: id.optional(), amount: money.optional() }),
  async ({ token, ...target }) => {
    const portal = await requireStudentPortal(token);
    if (!portal) throw new DomainError("Your link is no longer valid.");
    await enforceRateLimit(`checkout:${portal.student.id}`, 10, 900);
    const url = await startOnlinePayment(portal.student.id, target);
    // Lets the return page find the way back without the private link ever going to the payment provider.
    (await cookies()).set(PAY_RETURN_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: appUrl().startsWith("https"), path: "/pay", maxAge: 3600 });
    return { redirect: url };
  },
);

export const declineAgreement = publicAction(
  z.object({ token: text(200), party: z.enum(SignerType), contractId: id, reason: optionalText(500), verificationCode: text(10), confirmDecline: checkbox }),
  async (input) => {
    const signer =
      input.party === SignerType.STUDENT
        ? await requireStudentPortal(input.token).then((p) => p && { tokenId: p.tokenId, id: p.student.id, email: p.student.email })
        : await requireLandlordPortal(input.token).then((p) => p && { tokenId: p.tokenId, id: p.landlord.id, email: p.landlord.email });
    if (!signer) throw new DomainError("This access link is invalid, expired or revoked.");
    if (!input.confirmDecline) throw new DomainError("Tick the box to confirm that you will not sign.", { confirmDecline: "Required." });
    await portalDeclineContract({ contractId: input.contractId, accessTokenId: signer.tokenId, signerType: input.party, subjectId: signer.id, signerEmail: signer.email, reason: input.reason, verificationCode: input.verificationCode, ipAddress: await clientIp() });
    return "You have declined this agreement. We have been told and will be in touch.";
  },
);
