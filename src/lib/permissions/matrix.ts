import type { RoleName } from "@/generated/prisma/enums";

// Seed values for the Permission and RolePermission tables. Admin can edit the
// grants at runtime. Record-level scoping lives in scope.ts and is not editable.
export const PERMISSIONS = {
  "users.manage": "Create, update and deactivate users",
  "roles.manage": "Change role permissions",
  "settings.manage": "Change system settings and integrations",
  "audit.read": "View audit logs",
  "students.read": "View student records",
  "students.write": "Create and update student records",
  "applications.read": "View applications",
  "applications.review": "Approve, reject and request information",
  "applications.apply": "Submit own applications",
  "accommodation.browse": "Browse listed accommodation",
  "properties.read": "View properties and rooms",
  "properties.write": "Create and update properties, rooms and beds",
  "landlords.read": "View landlords",
  "landlords.write": "Create and update landlords",
  "allocations.read": "View allocations",
  "allocations.write": "Allocate and end allocations",
  "agreements.read": "View rental agreements",
  "contracts.write": "Generate and send contracts",
  "contracts.sign": "Sign own contracts",
  "rent.read": "View invoices and payments",
  "rent.write": "Generate invoices and record payments",
  "payments.pay": "Pay own invoices online",
  "payments.refund": "Refund payments",
  "reports.read": "View operational reports",
  "reports.financial": "View financial reports",
  "cleaning.read": "View cleaning tasks",
  "cleaning.manage": "Create and assign cleaning tasks",
  "cleaning.work": "Work on assigned cleaning tasks",
  "maintenance.read": "View maintenance requests",
  "maintenance.create": "Submit maintenance requests",
  "maintenance.manage": "Triage and resolve maintenance requests",
  "documents.read": "View documents",
  "documents.write": "Upload and remove documents",
  "notifications.read": "View the notification centre and message history",
  "notifications.send": "Send and schedule WhatsApp messages to students",
} as const;

export type Permission = keyof typeof PERMISSIONS;

const all = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  ADMIN: all.filter((p) => !["applications.apply", "contracts.sign", "payments.pay", "cleaning.work"].includes(p)),
  STAFF: [
    "students.read", "students.write", "applications.read", "applications.review",
    "properties.read", "properties.write", "landlords.read", "allocations.read", "allocations.write",
    "agreements.read", "contracts.write", "rent.read", "rent.write", "reports.read",
    "cleaning.read", "cleaning.manage", "maintenance.read", "maintenance.create", "maintenance.manage",
    "documents.read", "documents.write", "notifications.read", "notifications.send",
  ],
  LANDLORD: [
    "properties.read", "agreements.read", "reports.financial", "reports.read",
    "maintenance.read", "documents.read",
  ],
  STUDENT: [
    "applications.read", "applications.apply", "accommodation.browse", "agreements.read", "contracts.sign",
    "rent.read", "payments.pay", "maintenance.read", "maintenance.create", "documents.read", "documents.write",
  ],
  CLEANER: ["cleaning.read", "cleaning.work"],
};
