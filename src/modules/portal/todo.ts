import "server-only";
import { db } from "@/lib/database/client";
import { addDays, addMonths, endOfMonth, formatDate, formatMoney, isoDate, startOfMonth, titleCase, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import type { portalStay } from "@/modules/allocations/service";
import type { studentCleaningTasks } from "@/modules/cleaning/service";
import type { studentContracts } from "@/modules/contracts/service";
import { studentInspections } from "@/modules/inspections/service";
import { renderTemplate } from "@/modules/messaging/templates";
import { billingPeriods, dueDateFor, outstanding } from "@/modules/rent/status";
import type { studentPortalFinancials } from "@/modules/rent/service";

// One list of what a student has to do and what is coming up. Nothing is stored:
// every entry is read from the record it is about, so it disappears when done.
export type Entry = {
  id: string;
  kind: "rent" | "cleaning" | "agreement" | "inspection" | "move" | "reminder";
  title: string;
  detail?: string;
  /** Calendar day in the property's time zone. Null when there is no date to keep. */
  day: Date | null;
  time?: string;
  /** The portal tab where it is dealt with. */
  tab: string;
  /** todo: needs the student. info: good to know. done: finished. */
  state: "todo" | "info" | "done";
};

type Sources = {
  studentId: string;
  name: string;
  stay: Awaited<ReturnType<typeof portalStay>>;
  financials: Awaited<ReturnType<typeof studentPortalFinancials>>;
  contracts: Awaited<ReturnType<typeof studentContracts>>;
  cleaning: Awaited<ReturnType<typeof studentCleaningTasks>>;
};

const HORIZON = 30;

export async function studentTodo(s: Sources, month: Date, now = new Date()) {
  const settings = await getSettings();
  const zone = s.stay?.bed.room.property.timeZone || settings.timeZone;
  const today = todayIn(zone, now);
  const time = (at: Date) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone }).format(at);
  const live = s.stay && ["RESERVED", "ACTIVE"].includes(s.stay.status) ? s.stay : null;
  const [inspections, rules] = await Promise.all([
    studentInspections(live),
    live?.status === "ACTIVE" ? db.reminderRule.findMany({ where: { enabled: true, kind: { in: ["HEATER", "CUSTOM"] } }, include: { template: { select: { body: true } } } }) : [],
  ]);
  const entries: Entry[] = [];
  const text = (body: string, stay: NonNullable<typeof live>) =>
    renderTemplate(body, { name: s.name.split(" ")[0], org: settings.organizationName, property: stay.bed.room.property.name, room: stay.bed.room.roomNumber, date: formatDate(stay.startDate) });

  for (const i of s.financials.invoices) {
    const open = !["PAID", "REFUNDED"].includes(i.status) && outstanding(i) > 0;
    entries.push({ id: i.id, kind: "rent", title: open ? `Pay ${formatMoney(outstanding(i), i.currency)}` : `Paid ${formatMoney(i.amount, i.currency)}`, detail: `${i.description} (${i.number})`, day: i.dueDate, tab: "rent", state: open ? "todo" : "done" });
  }
  // Rent that has not been invoiced yet, so the calendar also works for later months.
  const schedule = s.financials.schedule;
  if (schedule && live) {
    const invoiced = new Set(s.financials.invoices.filter((i) => i.rentScheduleId === schedule.id && i.periodStart).map((i) => isoDate(i.periodStart!)));
    for (const p of billingPeriods(schedule.startDate, schedule.endDate)) {
      const day = dueDateFor(p.periodStart, schedule.dueDay, schedule.startDate);
      if (day < today || invoiced.has(isoDate(p.periodStart))) continue;
      entries.push({ id: `rent-${isoDate(day)}`, kind: "rent", title: `Rent of ${formatMoney(schedule.monthlyAmount, schedule.currency)} due`, day, tab: "rent", state: "info" });
    }
  }

  for (const t of s.cleaning) {
    const open = t.status === "ASSIGNED" || (t.status === "MISSED" && !t.verifiedById);
    entries.push({ id: t.id, kind: "cleaning", title: t.title, detail: t.status === "MISSED" ? "Not done yet" : undefined, day: todayIn(zone, t.scheduledFor), time: time(t.scheduledFor), tab: "cleaning", state: open ? "todo" : t.status === "COMPLETED" || t.status === "VERIFIED" ? "done" : "info" });
  }

  for (const c of s.contracts) {
    if (!["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(c.status) || !c.signatures.some((x) => x.signerType === "STUDENT" && x.status === "PENDING")) continue;
    entries.push({ id: c.id, kind: "agreement", title: `Sign: ${c.title}`, detail: c.expiresAt ? "The link to sign ends on this day" : undefined, day: c.expiresAt ? todayIn(zone, c.expiresAt) : null, tab: "agreements", state: "todo" });
  }

  for (const i of inspections) {
    entries.push({ id: i.id, kind: "inspection", title: i.room ? "Inspection of your room" : "Inspection of the building", detail: [`${titleCase(i.type)}.`, i.message].filter(Boolean).join(" "), day: todayIn(zone, i.scheduledFor), time: time(i.scheduledFor), tab: "todo", state: "info" });
  }

  if (live) {
    const room = `${live.bed.room.property.name}, room ${live.bed.room.roomNumber}`;
    if (!live.checkIn) entries.push({ id: "check-in", kind: "move", title: "Check in", detail: room, day: live.startDate, tab: "overview", state: "todo" });
    else if (!live.checkIn.acknowledgedByStudent) entries.push({ id: "confirm", kind: "move", title: "Confirm your room and inventory", detail: "Check the list and photos taken at check-in", day: null, tab: "overview", state: "todo" });
    if (!live.checkOut) entries.push({ id: "check-out", kind: "move", title: "Check out", detail: `Clean the room and hand back the keys. ${room}`, day: live.endDate, tab: "overview", state: "todo" });

    // The same recurring reminders the student gets as messages, such as heating and electricity.
    const from = startOfMonth(month);
    const until = endOfMonth(month);
    for (const r of rules) {
      if (r.propertyIds.length > 0 && !r.propertyIds.includes(live.bed.room.propertyId)) continue;
      if (r.studentIds.length > 0 && !r.studentIds.includes(s.studentId)) continue;
      const created = r.createdAt.toISOString();
      const first = addDays(r.kind === "HEATER" ? live.startDate : new Date(`${created.slice(0, 10)}T00:00:00.000Z`), r.offsetDays);
      const step = r.repeatEveryDays ?? 0;
      const skip = step && first < from ? Math.ceil((from.getTime() - first.getTime()) / (step * 86_400_000)) : 0;
      for (let day = addDays(first, skip * step); day <= until; day = addDays(day, step)) {
        if (day >= from && day >= live.startDate && day <= live.endDate) entries.push({ id: `${r.id}-${isoDate(day)}`, kind: "reminder", title: r.kind === "HEATER" ? "Heating and electricity check" : "Reminder", detail: r.kind === "CUSTOM" ? text(r.template.body, live) : undefined, day, time: r.sendTime, tab: "todo", state: "info" });
        if (!step) break;
      }
    }
  }

  const byDay = (a: Entry, b: Entry) => (a.day?.getTime() ?? 0) - (b.day?.getTime() ?? 0) || (a.time ?? "").localeCompare(b.time ?? "");
  const limit = addDays(today, HORIZON);
  const todo = entries.filter((e) => e.state === "todo" && (!e.day || e.day <= limit)).sort(byDay);
  const heater = rules.find((r) => r.kind === "HEATER" && (r.propertyIds.length === 0 || r.propertyIds.includes(live!.bed.room.propertyId)) && (r.studentIds.length === 0 || r.studentIds.includes(s.studentId)));
  return {
    today,
    todo,
    coming: entries.filter((e) => e.state === "info" && e.kind !== "reminder" && e.day && e.day >= today && e.day <= limit).sort(byDay),
    calendar: entries.filter((e) => e.day && e.day >= startOfMonth(month) && e.day <= endOfMonth(month)).sort(byDay),
    energyTip: heater && live ? text(heater.template.body, live) : null,
  };
}

/** The month in the address, or this month. Kept within a few years so links cannot wander off forever. */
export function monthFrom(raw: string | undefined, today: Date) {
  const now = startOfMonth(today);
  const month = raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? new Date(`${raw}-01T00:00:00.000Z`) : now;
  return month < addMonths(now, -36) || month > addMonths(now, 36) ? now : month;
}
