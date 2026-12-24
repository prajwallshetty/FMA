import "server-only";
import { db } from "@/lib/database/client";
import { setDisplayTimeZone } from "@/lib/format";

export type ApplicationFieldConfig = {
  key: string;
  label: string;
  enabled: boolean;
  required: boolean;
  type: "text" | "email" | "tel" | "date" | "number" | "textarea" | "select" | "file";
};

export const DEFAULT_APPLICATION_FIELDS: ApplicationFieldConfig[] = [
  { key: "name", label: "Full name", enabled: true, required: true, type: "text" },
  { key: "dateOfBirth", label: "Date of birth", enabled: true, required: true, type: "date" },
  { key: "email", label: "Email", enabled: true, required: true, type: "email" },
  { key: "phone", label: "Phone number", enabled: true, required: true, type: "tel" },
  { key: "nationality", label: "Nationality", enabled: true, required: true, type: "text" },
  { key: "institution", label: "University / college", enabled: true, required: true, type: "text" },
  { key: "courseOfStudy", label: "Course", enabled: true, required: true, type: "text" },
  { key: "studentNumber", label: "Student ID", enabled: true, required: false, type: "text" },
  { key: "addressLine", label: "Current address", enabled: true, required: true, type: "text" },
  { key: "emergencyName", label: "Emergency contact name", enabled: true, required: true, type: "text" },
  { key: "emergencyPhone", label: "Emergency contact phone", enabled: true, required: true, type: "tel" },
  { key: "propertyId", label: "Preferred accommodation", enabled: true, required: false, type: "select" },
  { key: "preferredLocation", label: "Preferred location", enabled: true, required: false, type: "text" },
  { key: "budget", label: "Monthly budget", enabled: true, required: false, type: "number" },
  { key: "moveInDate", label: "Move-in date", enabled: true, required: true, type: "date" },
  { key: "expectedDuration", label: "Expected duration", enabled: true, required: true, type: "text" },
  { key: "preferredRoom", label: "Room preference", enabled: true, required: false, type: "select" },
  { key: "documents", label: "Required document upload (ID / Enrolment)", enabled: true, required: false, type: "file" },
  { key: "message", label: "Additional notes", enabled: true, required: false, type: "textarea" },
];

export const SETTING_DEFAULTS = {
  organizationName: "Find Me Accommodation",
  companyAddress: "Find Me Accommodation HQ",
  companyEmail: "hello@findmeaccommodation.com",
  currency: "EUR",
  timeZone: "Europe/Berlin",
  rentDueDay: 1,
  invoiceLeadDays: 7,
  contractExpiryDays: 14,
  // Tenancy agreements start only once the property's landlord has signed too.
  landlordCountersigns: true as boolean,
  invitationExpiryDays: 7,
  accessLinkExpiryDays: 90,
  reminderDays: [1, 7, 14] as number[],
  cleaningChecklist: ["Floor cleaned", "Bathroom cleaned", "Dust removed", "Windows cleaned", "Bins emptied", "Furniture checked"] as string[],
  agreementTerms:
    "FIND ME ACCOMMODATION – STANDARD STUDENT ACCOMMODATION AGREEMENT\n\n1. The Student rents the allocated room/bed at the stated property for the agreed term.\n2. Rent is payable monthly in advance by the due date shown on the schedule.\n3. The Student is responsible for keeping their accommodation clean according to assigned cleaning schedules and reporting maintenance issues promptly.\n4. Security deposit is held against damages, unpaid rent, or unverified checkout cleaning.",
  landlordAgreementTerms:
    "FIND ME ACCOMMODATION – LANDLORD MANAGEMENT AGREEMENT\n\n1. Find Me Accommodation acts as the appointed accommodation management agency for the listed properties.\n2. Agency collects student rent, manages room allocation, maintenance, and cleaning oversight.\n3. Landlord receives transparent occupancy, maintenance, and financial summaries via their secure portal link.",
  applicationFields: DEFAULT_APPLICATION_FIELDS,
  // Students may pay by card in their portal. Off until an admin decides to offer it.
  onlinePayments: false as boolean,
  // Months. 0 keeps the data. See modules/privacy/retention.ts.
  retentionApplicantMonths: 0,
  retentionFormerMonths: 0,
  retentionMessageMonths: 0,
  retentionIpMonths: 0,
  // Shown to the public at /privacy and /imprint once they are filled in.
  privacyNotice: "",
  imprint: "",
};

export type Settings = typeof SETTING_DEFAULTS;

export async function getSettings(): Promise<Settings> {
  const rows = await db.systemSetting.findMany();
  const settings = { ...SETTING_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) } as Settings;
  setDisplayTimeZone(settings.timeZone);
  return settings;
}

export async function saveSettings(values: Partial<Settings>) {
  await db.$transaction(
    Object.entries(values).map(([key, value]) =>
      db.systemSetting.upsert({ where: { key }, create: { key, value: value as never }, update: { value: value as never } }),
    ),
  );
}
