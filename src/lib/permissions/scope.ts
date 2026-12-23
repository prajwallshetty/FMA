import type { Prisma } from "@/generated/prisma/client";
import { RoleName } from "@/generated/prisma/enums";
import type { Actor } from "./actor";

// Record-level access for back-office users (ADMIN and MANAGER).
// Managers are scoped to their assigned properties unless they created/manage unlinked applicants.
export function propertyScope(actor: Actor): Prisma.PropertyWhereInput {
  if (actor.role === RoleName.ADMIN) return {};
  return { staff: { some: { userId: actor.userId } } };
}

export function studentScope(actor: Actor): Prisma.StudentWhereInput {
  if (actor.role === RoleName.ADMIN) return {};
  const property = propertyScope(actor);
  return {
    OR: [
      { applications: { some: { property } } },
      { allocations: { some: { bed: { room: { property } } } } },
      // Newly registered / public-applicant students without property assignment yet.
      { applications: { none: {} }, allocations: { none: {} } },
      { applications: { some: { propertyId: null } } },
    ],
  };
}

export function applicationScope(actor: Actor): Prisma.StudentApplicationWhereInput {
  if (actor.role === RoleName.ADMIN) return {};
  return {
    OR: [
      { property: propertyScope(actor) },
      { propertyId: null },
    ],
  };
}

export function allocationScope(actor: Actor): Prisma.RoomAllocationWhereInput {
  return { bed: { room: { property: propertyScope(actor) } } };
}

export function agreementScope(actor: Actor): Prisma.RentalAgreementWhereInput {
  return { property: propertyScope(actor) };
}

export function contractScope(actor: Actor): Prisma.ContractWhereInput {
  if (actor.role === RoleName.ADMIN) return {};
  return {
    OR: [
      { property: propertyScope(actor) },
      { agreement: { property: propertyScope(actor) } },
      { landlord: { properties: { some: propertyScope(actor) } } },
    ],
  };
}

export function invoiceScope(actor: Actor): Prisma.InvoiceWhereInput {
  return { property: propertyScope(actor) };
}

export function depositScope(actor: Actor): Prisma.DepositWhereInput {
  return { property: propertyScope(actor) };
}

export function cleaningScope(actor: Actor): Prisma.CleaningTaskWhereInput {
  return { property: propertyScope(actor) };
}

export function cleaningScheduleScope(actor: Actor): Prisma.CleaningScheduleWhereInput {
  return { property: propertyScope(actor) };
}

export function maintenanceScope(actor: Actor): Prisma.MaintenanceRequestWhereInput {
  return { property: propertyScope(actor) };
}

export function inspectionScope(actor: Actor): Prisma.RoomInspectionWhereInput {
  return { property: propertyScope(actor) };
}

export function checkInScope(actor: Actor): Prisma.CheckInWhereInput {
  return { property: propertyScope(actor) };
}

export function checkOutScope(actor: Actor): Prisma.CheckOutWhereInput {
  return { property: propertyScope(actor) };
}

export function landlordScope(actor: Actor): Prisma.LandlordWhereInput {
  if (actor.role === RoleName.ADMIN) return {};
  return {
    OR: [
      { properties: { some: propertyScope(actor) } },
      { properties: { none: {} } },
    ],
  };
}
