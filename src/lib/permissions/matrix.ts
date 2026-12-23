import type { RoleName } from "@/generated/prisma/enums";

// Seed values for the Permission, RolePermission and ManagerPermissions tables.
// Only two authenticated roles exist: ADMIN and MANAGER.
export const PERMISSIONS = {
  "users.manage": "Create, update and deactivate managers and admins",
  "roles.manage": "Change manager role and per-manager permissions",
  "settings.manage": "Change system settings, application form fields and integrations",
  "audit.read": "View audit logs",
  "students.read": "View student records",
  "students.write": "Create, update students and manage student access links",
  "applications.read": "View student applications",
  "applications.review": "Review, approve and reject student applications",
  "properties.read": "View properties, rooms and beds",
  "properties.write": "Create and update properties, rooms and beds",
  "landlords.read": "View landlords",
  "landlords.write": "Create, update landlords and manage landlord access links",
  "allocations.read": "View room allocations",
  "allocations.write": "Allocate rooms and end allocations",
  "agreements.read": "View agreements and e-signature contracts",
  "contracts.write": "Generate, send and manage agreements and document templates",
  "rent.read": "View invoices, deposits and payments",
  "rent.write": "Generate invoices, record payments and manage deposits",
  "payments.refund": "Refund payments",
  "checkin.read": "View check-in and check-out inspections",
  "checkin.write": "Conduct check-ins, check-outs and settle deposits",
  "reports.read": "View operational reports",
  "reports.financial": "View financial reports",
  "cleaning.read": "View cleaning schedules and tasks",
  "cleaning.manage": "Create cleaning schedules, assign to students and verify completion",
  "maintenance.read": "View maintenance requests",
  "maintenance.create": "Submit maintenance requests",
  "maintenance.manage": "Triage, assign and resolve maintenance requests",
  "documents.read": "View documents and templates",
  "documents.write": "Upload, populate and manage documents and templates",
  "notifications.read": "View the notification centre and message history",
  "notifications.send": "Send and schedule WhatsApp messages to students",
} as const;

export type Permission = keyof typeof PERMISSIONS;

const all = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  ADMIN: all,
  MANAGER: [
    "students.read",
    "students.write",
    "applications.read",
    "applications.review",
    "properties.read",
    "properties.write",
    "landlords.read",
    "landlords.write",
    "allocations.read",
    "allocations.write",
    "agreements.read",
    "contracts.write",
    "rent.read",
    "rent.write",
    "checkin.read",
    "checkin.write",
    "reports.read",
    "cleaning.read",
    "cleaning.manage",
    "maintenance.read",
    "maintenance.create",
    "maintenance.manage",
    "documents.read",
    "documents.write",
    "notifications.read",
    "notifications.send",
  ],
};
