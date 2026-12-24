import type { ReminderKind } from "@/generated/prisma/enums";

// Placeholders a template may use. Anything else is rejected when saving, so a
// typo can never reach a student as literal "{nmae}".
export const TEMPLATE_VARIABLES = {
  name: "Student's first name",
  amount: "Amount still outstanding",
  due_date: "Payment due date",
  date: "Date of the event (cleaning, check-in, check-out, expiry)",
  property: "Property name",
  room: "Room number",
  outstanding: "Total outstanding rent",
  message: "The news itself (account updates only)",
  org: "Organization name",
} as const;
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type Vars = Partial<Record<TemplateVariable, string>>;

const VARIABLE = /\{(\w+)\}/g;

export function unknownVariables(body: string) {
  return [...new Set([...body.matchAll(VARIABLE)].map((m) => m[1]).filter((v) => !(v in TEMPLATE_VARIABLES)))];
}

export const renderTemplate = (body: string, vars: Vars) => body.replace(VARIABLE, (_, key: string) => vars[key as TemplateVariable] ?? "");

type DefaultTemplate = { key: string; name: string; kind: ReminderKind | null; body: string };

/** Wraps one-off news (a room was allocated, a repair is finished) so it too can use one approved template. */
export const UPDATE_TEMPLATE = "account_update";

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [
  { key: UPDATE_TEMPLATE, name: "Account update", kind: null, body: "Hello {name}, there is news about your accommodation: {message} You will find the details in your personal portal. – {org}" },
  { key: "rent_before", name: "Rent due soon", kind: "RENT_BEFORE", body: "Hello {name}, this is a friendly reminder that your accommodation rent of {amount} is due on {due_date}. Please ensure your payment is completed on time. Thank you – {org}." },
  { key: "rent_due", name: "Rent due today", kind: "RENT_DUE", body: "Hello {name}, your accommodation rent of {amount} is due today ({due_date}). Please complete your payment to keep your account up to date. Thank you – {org}." },
  { key: "rent_overdue", name: "Rent overdue", kind: "RENT_OVERDUE", body: "Hello {name}, our records show that your accommodation rent of {amount}, due on {due_date}, is still outstanding. Please arrange payment as soon as possible, or contact us if you need help. Thank you – {org}." },
  { key: "cleaning_before", name: "Cleaning tomorrow", kind: "CLEANING_BEFORE", body: "Hello {name}, a reminder that your accommodation cleaning is scheduled for tomorrow ({date}). Please complete your assigned cleaning checklist. Thank you!" },
  { key: "cleaning_due", name: "Cleaning today", kind: "CLEANING_DUE", body: "Hello {name}, your scheduled accommodation cleaning is due today. Please complete your assigned cleaning checklist and update its status. Thank you!" },
  { key: "cleaning_missed", name: "Cleaning not completed", kind: "CLEANING_MISSED", body: "Hello {name}, your accommodation cleaning due on {date} has not been marked as complete. Please finish it and update its status. Thank you." },
  { key: "heater", name: "Heater and electricity", kind: "HEATER", body: "Hi {name}, please remember to switch off the heater, lights and unnecessary electrical appliances when leaving your accommodation or before going to sleep. Help us save energy and keep the property safe." },
  { key: "checkin", name: "Check-in coming up", kind: "CHECKIN", body: "Hello {name}, your move-in to {property} is on {date}. Before you arrive please make sure your documents are uploaded, your agreement is signed and your deposit and first payment are complete. You can do all of this in your personal portal link. – {org}" },
  { key: "checkout", name: "Check-out coming up", kind: "CHECKOUT", body: "Hello {name}, your check-out from {property} is on {date}. Before you leave please clean your room, remove all personal belongings, return your keys and be available for the final inspection. Outstanding rent: {outstanding}. Your deposit is settled after the inspection. – {org}" },
  { key: "agreement_signing", name: "Agreement awaiting signature", kind: "AGREEMENT_SIGNING", body: "Hello {name}, your accommodation agreement is waiting for your signature. Please open your personal portal link to read and sign it. – {org}" },
  { key: "agreement_expiring", name: "Agreement offer expiring", kind: "AGREEMENT_EXPIRING", body: "Hello {name}, your accommodation agreement offer expires on {date}. Please sign it before then in your personal portal link. – {org}" },
  { key: "document_missing", name: "Document missing", kind: "DOCUMENT_MISSING", body: "Hello {name}, we are still missing a document for your accommodation (such as your student ID or passport). Please upload it in your personal portal link. – {org}" },
];

type DefaultRule = { name: string; kind: ReminderKind; templateKey: string; offsetDays: number; sendTime: string; repeatEveryDays?: number; enabled?: boolean };

export const DEFAULT_RULES: DefaultRule[] = [
  { name: "Rent reminder – 7 days before", kind: "RENT_BEFORE", templateKey: "rent_before", offsetDays: -7, sendTime: "09:00" },
  { name: "Rent reminder – 3 days before", kind: "RENT_BEFORE", templateKey: "rent_before", offsetDays: -3, sendTime: "09:00" },
  { name: "Rent due today", kind: "RENT_DUE", templateKey: "rent_due", offsetDays: 0, sendTime: "09:00" },
  { name: "Overdue rent – 3 days after", kind: "RENT_OVERDUE", templateKey: "rent_overdue", offsetDays: 3, sendTime: "10:00" },
  { name: "Overdue rent – 7 days after", kind: "RENT_OVERDUE", templateKey: "rent_overdue", offsetDays: 7, sendTime: "10:00" },
  { name: "Cleaning – 1 day before", kind: "CLEANING_BEFORE", templateKey: "cleaning_before", offsetDays: -1, sendTime: "18:00" },
  { name: "Cleaning – on the day", kind: "CLEANING_DUE", templateKey: "cleaning_due", offsetDays: 0, sendTime: "08:00" },
  { name: "Cleaning – not completed", kind: "CLEANING_MISSED", templateKey: "cleaning_missed", offsetDays: 1, sendTime: "10:00" },
  { name: "Heater and electricity (weekly, evening)", kind: "HEATER", templateKey: "heater", offsetDays: 0, sendTime: "20:00", repeatEveryDays: 7, enabled: false },
  { name: "Check-in – 3 days before", kind: "CHECKIN", templateKey: "checkin", offsetDays: -3, sendTime: "10:00" },
  { name: "Check-out – 7 days before", kind: "CHECKOUT", templateKey: "checkout", offsetDays: -7, sendTime: "10:00" },
  { name: "Agreement awaiting signature", kind: "AGREEMENT_SIGNING", templateKey: "agreement_signing", offsetDays: 1, sendTime: "10:00", repeatEveryDays: 3 },
  { name: "Agreement offer expiring – 3 days before", kind: "AGREEMENT_EXPIRING", templateKey: "agreement_expiring", offsetDays: -3, sendTime: "10:00" },
  { name: "Missing document", kind: "DOCUMENT_MISSING", templateKey: "document_missing", offsetDays: 3, sendTime: "10:00", repeatEveryDays: 7 },
];

export const KIND_LABEL: Record<ReminderKind, string> = {
  RENT_BEFORE: "Rent reminder",
  RENT_DUE: "Rent due",
  RENT_OVERDUE: "Overdue rent",
  CLEANING_BEFORE: "Cleaning (before)",
  CLEANING_DUE: "Cleaning (day of)",
  CLEANING_MISSED: "Cleaning (missed)",
  HEATER: "Heater / electricity",
  CHECKIN: "Check-in",
  CHECKOUT: "Check-out",
  AGREEMENT_SIGNING: "Agreement signing",
  AGREEMENT_EXPIRING: "Agreement expiring",
  DOCUMENT_MISSING: "Missing document",
  CUSTOM: "Custom reminder",
};

/** What the offset is measured from, for the settings screen. */
export const KIND_ANCHOR: Record<ReminderKind, string> = {
  RENT_BEFORE: "the invoice due date",
  RENT_DUE: "the invoice due date",
  RENT_OVERDUE: "the invoice due date",
  CLEANING_BEFORE: "the cleaning date",
  CLEANING_DUE: "the cleaning date",
  CLEANING_MISSED: "the cleaning date",
  HEATER: "the student's check-in date",
  CHECKIN: "the move-in date",
  CHECKOUT: "the move-out date",
  AGREEMENT_SIGNING: "the day the agreement was sent",
  AGREEMENT_EXPIRING: "the agreement offer's expiry date",
  DOCUMENT_MISSING: "the day the room was allocated",
  CUSTOM: "the day the reminder was created",
};
