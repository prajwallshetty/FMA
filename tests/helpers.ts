import { randomUUID } from "node:crypto";
import { loadActor } from "@/lib/auth/actor";
import { db } from "@/lib/database/client";
import { dateOnly, startOfMonth, todayIn, addMonths, isoDate } from "@/lib/format";
import { generateAccessLink, sendPortalVerificationCode } from "@/modules/access/service";
import { portalSignContract } from "@/modules/contracts/service";
import type { Actor } from "@/lib/permissions/actor";
import type { AccessSubjectType, RoleName } from "@/generated/prisma/enums";

const TABLES = [
  "VerificationResult",
  "VerificationRun",
  "ErrorEvent",
  "AutomationRun",
  "AutomationEvent",
  "AutomationRule",
  "RoomInspection",
  "AuditLog",
  "Notification",
  "MessageLog",
  "ReminderRule",
  "MessageTemplate",
  "WebhookEvent",
  "JobRun",
  "RateLimitBucket",
  "SystemSetting",
  "IntegrationConfiguration",
  "DocumentVersion",
  "Document",
  "InspectionPhoto",
  "CheckOut",
  "CheckIn",
  "MaintenanceEvent",
  "MaintenancePhoto",
  "MaintenanceAssignment",
  "MaintenanceRequest",
  "CleaningPhoto",
  "CleaningChecklist",
  "CleaningTask",
  "CleaningSchedule",
  "Payment",
  "PaymentTransaction",
  "Invoice",
  "RentSchedule",
  "Deposit",
  "Signature",
  "Contract",
  "DocumentTemplate",
  "RentalAgreement",
  "RoomAllocation",
  "StudentApplication",
  "Bed",
  "Room",
  "PropertyImage",
  "StaffPropertyAssignment",
  "Property",
  "PortalVerification",
  "AccessToken",
  "StudentNote",
  "Landlord",
  "Student",
  "Invitation",
  "AuthToken",
  "Session",
  "ManagerPermissions",
  "UserRole",
  "User",
];

// The suite empties tables between tests. Refuse anything but a local server,
// so a Neon or production URL in the environment can never be wiped.
export function assertLocalDatabase(url = process.env.DATABASE_URL ?? "") {
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) throw new Error(`Refusing to run tests against non-local database host ${host}`);
}

export async function resetDatabase() {
  assertLocalDatabase();
  await db.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
}

export async function makeUser(role: RoleName, name = role.toLowerCase()) {
  const roleRow = await db.role.findUniqueOrThrow({ where: { name: role } });
  return db.user.create({
    data: { email: `${name}-${randomUUID()}@test.local`, name, emailVerifiedAt: new Date(), roles: { create: { roleId: roleRow.id } } },
  });
}

export async function makeActor(role: RoleName, name?: string) {
  const user = await makeUser(role, name);
  return (await loadActor(user.id))!;
}

export async function makeStudent(name = `student-${randomUUID().slice(0, 6)}`, email = `${name}@test.local`) {
  return db.student.create({
    data: { name, email, phone: "+49 151 5550000" },
  });
}

export async function makeLandlord(contactName = `landlord-${randomUUID().slice(0, 6)}`, email = `${contactName}@test.local`) {
  return db.landlord.create({
    data: { contactName, email, phone: "+49 30 5550100" },
  });
}

export async function issuePortalToken(actor: Actor, subjectType: AccessSubjectType, subjectId: string) {
  const link = await generateAccessLink(actor, { subjectType, subjectId, sendEmail: false });
  return link.path.split("/").pop()!;
}

export async function makeProperty(landlordId: string, staffUserId?: string, beds = 2, rent = 60000) {
  return db.property.create({
    data: {
      landlordId,
      name: `Property ${randomUUID().slice(0, 6)}`,
      type: "RESIDENCE_HALL",
      addressLine1: "1 Test Street",
      city: "Berlin",
      postcode: "10115",
      country: "Germany",
      amenities: [],
      staff: staffUserId ? { create: { userId: staffUserId } } : undefined,
      rooms: {
        create: {
          roomNumber: "101",
          type: "TWIN",
          capacity: beds,
          monthlyRent: rent,
          amenities: [],
          beds: { create: Array.from({ length: beds }, (_, i) => ({ label: `Bed ${i + 1}` })) },
        },
      },
    },
    include: { rooms: { include: { beds: { orderBy: { label: "asc" } } } } },
  });
}

// Two isolated portfolios with their own landlord, manager and property.
export async function makeWorld() {
  const admin = await makeActor("ADMIN");
  const managerA = await makeActor("MANAGER", "manager-a");
  const managerB = await makeActor("MANAGER", "manager-b");
  const landlordA = await makeLandlord("landlord-a", "landlord-a@test.local");
  const landlordB = await makeLandlord("landlord-b", "landlord-b@test.local");
  const propertyA = await makeProperty(landlordA.id, managerA.userId);
  const propertyB = await makeProperty(landlordB.id, managerB.userId);
  const studentA = await makeStudent("student-a", "student-a@test.local");
  const studentB = await makeStudent("student-b", "student-b@test.local");
  return { admin, managerA, managerB, landlordA, landlordB, propertyA, propertyB, studentA, studentB };
}

export const term = () => {
  const today = todayIn("Europe/Berlin");
  return { startDate: startOfMonth(today), endDate: addMonths(startOfMonth(today), 6) };
};

export const asDate = (d: Date) => dateOnly(isoDate(d));

export async function approvedApplication(studentId: string, propertyId: string) {
  const { startDate, endDate } = term();
  return db.studentApplication.create({
    data: { studentId, propertyId, status: "APPROVED", moveInDate: startDate, moveOutDate: endDate, submittedAt: new Date(), decidedAt: new Date() },
  });
}

/** Signs a sent agreement as one party through the real portal steps: link, emailed code, signature. */
export async function signAs(actor: Actor, party: "STUDENT" | "LANDLORD", person: { id: string; name: string; email: string }, contractId: string) {
  const link = await generateAccessLink(actor, { subjectType: party, subjectId: person.id, sendEmail: false });
  const { previewCode } = await sendPortalVerificationCode(link.path.split("/").pop()!, party, `SIGN_${contractId}`, "1.1.1.1");
  return portalSignContract({
    contractId, accessTokenId: link.id, signerType: party, subjectId: person.id, signerName: person.name, signerEmail: person.email,
    signatureText: person.name, verificationCode: previewCode!, ipAddress: "1.1.1.1", userAgent: "vitest",
  });
}
