import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, dateOnly } from "@/lib/format";
import { maskPhone, normalizePhone } from "@/lib/phone";
import { allocateRoom } from "@/modules/allocations/service";
import { completeDuty, generateCleaningDuties, markMissedDuties } from "@/modules/cleaning/duties";
import { applyDeliveryStatus, dispatchMessages, handleInboundText, messageHistory, queueMessage, recipientFor, retryMessage, saveWhatsappConfig, sendManualMessage } from "@/modules/messaging/service";
import { createCustomRule, ensureDefaults, runReminders, setRuleEnabled, updateRule, upcomingReminders } from "@/modules/messaging/reminders";
import { renderTemplate, unknownVariables } from "@/modules/messaging/templates";
import { saveSettings } from "@/lib/settings";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

// 12:00 UTC is 13:00 in Berlin in winter: after every default send time.
const NOW = new Date("2027-03-10T12:00:00Z");
const TODAY = dateOnly("2027-03-10");

async function ready(w: Awaited<ReturnType<typeof makeWorld>>, opts: { optIn?: boolean; phone?: string | null } = {}) {
  await db.user.update({ where: { id: w.studentA.userId }, data: { phone: opts.phone === undefined ? "0151 2345 6789" : opts.phone, whatsappOptIn: opts.optIn ?? true, whatsappOptInAt: new Date() } });
  await ensureDefaults();
}

async function invoice(w: Awaited<ReturnType<typeof makeWorld>>, number: string, dueInDays: number, amount = 60000, amountPaid = 0, status: "PENDING" | "OVERDUE" | "PAID" | "PARTIALLY_PAID" = "PENDING") {
  const due = addDays(TODAY, dueInDays);
  return db.invoice.create({
    data: { number, studentId: w.studentA.studentId!, propertyId: w.propertyA.id, description: "Rent", periodStart: due, periodEnd: due, issueDate: addDays(due, -7), dueDate: due, amount, amountPaid, status },
  });
}

const only = (name: string) => db.reminderRule.findFirstOrThrow({ where: { name } });

describe("phone numbers", () => {
  it("normalizes to E.164 and rejects nonsense", () => {
    expect(normalizePhone("0151 2345 6789")).toEqual({ ok: true, e164: "+4915123456789" });
    expect(normalizePhone("+44 7700 900123")).toEqual({ ok: true, e164: "+447700900123" });
    expect(normalizePhone("00 33 6 12 34 56 78")).toEqual({ ok: true, e164: "+33612345678" });
    expect(normalizePhone("abc").ok).toBe(false);
    expect(normalizePhone("12").ok).toBe(false);
    expect(normalizePhone("").ok).toBe(false);
    expect(maskPhone("+4915123456789")).not.toContain("1512345");
  });
});

describe("templates", () => {
  it("fills known placeholders and reports unknown ones", () => {
    expect(renderTemplate("Hi {name}, {amount} due {due_date}", { name: "Sam", amount: "€10", due_date: "1 Mar" })).toBe("Hi Sam, €10 due 1 Mar");
    expect(unknownVariables("Hi {name} {bogus}")).toEqual(["bogus"]);
  });
});

describe("queueing and sending", () => {
  beforeEach(resetDatabase);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("skips, with the reason on record, when there is no consent or no valid number", async () => {
    const w = await makeWorld();
    await ready(w, { optIn: false });
    await queueMessage({ recipient: (await recipientFor(w.studentA.studentId!))!, body: "x", dedupeKey: "k1" });
    await db.user.update({ where: { id: w.studentA.userId }, data: { whatsappOptIn: true, phone: "nope" } });
    await queueMessage({ recipient: (await recipientFor(w.studentA.studentId!))!, body: "x", dedupeKey: "k2" });
    const rows = await db.messageLog.findMany({ orderBy: { dedupeKey: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["SKIPPED", "SKIPPED"]);
    expect(rows[0].error).toMatch(/not agreed/);
    expect(rows[1].error).toMatch(/valid/i);
    expect((await dispatchMessages()).considered).toBe(0);
  });

  it("never creates the same message twice", async () => {
    const w = await makeWorld();
    await ready(w);
    const recipient = (await recipientFor(w.studentA.studentId!))!;
    expect(await queueMessage({ recipient, body: "x", dedupeKey: "same" })).toBe(true);
    expect(await queueMessage({ recipient, body: "x", dedupeKey: "same" })).toBe(false);
    expect(await db.messageLog.count()).toBe(1);
  });

  it("in test mode messages end as SIMULATED, never SENT", async () => {
    const w = await makeWorld();
    await ready(w);
    await queueMessage({ recipient: (await recipientFor(w.studentA.studentId!))!, body: "hello", dedupeKey: "t1" });
    const result = await dispatchMessages();
    expect(result).toMatchObject({ sent: 1, failed: 0 });
    const row = await db.messageLog.findFirstOrThrow();
    expect(row.status).toBe("SIMULATED");
    expect(row.provider).toBe("mock");
    expect(row.error).toMatch(/not sent/i);
  });

  it("records a failure with its reason and lets staff retry it", async () => {
    const w = await makeWorld();
    await ready(w);
    await saveWhatsappConfig(w.admin, { testMode: false, defaultCountryCode: "+49" });
    vi.stubEnv("WHATSAPP_PROVIDER", "meta");
    vi.stubEnv("WHATSAPP_META_TOKEN", "t");
    vi.stubEnv("WHATSAPP_META_PHONE_NUMBER_ID", "123");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Recipient not on WhatsApp" } }), { status: 400 })));
    await sendManualMessage(w.admin, { studentIds: [w.studentA.studentId!], body: "Hello {name}" });
    const failed = await db.messageLog.findFirstOrThrow();
    expect(failed.status).toBe("FAILED");
    expect(failed.error).toBeTruthy();
    expect(failed.provider).toBe("meta");

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 })));
    await retryMessage(w.admin, failed.id);
    await dispatchMessages();
    const after = await db.messageLog.findFirstOrThrow();
    expect(after.status).toBe("SENT");
    expect(after.providerMessageId).toBe("wamid.1");
  });

  it("live reminders need an approved template", async () => {
    const w = await makeWorld();
    await ready(w);
    await saveWhatsappConfig(w.admin, { testMode: false, defaultCountryCode: "+49" });
    vi.stubEnv("WHATSAPP_PROVIDER", "meta");
    vi.stubEnv("WHATSAPP_META_TOKEN", "t");
    vi.stubEnv("WHATSAPP_META_PHONE_NUMBER_ID", "123");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.2" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const rule = await only("Rent due today");
    await queueMessage({ recipient: (await recipientFor(w.studentA.studentId!))!, body: "Rent due", dedupeKey: "r1", kind: "RENT_DUE", ruleId: rule.id, templateKey: "rent_due" });
    await dispatchMessages();
    const row = await db.messageLog.findFirstOrThrow();
    expect(row.status).toBe("FAILED");
    expect(row.error).toMatch(/template/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("delivery reports only move forward, and failure wins", async () => {
    const w = await makeWorld();
    await ready(w);
    await queueMessage({ recipient: (await recipientFor(w.studentA.studentId!))!, body: "x", dedupeKey: "d1" });
    const row = await db.messageLog.findFirstOrThrow();
    await db.messageLog.update({ where: { id: row.id }, data: { status: "SENT", providerMessageId: "wamid.9" } });
    await applyDeliveryStatus("wamid.9", "read", NOW);
    await applyDeliveryStatus("wamid.9", "delivered", NOW);
    expect((await db.messageLog.findFirstOrThrow()).status).toBe("READ");
    await applyDeliveryStatus("wamid.9", "failed", NOW, "Blocked");
    expect(await db.messageLog.findFirstOrThrow()).toMatchObject({ status: "FAILED", error: "Blocked" });
    expect(await applyDeliveryStatus("unknown", "sent", NOW)).toBe(false);
  });

  it("STOP withdraws consent", async () => {
    const w = await makeWorld();
    await ready(w);
    expect(await handleInboundText("+4915123456789", "hello")).toBe(false);
    expect(await handleInboundText("+4915123456789", " STOP ")).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: w.studentA.userId } })).whatsappOptIn).toBe(false);
  });

  it("scopes who staff can message and see", async () => {
    const w = await makeWorld();
    await ready(w);
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    await expect(sendManualMessage(w.staffB, { studentIds: [w.studentA.studentId!], body: "hi" })).rejects.toThrow();
    await expect(sendManualMessage(w.studentA, { studentIds: [w.studentA.studentId!], body: "hi" })).rejects.toThrow();
    await sendManualMessage(w.staffA, { studentIds: [w.studentA.studentId!], body: "hi" });
    expect((await messageHistory(w.staffA, {}, 0, 20)).total).toBe(1);
    expect((await messageHistory(w.staffB, {}, 0, 20)).total).toBe(0);
  });
});

describe("reminder rules", () => {
  beforeEach(resetDatabase);

  it("sends rent reminders 7 and 3 days before and on the due date, once each", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "A", 7);
    await invoice(w, "B", 3);
    await invoice(w, "C", 0);
    await invoice(w, "D", 5);
    const first = await runReminders(NOW);
    expect(first.queued).toBe(3);
    const second = await runReminders(NOW);
    expect(second.queued).toBe(0);
    const rows = await db.messageLog.findMany({ include: { rule: true } });
    expect(rows.map((r) => r.rule?.name).sort()).toEqual(["Rent due today", "Rent reminder – 3 days before", "Rent reminder – 7 days before"]);
    expect(rows.map((r) => r.status)).toEqual(rows.map(() => "SIMULATED"));
  });

  it("chases overdue rent after 3 and 7 days only while it is still unpaid", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "OVERDUE3", -3, 60000, 0, "OVERDUE");
    await invoice(w, "PAID7", -7, 60000, 60000, "PAID");
    await invoice(w, "FULLY", -3, 60000, 60000, "OVERDUE"); // recorded as fully paid
    const run = await runReminders(NOW);
    expect(run.queued).toBe(1);
    const row = await db.messageLog.findFirstOrThrow();
    expect(row.body).toContain("600");
  });

  it("does not send before the configured time of day", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "EARLY", 0);
    expect((await runReminders(new Date("2027-03-10T06:00:00Z"))).queued).toBe(0); // 07:00 Berlin
    expect((await runReminders(new Date("2027-03-10T09:00:00Z"))).queued).toBe(1); // 10:00 Berlin
  });

  it("respects each property's own time zone", async () => {
    const w = await makeWorld();
    await ready(w);
    await db.property.update({ where: { id: w.propertyA.id }, data: { timeZone: "Asia/Tokyo" } });
    await invoice(w, "TOKYO", 0);
    // 12:00 UTC is 21:00 in Tokyo on the same day, so the 09:00 rule has fired there.
    expect((await runReminders(new Date("2027-03-10T12:00:00Z"))).queued).toBe(1);
  });

  it("a disabled rule sends nothing, and an enabled one can be switched back on", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "DUE", 0);
    const rule = await only("Rent due today");
    await setRuleEnabled(w.admin, rule.id, false);
    expect((await runReminders(NOW)).queued).toBe(0);
    await setRuleEnabled(w.admin, rule.id, true);
    expect((await runReminders(NOW)).queued).toBe(1);
  });

  it("only reaches the properties and students a rule is limited to", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "DUE", 0);
    const rule = await only("Rent due today");
    await updateRule(w.admin, rule.id, { name: rule.name, offsetDays: 0, sendTime: "09:00", repeatEveryDays: null, propertyIds: [w.propertyB.id], studentIds: [], templateKey: rule.templateKey });
    expect((await runReminders(NOW)).queued).toBe(0);
    await updateRule(w.admin, rule.id, { name: rule.name, offsetDays: 0, sendTime: "09:00", repeatEveryDays: null, propertyIds: [w.propertyA.id], studentIds: [], templateKey: rule.templateKey });
    expect((await runReminders(NOW)).queued).toBe(1);
  });

  it("heater and electricity reminders are off by default, configurable, and never claim device control", async () => {
    const w = await makeWorld();
    await ready(w);
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(TODAY, -14), endDate: addDays(TODAY, 200), depositAmount: 0 });
    await db.roomAllocation.updateMany({ data: { status: "ACTIVE" } });
    const rule = await only("Heater and electricity (weekly, evening)");
    expect(rule.enabled).toBe(false);
    await runReminders(new Date("2027-03-10T21:00:00Z"));
    expect(await db.messageLog.count({ where: { kind: "HEATER" } })).toBe(0);
    await updateRule(w.admin, rule.id, { name: rule.name, offsetDays: 0, sendTime: "20:00", repeatEveryDays: 7, propertyIds: [], studentIds: [], templateKey: "heater" });
    await setRuleEnabled(w.admin, rule.id, true);
    await runReminders(new Date("2027-03-10T21:00:00Z"));
    expect(await db.messageLog.count({ where: { kind: "HEATER" } })).toBe(1);
    const body = (await db.messageLog.findFirstOrThrow({ where: { kind: "HEATER" } })).body.toLowerCase();
    expect(body).toMatch(/reminder|please/);
    expect(body).not.toMatch(/we (have )?(turned|switched)|automatically/);
  });

  it("lets a manager create a custom reminder and lists upcoming sends", async () => {
    const w = await makeWorld();
    await ready(w);
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    await db.roomAllocation.updateMany({ data: { status: "ACTIVE" } });
    await createCustomRule(w.admin, { name: "Bins out", enabled: true, offsetDays: 0, sendTime: "08:00", repeatEveryDays: 7, propertyIds: [], studentIds: [], body: "Hi {name}, please put the bins out." });
    expect(await db.reminderRule.count({ where: { name: "Bins out", kind: "CUSTOM" } })).toBe(1);
    expect(await db.messageTemplate.count()).toBeGreaterThan(5);
    await expect(upcomingReminders(w.staffA, 7)).resolves.toBeInstanceOf(Array);
  });

  it("only administrators with the permission can change rules", async () => {
    const w = await makeWorld();
    await ensureDefaults();
    const rule = await only("Rent due today");
    await expect(setRuleEnabled(w.staffA, rule.id, false)).rejects.toThrow();
    await expect(setRuleEnabled(w.studentA, rule.id, false)).rejects.toThrow();
  });
});

describe("student cleaning duties", () => {
  beforeEach(resetDatabase);

  async function housed() {
    const w = await makeWorld();
    await ready(w);
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(TODAY, -30), endDate: addDays(TODAY, 120), depositAmount: 0 });
    await db.roomAllocation.updateMany({ data: { status: "ACTIVE" } });
    return w;
  }

  it("creates no duties until the schedule is switched on, then one per turn without repeats", async () => {
    const w = await housed();
    expect((await generateCleaningDuties(TODAY)).created).toBe(0);
    await saveSettings({ studentCleaning: { enabled: true, weekday: TODAY.getUTCDay(), everyWeeks: 1, missedAlertAfter: 2, propertyIds: [] } });
    const first = await generateCleaningDuties(TODAY);
    expect(first.created).toBeGreaterThanOrEqual(2);
    expect((await generateCleaningDuties(TODAY)).created).toBe(0);
    expect(await db.cleaningDuty.count({ where: { studentId: w.studentA.studentId! } })).toBe(first.created);
  });

  it("reminds the day before and on the day, and again if the turn is not done", async () => {
    const w = await housed();
    await saveSettings({ studentCleaning: { enabled: true, weekday: addDays(TODAY, 1).getUTCDay(), everyWeeks: 1, missedAlertAfter: 2, propertyIds: [] } });
    await generateCleaningDuties(TODAY);
    expect((await runReminders(new Date("2027-03-10T18:00:00Z"))).queued).toBeGreaterThanOrEqual(1); // evening before
    const before = await db.messageLog.findMany({ include: { rule: true } });
    expect(before.some((m) => m.rule?.kind === "CLEANING_BEFORE")).toBe(true);
    const next = await db.cleaningDuty.findFirstOrThrow({ where: { studentId: w.studentA.studentId!, dueDate: addDays(TODAY, 1) } });
    await runReminders(new Date("2027-03-11T09:00:00Z"));
    expect((await db.messageLog.findMany({ include: { rule: true } })).some((m) => m.rule?.kind === "CLEANING_DUE")).toBe(true);
    // Done in time: no "not completed" message the next day.
    await completeDuty(w.studentA, next.id);
    await runReminders(new Date("2027-03-12T10:00:00Z"));
    expect((await db.messageLog.findMany({ include: { rule: true } })).some((m) => m.rule?.kind === "CLEANING_MISSED")).toBe(false);
  });

  it("marks missed turns and warns the manager after repeated misses, once", async () => {
    const w = await housed();
    for (const offset of [-14, -7]) await db.cleaningDuty.create({ data: { studentId: w.studentA.studentId!, propertyId: w.propertyA.id, roomId: w.propertyA.rooms[0].id, dueDate: addDays(TODAY, offset) } });
    await saveSettings({ studentCleaning: { enabled: true, weekday: 6, everyWeeks: 1, missedAlertAfter: 2, propertyIds: [] } });
    const result = await markMissedDuties(TODAY);
    expect(result).toMatchObject({ missed: 2, alerts: 1 });
    expect(await db.cleaningDuty.count({ where: { status: "MISSED" } })).toBe(2);
    const alerts = await db.notification.count({ where: { type: "cleaning.missed_repeatedly" } });
    expect(alerts).toBeGreaterThanOrEqual(1);
    await markMissedDuties(TODAY);
    expect(await db.notification.count({ where: { type: "cleaning.missed_repeatedly" } })).toBe(alerts);
  });

  it("students can complete only their own turns", async () => {
    const w = await housed();
    const duty = await db.cleaningDuty.create({ data: { studentId: w.studentA.studentId!, propertyId: w.propertyA.id, roomId: w.propertyA.rooms[0].id, dueDate: TODAY } });
    await expect(completeDuty(w.studentB, duty.id)).rejects.toThrow();
    await completeDuty(w.studentA, duty.id);
    expect((await db.cleaningDuty.findUniqueOrThrow({ where: { id: duty.id } })).status).toBe("DONE");
    await expect(completeDuty(w.studentA, duty.id)).rejects.toThrow(/already/);
  });
});
