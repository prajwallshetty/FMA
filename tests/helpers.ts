import { randomUUID } from "node:crypto";
import { loadActor } from "@/lib/auth/actor";
import { db } from "@/lib/database/client";
import { dateOnly, startOfMonth, todayIn, addMonths, isoDate } from "@/lib/format";
import type { RoleName } from "@/generated/prisma/enums";

const TABLES = [
  "AuditLog", "Notification", "WebhookEvent", "JobRun", "RateLimitBucket", "SystemSetting", "IntegrationConfiguration",
  "DocumentVersion", "Document", "MaintenanceEvent", "MaintenancePhoto", "MaintenanceAssignment", "MaintenanceRequest",
  "CleaningPhoto", "CleaningChecklist", "CleaningTask", "Payment", "PaymentTransaction", "Invoice", "RentSchedule",
  "Contract", "RentalAgreement", "RoomAllocation", "StudentApplication", "Bed", "Room", "PropertyImage",
  "StaffPropertyAssignment", "Property", "Landlord", "Student", "MessageLog", "ReminderRule", "MessageTemplate", "CleaningDuty", "Invitation", "AuthToken", "Session", "UserRole", "User",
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
  if (role === "STUDENT") await db.student.create({ data: { userId: user.id } });
  if (role === "LANDLORD") await db.landlord.create({ data: { userId: user.id, contactName: user.name, email: user.email } });
  return (await loadActor(user.id))!;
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

// Two isolated portfolios with their own landlord, staff and property.
export async function makeWorld() {
  const admin = await makeActor("ADMIN");
  const staffA = await makeActor("STAFF", "staff-a");
  const staffB = await makeActor("STAFF", "staff-b");
  const landlordA = await makeActor("LANDLORD", "landlord-a");
  const landlordB = await makeActor("LANDLORD", "landlord-b");
  const propertyA = await makeProperty(landlordA.landlordId!, staffA.userId);
  const propertyB = await makeProperty(landlordB.landlordId!, staffB.userId);
  const studentA = await makeActor("STUDENT", "student-a");
  const studentB = await makeActor("STUDENT", "student-b");
  const cleaner = await makeActor("CLEANER");
  return { admin, staffA, staffB, landlordA, landlordB, propertyA, propertyB, studentA, studentB, cleaner };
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
