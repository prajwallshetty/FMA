import "server-only";
import { db } from "@/lib/database/client";
import { setDisplayTimeZone } from "@/lib/format";

export const SETTING_DEFAULTS = {
  organizationName: "Student Accommodation",
  currency: "EUR",
  timeZone: "Europe/Berlin",
  rentDueDay: 1,
  invoiceLeadDays: 7,
  contractExpiryDays: 14,
  invitationExpiryDays: 7,
  reminderDays: [1, 7, 14] as number[],
  // Students clean their own rooms. When enabled, a duty is created on this weekday
  // (0 = Sunday … 6 = Saturday), every N weeks, for everyone with an active stay.
  studentCleaning: { enabled: false, weekday: 6, everyWeeks: 1, missedAlertAfter: 2, propertyIds: [] as string[] },
  cleaningChecklist: ["Floor cleaned", "Bathroom cleaned", "Dust removed", "Windows cleaned", "Bins emptied", "Furniture checked"] as string[],
  agreementTerms:
    "PLACEHOLDER TERMS. This text must be replaced with reviewed legal terms before use.\n\n1. The Student rents the bed described above for the stated period.\n2. Rent is payable monthly in advance by the due date on each invoice.\n3. The Student shall keep the room in good condition and report defects promptly.",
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
