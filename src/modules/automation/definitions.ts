import { z } from "zod";
import { MaintenanceCategory, MaintenancePriority, MaintenanceStatus, RoomInspectionType } from "@/generated/prisma/enums";
import { formatMoney, parseMoney, titleCase } from "@/lib/format";

// What can start an automation, what can be checked and what can be done.
// Pure data: the settings form, the validation and the engine all read it.

export type FieldDef = { label: string; kind: "number" | "money" | "choice"; options?: Record<string, string> };
export type Audience = "student" | "managers" | "landlord";
export type TriggerDef = {
  label: string;
  /** Reads as "Starts when …". */
  when: string;
  fields: Record<string, FieldDef>;
  /** Placeholders for the message, next to the fields' own names. */
  vars: string[];
  audiences: Audience[];
};

const choices = (values: Record<string, string>) => Object.fromEntries(Object.keys(values).map((v) => [v, titleCase(v)]));
const PLACE = ["student", "property", "room", "landlord"];
const REPAIR: Record<string, FieldDef> = {
  priority: { label: "Priority", kind: "choice", options: choices(MaintenancePriority) },
  category: { label: "Category", kind: "choice", options: choices(MaintenanceCategory) },
  status: { label: "Status at that time", kind: "choice", options: choices(MaintenanceStatus) },
};
const STAY: Record<string, FieldDef> = {
  days_left: { label: "Days until the stay ends", kind: "number" },
  outstanding: { label: "Unpaid rent", kind: "money" },
};

export const TRIGGERS = {
  "rent.overdue": {
    label: "Rent becomes overdue",
    when: "an invoice passes its due date unpaid",
    fields: { outstanding: { label: "Still unpaid", kind: "money" }, days_overdue: { label: "Days overdue", kind: "number" } },
    vars: [...PLACE, "invoice", "due_date"],
    audiences: ["student", "managers", "landlord"],
  },
  "payment.received": {
    label: "Payment received",
    when: "a payment is recorded or arrives online",
    fields: { amount: { label: "Amount paid", kind: "money" }, outstanding: { label: "Still unpaid on the invoice", kind: "money" } },
    vars: [...PLACE, "invoice"],
    audiences: ["student", "managers", "landlord"],
  },
  "application.submitted": { label: "Application submitted", when: "a student applies", fields: {}, vars: ["student", "property"], audiences: ["student", "managers"] },
  "application.approved": { label: "Application approved", when: "an application is approved", fields: {}, vars: ["student", "property"], audiences: ["student", "managers"] },
  "allocation.created": { label: "Room allocated", when: "a student is given a room", fields: STAY, vars: [...PLACE, "start_date", "end_date"], audiences: ["student", "managers", "landlord"] },
  "contract.signed": { label: "Agreement fully signed", when: "the last signature is made", fields: {}, vars: [...PLACE, "agreement"], audiences: ["student", "managers", "landlord"] },
  "checkin.completed": { label: "Check-in completed", when: "a check-in is recorded", fields: STAY, vars: [...PLACE, "start_date", "end_date"], audiences: ["student", "managers", "landlord"] },
  "checkout.completed": { label: "Check-out completed", when: "a check-out is recorded", fields: STAY, vars: [...PLACE, "start_date", "end_date"], audiences: ["student", "managers", "landlord"] },
  "stay.ending": { label: "Stay is ending", when: "a stay has 60 days left", fields: STAY, vars: [...PLACE, "start_date", "end_date"], audiences: ["student", "managers", "landlord"] },
  "cleaning.missed": {
    label: "Cleaning missed",
    when: "a cleaning turn is missed",
    fields: { missed: { label: "Missed turns in 60 days", kind: "number" } },
    vars: [...PLACE, "task", "date"],
    audiences: ["student", "managers"],
  },
  "maintenance.created": { label: "Problem reported", when: "a maintenance request is opened", fields: REPAIR, vars: [...PLACE, "problem"], audiences: ["student", "managers", "landlord"] },
  "maintenance.resolved": { label: "Problem resolved", when: "a maintenance request is resolved", fields: REPAIR, vars: [...PLACE, "problem"], audiences: ["student", "managers", "landlord"] },
  "inspection.action_needed": {
    label: "Inspection found a problem",
    when: "a room inspection ends with action needed",
    fields: { type: { label: "Kind of inspection", kind: "choice", options: choices(RoomInspectionType) } },
    vars: ["property", "room", "landlord", "findings"],
    audiences: ["managers", "landlord"],
  },
  // Never to the student: a message about a failed message could fail for ever.
  "message.failed": { label: "Message could not be delivered", when: "a WhatsApp message to a student finally fails", fields: {}, vars: ["student", "reason"], audiences: ["managers"] },
} satisfies Record<string, TriggerDef>;

export type TriggerKey = keyof typeof TRIGGERS;
export const triggerDef = (key: string): TriggerDef | undefined => (Object.hasOwn(TRIGGERS, key) ? (TRIGGERS as Record<string, TriggerDef>)[key] : undefined);

export const OPERATORS = { gte: "is at least", lte: "is at most", eq: "is", neq: "is not" } as const;
export type Operator = keyof typeof OPERATORS;
export const operatorsFor = (kind: FieldDef["kind"]): Operator[] => (kind === "choice" ? ["eq", "neq"] : ["gte", "lte", "eq"]);

export const AUDIENCES: Record<Audience, string> = { student: "The student", managers: "The property's managers", landlord: "The landlord" };

export const conditionSchema = z.object({ field: z.string(), op: z.enum(["gte", "lte", "eq", "neq"]), value: z.union([z.string(), z.number()]) });
export const actionSchema = z.object({ to: z.enum(["student", "managers", "landlord"]), title: z.string(), body: z.string(), email: z.boolean(), whatsapp: z.boolean() });
export type Condition = z.output<typeof conditionSchema>;
export type AutomationAction = z.output<typeof actionSchema>;
export type Step = { kind: "condition" | "action" | "note"; text: string; ok: boolean; key?: string };

export const DELAY_UNITS = { minutes: 1, hours: 60, days: 1440 } as const;
export const MAX_DELAY_MINUTES = 180 * 1440;

export function delayParts(minutes: number): { amount: number; unit: keyof typeof DELAY_UNITS } {
  if (minutes > 0 && minutes % 1440 === 0) return { amount: minutes / 1440, unit: "days" };
  if (minutes > 0 && minutes % 60 === 0) return { amount: minutes / 60, unit: "hours" };
  return { amount: minutes, unit: "minutes" };
}

export function delayLabel(minutes: number) {
  if (minutes === 0) return "straight away";
  const { amount, unit } = delayParts(minutes);
  return `${amount} ${amount === 1 ? unit.slice(0, -1) : unit} later`;
}

const display = (def: FieldDef, value: string | number, currency?: string) => (def.kind === "money" ? formatMoney(Number(value), currency) : def.kind === "choice" ? (def.options?.[value] ?? String(value)) : String(value));

export function conditionText(trigger: string, c: Condition, currency?: string) {
  const def = triggerDef(trigger)?.fields[c.field];
  return def ? `${def.label} ${OPERATORS[c.op]} ${display(def, c.value, currency)}` : c.field;
}

export function holds(c: Condition, actual: string | number | undefined) {
  if (actual === undefined) return false;
  if (c.op === "gte") return Number(actual) >= Number(c.value);
  if (c.op === "lte") return Number(actual) <= Number(c.value);
  return c.op === "eq" ? String(actual) === String(c.value) : String(actual) !== String(c.value);
}

/** Reads a typed value the way its field means it. Returns null when it makes no sense. */
export function parseValue(def: FieldDef, raw: string): string | number | null {
  if (def.kind === "choice") return def.options && Object.hasOwn(def.options, raw) ? raw : null;
  if (def.kind === "money") return parseMoney(raw);
  return /^\d{1,4}$/.test(raw.trim()) ? Number(raw) : null;
}

const PLACEHOLDER = /\{(\w+)\}/g;
export const placeholders = (def: TriggerDef) => [...def.vars, ...Object.entries(def.fields).filter(([, f]) => f.kind !== "choice").map(([k]) => k), "org"];
export const unknownPlaceholders = (def: TriggerDef, text: string) => [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]).filter((v) => !placeholders(def).includes(v)))];
export const fill = (text: string, vars: Record<string, string>) => text.replace(PLACEHOLDER, (_, key: string) => vars[key] ?? "");

type DefaultRule = { key: string; name: string; trigger: TriggerKey; enabled: boolean; delayMinutes: number; conditions: Condition[]; actions: AutomationAction[] };

/** The rules the app starts with. Those that write to students beyond what they already receive are off. */
export const DEFAULT_AUTOMATIONS: DefaultRule[] = [
  {
    key: "rent-escalation", name: "Rent still unpaid after two weeks", trigger: "rent.overdue", enabled: true, delayMinutes: 14 * 1440,
    conditions: [{ field: "outstanding", op: "gte", value: 100 }],
    actions: [
      { to: "student", title: "Your rent is still unpaid", body: "{outstanding} from invoice {invoice} has been unpaid since {due_date}. Please pay it now, or contact us so we can find a solution together.", email: true, whatsapp: true },
      { to: "managers", title: "Rent unpaid for two weeks: {student}", body: "{student} ({property}, room {room}) still owes {outstanding} on invoice {invoice}, due {due_date}. Please get in touch personally.", email: true, whatsapp: false },
    ],
  },
  {
    key: "urgent-repair", name: "Urgent problem not looked at for a day", trigger: "maintenance.created", enabled: true, delayMinutes: 1440,
    conditions: [{ field: "priority", op: "eq", value: "URGENT" }, { field: "status", op: "eq", value: "REPORTED" }],
    actions: [{ to: "managers", title: "Urgent problem still waiting", body: "\"{problem}\" at {property} was reported as urgent a day ago and nobody has reviewed it yet.", email: true, whatsapp: false }],
  },
  {
    key: "message-failed", name: "Tell managers when a message cannot be delivered", trigger: "message.failed", enabled: true, delayMinutes: 0, conditions: [],
    actions: [{ to: "managers", title: "Message to {student} was not delivered", body: "WhatsApp could not deliver a message to {student}: {reason} Check the phone number or contact them another way.", email: false, whatsapp: false }],
  },
  {
    key: "cleaning-repeat", name: "Cleaning missed three times", trigger: "cleaning.missed", enabled: false, delayMinutes: 0,
    conditions: [{ field: "missed", op: "gte", value: 3 }],
    actions: [{ to: "student", title: "Please keep up with your cleaning turns", body: "You have missed {missed} cleaning turns in the last 60 days, most recently \"{task}\" on {date}. Please talk to us if something is stopping you.", email: true, whatsapp: true }],
  },
  {
    key: "stay-extension", name: "Ask whether the student wants to stay longer", trigger: "stay.ending", enabled: false, delayMinutes: 0, conditions: [],
    actions: [{ to: "student", title: "Would you like to stay longer?", body: "Your stay at {property} ends on {end_date}. If you would like to extend it, please tell us soon so we can keep your room for you.", email: true, whatsapp: true }],
  },
  {
    key: "after-move-in", name: "Check in with new residents", trigger: "checkin.completed", enabled: false, delayMinutes: 3 * 1440, conditions: [],
    actions: [{ to: "student", title: "How is your new room?", body: "We hope you have settled in well at {property}. If something is not working, report it under Maintenance in your personal portal.", email: true, whatsapp: true }],
  },
];
