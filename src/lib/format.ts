// Pure formatting and date helpers, safe for server and client.
// Date-only columns are stored as UTC midnight, so they are always formatted in UTC.

// Building an Intl formatter is slow and takes memory. Lists format thousands
// of values, so each kind is built once.
const formatters = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>();
function cached<T extends Intl.DateTimeFormat | Intl.NumberFormat>(key: string, make: () => T): T {
  let found = formatters.get(key);
  if (!found) formatters.set(key, (found = make()));
  return found as T;
}

export function formatMoney(minor: number, currency = "EUR"): string {
  return cached(`money:${currency}`, () => new Intl.NumberFormat("en-GB", { style: "currency", currency })).format(minor / 100);
}

export function parseMoney(input: string): number | null {
  const match = input.trim().replace(/,/g, "").match(/^(\d{1,9})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export const moneyInput = (minor: number) => (minor / 100).toFixed(2);

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return cached("date", () => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" })).format(new Date(date));
}

// Set from system settings. There is one business time zone per deployment.
let displayTimeZone = "Europe/Berlin";
export const setDisplayTimeZone = (timeZone: string) => {
  displayTimeZone = timeZone;
};

export function formatDateTime(date: Date | string | null | undefined, timeZone = displayTimeZone): string {
  if (!date) return "—";
  return cached(`datetime:${timeZone}`, () => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone })).format(new Date(date));
}

export const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export const dateOnly = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);

// Today's calendar date in a business time zone, as a UTC-midnight Date.
export function todayIn(timeZone: string, now = new Date()): Date {
  const parts = cached(`day:${timeZone}`, () => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })).format(now);
  return dateOnly(parts);
}

// Reads a datetime-local value as wall-clock time in the business time zone,
// whatever zone the server runs in.
export function zonedDateTime(local: string, timeZone: string): Date {
  const guess = new Date(`${local}Z`);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(guess)
      .map((p) => [p.type, Number(p.value)]),
  );
  const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);

export const startOfMonth = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));

export const addMonths = (date: Date, months: number) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));

export const endOfMonth = (date: Date) => addDays(addMonths(date, 1), -1);

export const monthLabel = (date: Date) =>
  cached("month", () => new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })).format(date);

export const titleCase = (value: string) =>
  value.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
