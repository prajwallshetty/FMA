import { rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { DomainError, NotFoundError } from "@/lib/errors";
import { DEFAULT_APPLICATION_FIELDS, saveSettings } from "@/lib/settings";
import {
  generateAccessLink,
  inspectAccessToken,
  requireLandlordPortal,
  requireStudentPortal,
  revokeAccessLinks,
  sendPortalVerificationCode,
  verifyAndConsumePortalCode,
} from "@/modules/access/service";
import { allocateRoom } from "@/modules/allocations/service";
import { submitPublicApplication } from "@/modules/applications/service";
import { acknowledgeCheckIn, createCheckIn, createCheckOut } from "@/modules/checkin/service";
import { createCustomContract, portalSignContract, sendContract } from "@/modules/contracts/service";
import { createDocumentTemplate } from "@/modules/documents/service";
import { approvedApplication, makeWorld, resetDatabase, signAs, term } from "../helpers";

type World = Awaited<ReturnType<typeof makeWorld>>;
const MAIL = `${process.env.SANDBOX_DIR}/sandbox-mail.log`;
const rawToken = (link: { path: string }) => link.path.split("/").pop()!;

describe("FMA V2 unique links, OTP verification, public /apply & check-in/out", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    rmSync(MAIL, { force: true });
    w = await makeWorld();
  });

  it("issues SHA-256 hashed access tokens, rejects cross-subject access, revokes and regenerates cleanly", async () => {
    const first = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: true });
    const firstToken = rawToken(first);
    expect(first.path).toBe(`/student/${firstToken}`);

    // Raw token is never stored in DB.
    expect(await db.accessToken.count({ where: { tokenHash: firstToken } })).toBe(0);
    const stored = await db.accessToken.findUniqueOrThrow({ where: { tokenHash: sha256(firstToken) } });
    expect(stored.studentId).toBe(w.studentA.id);

    // Works for student portal, rejected for landlord portal.
    expect((await requireStudentPortal(firstToken))?.student.id).toBe(w.studentA.id);
    expect(await requireLandlordPortal(firstToken)).toBeNull();

    // Regenerating revokes prior active tokens for the same student.
    const second = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: false });
    const secondToken = rawToken(second);
    expect(secondToken).not.toBe(firstToken);
    expect(await inspectAccessToken(firstToken, "STUDENT")).toMatchObject({ state: "revoked" });
    expect((await requireStudentPortal(secondToken))?.student.id).toBe(w.studentA.id);

    // Expired token is rejected.
    await db.accessToken.update({ where: { id: second.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await inspectAccessToken(secondToken, "STUDENT")).toMatchObject({ state: "expired" });

    // ManagerB cannot manage access link for ManagerA's scoped student once linked to propertyA.
    await db.studentApplication.create({ data: { studentId: w.studentA.id, propertyId: w.propertyA.id, status: "SUBMITTED" } });
    await expect(revokeAccessLinks(w.managerB, "STUDENT", w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);

    // Revoking works for authorized manager.
    const third = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: false });
    await revokeAccessLinks(w.managerA, "STUDENT", w.studentA.id);
    expect(await requireStudentPortal(rawToken(third))).toBeNull();
  });

  it("enforces 6-digit OTP verification, attempt lockout, and one-time consumption", async () => {
    const link = await generateAccessLink(w.admin, { subjectType: "LANDLORD", subjectId: w.landlordA.id, sendEmail: false });
    const issued = await sendPortalVerificationCode(rawToken(link), "LANDLORD", "CONTRACT_SIGN", "5.5.5.5");
    expect(issued.previewCode).toMatch(/^\d{6}$/);

    for (let i = 0; i < 5; i++) {
      await expect(verifyAndConsumePortalCode(link.id, "CONTRACT_SIGN", "000000", w.landlordA.email, "5.5.5.5")).rejects.toThrow(
        /incorrect/i,
      );
    }
    await expect(verifyAndConsumePortalCode(link.id, "CONTRACT_SIGN", "000000", w.landlordA.email, "5.5.5.5")).rejects.toThrow(
      /Too many wrong verification codes/,
    );
    // Even the real code fails once locked.
    await expect(
      verifyAndConsumePortalCode(link.id, "CONTRACT_SIGN", issued.previewCode!, w.landlordA.email, "5.5.5.5"),
    ).rejects.toThrow(/Too many/);

    // Fresh code succeeds once and cannot be replayed.
    const fresh = await sendPortalVerificationCode(rawToken(link), "LANDLORD", "CONTRACT_SIGN", "5.5.5.5");
    await expect(
      verifyAndConsumePortalCode(link.id, "CONTRACT_SIGN", fresh.previewCode!, w.landlordA.email, "5.5.5.5"),
    ).resolves.toBeTruthy();
    await expect(
      verifyAndConsumePortalCode(link.id, "CONTRACT_SIGN", fresh.previewCode!, w.landlordA.email, "5.5.5.5"),
    ).rejects.toThrow(/Request a fresh verification code/);
  });

  it("enforces admin-configurable required fields on public /apply and uploads applicant ID", async () => {
    await saveSettings({
      applicationFields: DEFAULT_APPLICATION_FIELDS.map((f) => ({
        ...f,
        required: f.key === "name" || f.key === "email" || f.key === "institution",
      })),
    });

    await expect(
      submitPublicApplication({ name: "Test User", email: "cfg.test@test.local" }, null, "6.6.6.6"),
    ).rejects.toBeInstanceOf(DomainError);

    const idFile = new File(["%PDF-1.7 applicant passport"], "passport.pdf", { type: "application/pdf" });
    const result = await submitPublicApplication(
      { name: "Test User", email: "cfg.test@test.local", institution: "TU Berlin", propertyId: w.propertyA.id },
      idFile,
      "6.6.6.6",
    );
    const app = await db.studentApplication.findUniqueOrThrow({ where: { id: result.applicationId } });
    expect(app.status).toBe("SUBMITTED");
    expect(await db.document.count({ where: { studentId: app.studentId, category: "STUDENT_APPLICATION" } })).toBe(1);
  });

  it("populates DocumentTemplate placeholders and signs Landlord agreements with internal e-signature certificate", async () => {
    const template = await createDocumentTemplate(w.admin, {
      name: "Landlord Custom Mandate",
      category: "LANDLORD_AGREEMENT",
      bodyText: "Agreement {{reference}} for {{landlord_name}} managing {{property_name}} at {{property_address}}",
    });

    const contract = await createCustomContract(w.admin, {
      type: "LANDLORD_AGREEMENT",
      title: "Landlord Management Mandate",
      templateId: template.id,
      landlordId: w.landlordA.id,
      propertyId: w.propertyA.id,
    });
    await sendContract(w.admin, contract.id);

    const link = await generateAccessLink(w.admin, { subjectType: "LANDLORD", subjectId: w.landlordA.id, sendEmail: false });
    const otp = await sendPortalVerificationCode(rawToken(link), "LANDLORD", `SIGN_${contract.id}`, "7.7.7.7");

    await portalSignContract({
      contractId: contract.id,
      accessTokenId: link.id,
      signerType: "LANDLORD",
      subjectId: w.landlordA.id,
      signerName: w.landlordA.contactName,
      signerEmail: w.landlordA.email,
      signatureText: "Helga Brandt",
      verificationCode: otp.previewCode!,
      ipAddress: "7.7.7.7",
      userAgent: "vitest",
    });

    const signed = await db.contract.findUniqueOrThrow({ where: { id: contract.id }, include: { signatures: true } });
    expect(signed.status).toBe("SIGNED");
    expect(signed.signatures[0]).toMatchObject({ signerType: "LANDLORD", signatureText: "Helga Brandt", verificationMethod: "EMAIL_OTP" });
  });

  it("runs full Check-In -> Student Acknowledgement -> Check-Out -> Deposit Settlement -> Room Availability update", async () => {
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    // Single-bed room so status transitions to OCCUPIED / AVAILABLE automatically.
    const singleRoom = await db.room.create({
      data: {
        propertyId: w.propertyA.id,
        roomNumber: "S99",
        type: "SINGLE",
        capacity: 1,
        monthlyRent: 75000,
        status: "AVAILABLE",
        amenities: [],
        beds: { create: { label: "Bed 1" } },
      },
      include: { beds: true },
    });

    const allocation = await allocateRoom(w.managerA, {
      applicationId: app.id,
      bedId: singleRoom.beds[0].id,
      startDate,
      endDate,
      depositAmount: 75000,
    });
    const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
    await sendContract(w.managerA, contract.id);
    await signAs(w.managerA, "STUDENT", w.studentA, contract.id);
    await signAs(w.managerA, "LANDLORD", { ...w.landlordA, name: w.landlordA.contactName }, contract.id);
    const agreement = await db.rentalAgreement.findUniqueOrThrow({ where: { allocationId: allocation.id } });
    await db.deposit.updateMany({ where: { rentalAgreementId: agreement.id }, data: { amountPaid: 75000, status: "HELD" } });

    const checkIn = await createCheckIn(w.managerA, {
      allocationId: allocation.id,
      checkInDate: startDate,
      roomCondition: "Clean & inspected",
      inventory: [{ item: "Desk", condition: "New", quantity: 1 }],
      depositConfirmed: true,
      signedDocsVerified: true,
    });
    expect(checkIn.acknowledgedByStudent).toBe(false);
    expect((await db.room.findUniqueOrThrow({ where: { id: singleRoom.id } })).status).toBe("OCCUPIED");

    await acknowledgeCheckIn(w.studentA.id, checkIn.id, "Everything matches inventory.");
    expect((await db.checkIn.findUniqueOrThrow({ where: { id: checkIn.id } })).acknowledgedByStudent).toBe(true);

    const checkOut = await createCheckOut(w.managerA, {
      allocationId: allocation.id,
      checkOutDate: new Date(startDate.getTime() + 10 * 86_400_000),
      roomInspection: "Small scuff on wall",
      inventoryVerification: [{ item: "Desk", condition: "Good", quantity: 1 }],
      damages: "Paint touch-up",
      damageCost: 10000,
      cleaningVerified: true,
      depositDeductions: 10000,
      settlementNotes: "Refund remaining €650",
      roomStatusAfter: "AVAILABLE",
    });
    expect(checkOut.refundAmount).toBe(65000);
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("ENDED");
    expect((await db.deposit.findFirstOrThrow({ where: { studentId: w.studentA.id } })).status).toBe("PARTIALLY_REFUNDED");
    expect((await db.room.findUniqueOrThrow({ where: { id: singleRoom.id } })).status).toBe("AVAILABLE");
    expect(await db.document.count({ where: { studentId: w.studentA.id, category: "CHECK_IN_FORM" } })).toBe(1);
    expect(await db.document.count({ where: { studentId: w.studentA.id, category: "CHECK_OUT_FORM" } })).toBe(1);
  });

  it("prevents duplicate property records with the same name and postcode", async () => {
    const { ConflictError } = await import("@/lib/errors");
    const { createProperty } = await import("@/modules/properties/service");
    const payload = {
      landlordId: w.landlordA.id,
      name: "Unique House",
      type: "RESIDENCE_HALL" as const,
      addressLine1: "10 Main St",
      city: "Berlin",
      postcode: "10115",
      country: "Germany",
      amenities: [],
      isListed: true,
    };
    await createProperty(w.admin, payload);
    await expect(createProperty(w.admin, { ...payload, name: "unique house" })).rejects.toBeInstanceOf(ConflictError);
  });
});
