import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, dateOnly } from "@/lib/format";
import { maskPhone, normalizePhone } from "@/lib/phone";
import { allocateRoom } from "@/modules/allocations/service";
import { completeStudentCleaningTask, createCleaningTask } from "@/modules/cleaning/service";
import { applyDeliveryStatus, dispatchMessages, handleInboundText, messageHistory, queueMessage, recipientFor, retryMessage, saveWhatsappConfig, sendManualMessage } from "@/modules/messaging/service";
import { createCustomRule, ensureDefaults, runReminders, runScheduledReminders, setRuleEnabled, updateRule, upcomingReminders } from "@/modules/messaging/reminders";
import { renderTemplate, unknownVariables } from "@/modules/messaging/templates";
import { notify } from "@/modules/notifications/service";
import { POST as twilioWebhook } from "@/app/api/webhooks/whatsapp/twilio/route";
import { appUrl } from "@/lib/env";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

// 12:00 UTC is 13:00 in Berlin in winter: after every default send time.
const NOW = new Date("2027-03-10T12:00:00Z");
const TODAY = dateOnly("2027-03-10");

async function ready(w: Awaited<ReturnType<typeof makeWorld>>, opts: { optIn?: boolean; phone?: string | null } = {}) {
  await db.student.update({ where: { id: w.studentA.id }, data: { phone: opts.phone === undefined ? "0151 2345 6789" : opts.phone, whatsappOptIn: opts.optIn ?? true, whatsappOptInAt: new Date() } });
  await ensureDefaults();
}

async function invoice(w: Awaited<ReturnType<typeof makeWorld>>, number: string, dueInDays: number, amount = 60000, amountPaid = 0, status: "PENDING" | "OVERDUE" | "PAID" | "PARTIALLY_PAID" = "PENDING") {
  const due = addDays(TODAY, dueInDays);
  return db.invoice.create({
    data: { number, studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: due, periodEnd: due, issueDate: addDays(due, -7), dueDate: due, amount, amountPaid, status },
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
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "x", dedupeKey: "k1" });
    await db.student.update({ where: { id: w.studentA.id }, data: { whatsappOptIn: true, phone: "nope" } });
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "x", dedupeKey: "k2" });
    const rows = await db.messageLog.findMany({ orderBy: { dedupeKey: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["SKIPPED", "SKIPPED"]);
    expect(rows[0].error).toMatch(/not agreed/);
    expect(rows[1].error).toMatch(/valid/i);
    expect((await dispatchMessages()).considered).toBe(0);
  });

  it("never creates the same message twice", async () => {
    const w = await makeWorld();
    await ready(w);
    const recipient = (await recipientFor(w.studentA.id))!;
    expect(await queueMessage({ recipient, body: "x", dedupeKey: "same" })).toBe(true);
    expect(await queueMessage({ recipient, body: "x", dedupeKey: "same" })).toBe(false);
    expect(await db.messageLog.count()).toBe(1);
  });

  it("in test mode messages end as SIMULATED, never SENT", async () => {
    const w = await makeWorld();
    await ready(w);
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "hello", dedupeKey: "t1" });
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
    await sendManualMessage(w.admin, { studentIds: [w.studentA.id], body: "Hello {name}" });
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
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "Rent due", dedupeKey: "r1", kind: "RENT_DUE", ruleId: rule.id, templateKey: "rent_due" });
    await dispatchMessages();
    const row = await db.messageLog.findFirstOrThrow();
    expect(row.status).toBe("FAILED");
    expect(row.error).toMatch(/template/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("delivery reports only move forward, and failure wins", async () => {
    const w = await makeWorld();
    await ready(w);
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "x", dedupeKey: "d1" });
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
    expect((await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } })).whatsappOptIn).toBe(false);
  });

  it("scopes who staff can message and see", async () => {
    const w = await makeWorld();
    await ready(w);
    const a = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.managerA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    await expect(sendManualMessage(w.managerB, { studentIds: [w.studentA.id], body: "hi" })).rejects.toThrow();
    await sendManualMessage(w.managerA, { studentIds: [w.studentA.id], body: "hi" });
    // The allocation itself also produced a message, so look for this one.
    expect((await messageHistory(w.managerA, { q: "hi" }, 0, 20)).rows.map((r) => r.body)).toContain("hi");
    expect((await messageHistory(w.managerB, {}, 0, 20)).total).toBe(0);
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
    const a = await approvedApplication(w.studentA.id, w.propertyA.id);
    await allocateRoom(w.managerA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(TODAY, -14), endDate: addDays(TODAY, 200), depositAmount: 0 });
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
    const a = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.managerA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    await db.roomAllocation.updateMany({ data: { status: "ACTIVE" } });
    await createCustomRule(w.admin, { name: "Bins out", enabled: true, offsetDays: 0, sendTime: "08:00", repeatEveryDays: 7, propertyIds: [], studentIds: [], body: "Hi {name}, please put the bins out." });
    expect(await db.reminderRule.count({ where: { name: "Bins out", kind: "CUSTOM" } })).toBe(1);
    expect(await db.messageTemplate.count()).toBeGreaterThan(5);
    await expect(upcomingReminders(w.managerA, 7)).resolves.toBeInstanceOf(Array);
  });

  it("only administrators with the permission can change rules", async () => {
    const w = await makeWorld();
    await ensureDefaults();
    const rule = await only("Rent due today");
    await expect(setRuleEnabled(w.managerA, rule.id, false)).rejects.toThrow();
  });
});

describe("cleaning reminders", () => {
  beforeEach(resetDatabase);

  it("reminds the day before and on the day, then stops once the turn is done", async () => {
    const w = await makeWorld();
    await ready(w);
    const task = await createCleaningTask(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Room", scheduledFor: new Date("2027-03-11T09:00:00Z"), checklist: ["Floor"] });
    await db.messageLog.deleteMany({});
    const kinds = async () => (await db.messageLog.findMany({ where: { kind: { not: null } } })).map((m) => m.kind).sort();
    await runReminders(new Date("2027-03-10T18:00:00Z"));
    expect(await kinds()).toEqual(["CLEANING_BEFORE"]);
    await runReminders(new Date("2027-03-11T09:00:00Z"));
    expect(await kinds()).toEqual(["CLEANING_BEFORE", "CLEANING_DUE"]);
    await db.cleaningChecklist.updateMany({ data: { isDone: true } });
    await completeStudentCleaningTask(w.studentA.id, task.id);
    await runReminders(new Date("2027-03-12T10:00:00Z"));
    expect(await kinds()).toEqual(["CLEANING_BEFORE", "CLEANING_DUE"]);
  });

  it("follows up the day after when the turn was not done", async () => {
    const w = await makeWorld();
    await ready(w);
    await createCleaningTask(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Room", scheduledFor: new Date("2027-03-09T09:00:00Z"), checklist: ["Floor"] });
    await runReminders(NOW);
    expect(await db.messageLog.count({ where: { kind: "CLEANING_MISSED" } })).toBe(1);
  });
});

describe("agreement reminders", () => {
  beforeEach(resetDatabase);

  it("chases only agreements the student still has to sign", async () => {
    const w = await makeWorld();
    await ready(w);
    const make = (reference: string, status: "PENDING" | "SIGNED") =>
      db.contract.create({
        data: {
          reference, studentId: w.studentA.id, propertyId: w.propertyA.id, status: "SENT", sentAt: addDays(NOW, -1),
          signatures: { create: { signerType: "STUDENT", studentId: w.studentA.id, signerName: "A", signerEmail: "a@test.local", status } },
        },
      });
    await make("C-1", "PENDING");
    await make("C-2", "SIGNED");
    await runReminders(NOW);
    expect(await db.messageLog.count({ where: { kind: "AGREEMENT_SIGNING" } })).toBe(1);
  });
});

describe("one-off news and channels", () => {
  beforeEach(resetDatabase);
  const news = (studentId: string, extra = {}) => ({ studentId, type: "x", title: "Room ready", body: "Come\nand see.", dedupeKey: "news", ...extra });

  it("sends news through the same history, once, with consent", async () => {
    const w = await makeWorld();
    await ready(w);
    await notify(news(w.studentA.id));
    await notify(news(w.studentA.id));
    await notify(news(w.studentB.id)); // has not agreed to WhatsApp
    const rows = await db.messageLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ studentId: w.studentA.id, status: "SIMULATED", templateKey: "account_update" });
    expect(rows[0].body).toContain("Room ready. Come and see.");
  });

  it("emails a reminder only to students WhatsApp cannot reach", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "DUE", 0);
    await db.invoice.create({ data: { number: "B", studentId: w.studentB.id, propertyId: w.propertyA.id, description: "Rent", periodStart: TODAY, periodEnd: TODAY, issueDate: TODAY, dueDate: TODAY, amount: 100 } });
    await runReminders(NOW);
    const emails = await db.notification.findMany({ where: { channel: "EMAIL" } });
    expect(emails.map((e) => e.studentId)).toEqual([w.studentB.id]);
    expect(await db.notification.count({ where: { channel: "IN_APP", type: "reminder.rent_due" } })).toBe(2);
  });
});

describe("the scheduler", () => {
  beforeEach(resetDatabase);

  it("waits for the send time when it runs hourly, and catches up after a gap", async () => {
    const w = await makeWorld();
    await ready(w);
    await invoice(w, "DUE", 0);
    const early = new Date("2027-03-10T06:00:00Z"); // 07:00 in Berlin, the rule says 09:00
    await db.jobRun.create({ data: { job: "send-reminders", periodKey: "last", status: "SUCCEEDED", startedAt: new Date(early.getTime() - 3_600_000) } });
    expect(await runScheduledReminders(early)).toMatchObject({ catchUp: false, queued: 0 });
    // A host that only runs once a day still sends everything due that day.
    await db.jobRun.deleteMany({});
    expect(await runScheduledReminders(early)).toMatchObject({ catchUp: true, queued: 1 });
  });
});

describe("Twilio delivery reports", () => {
  beforeEach(resetDatabase);
  afterEach(() => vi.unstubAllEnvs());

  it("accepts only requests signed with the account's token", async () => {
    const w = await makeWorld();
    await ready(w);
    vi.stubEnv("TWILIO_AUTH_TOKEN", "secret");
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "x", dedupeKey: "tw" });
    await db.messageLog.updateMany({ data: { status: "SENT", providerMessageId: "SM1" } });
    const url = `${appUrl()}/api/webhooks/whatsapp/twilio`;
    const params = { MessageSid: "SM1", MessageStatus: "delivered" };
    const call = (signature: string) =>
      twilioWebhook(new Request(url, { method: "POST", headers: { "x-twilio-signature": signature, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() }) as never);
    expect((await call("nope")).status).toBe(403);
    expect((await db.messageLog.findFirstOrThrow()).status).toBe("SENT");
    const signed = createHmac("sha1", "secret").update(url + "MessageSidSM1MessageStatusdelivered").digest("base64");
    expect((await call(signed)).status).toBe(200);
    expect((await db.messageLog.findFirstOrThrow()).status).toBe("DELIVERED");
  });
});
