import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GET as cronReminders } from "@/app/api/cron/reminders/route";
import { db } from "@/lib/database/client";
import { addDays, todayIn } from "@/lib/format";
import { DEFAULT_AUTOMATIONS, fill, holds, parseValue, TRIGGERS, triggerDef, unknownPlaceholders } from "@/modules/automation/definitions";
import { ensureAutomations, findEndingStays, runAutomations } from "@/modules/automation/engine";
import { recordEvent } from "@/modules/automation/events";
import { archiveRule, getRule, listRules, previewRule, retryRun, runHistory, saveRule, setRuleEnabled, type RuleInput } from "@/modules/automation/service";
import { allocateRoom } from "@/modules/allocations/service";
import { createMaintenance } from "@/modules/maintenance/service";
import { dispatchMessages, queueMessage, recipientFor } from "@/modules/messaging/service";
import { erasePersonalData } from "@/modules/privacy/service";
import { processOverdue, recordManualPayment } from "@/modules/rent/service";
import { parseList } from "@/lib/list";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

const DAY = 86_400_000;
let w: Awaited<ReturnType<typeof makeWorld>>;

const rule = (over: Partial<RuleInput> = {}): RuleInput => ({
  name: "Test rule", trigger: "rent.overdue", delayMinutes: 0, propertyIds: [], conditions: [],
  actions: [{ to: "student", title: "Please pay {outstanding}", body: "Invoice {invoice} at {property}.", email: true, whatsapp: false }],
  ...over,
});
/** Starts with only the given rule switched on. */
async function only(over: Partial<RuleInput> = {}) {
  await ensureAutomations();
  await db.automationRule.updateMany({ data: { enabled: false } });
  const saved = await saveRule(w.admin, rule(over));
  await setRuleEnabled(w.admin, saved.id, true);
  return saved;
}
async function overdueInvoice(number = "INV-1", amount = 60000, amountPaid = 0) {
  const due = addDays(todayIn("Europe/Berlin"), -1);
  return db.invoice.create({ data: { number, studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: due, periodEnd: due, issueDate: due, dueDate: due, amount, amountPaid, status: "PENDING" } });
}
const today = () => todayIn("Europe/Berlin");
const mails = (title: string) => db.notification.count({ where: { channel: "EMAIL", title } });
const runs = () => db.automationRun.findMany({ orderBy: { createdAt: "asc" } });

describe("automation definitions", () => {
  it("compares numbers as numbers and choices as text", () => {
    expect(holds({ field: "x", op: "gte", value: 9 }, 10)).toBe(true);
    expect(holds({ field: "x", op: "lte", value: 9 }, 10)).toBe(false);
    expect(holds({ field: "x", op: "eq", value: "URGENT" }, "URGENT")).toBe(true);
    expect(holds({ field: "x", op: "neq", value: "URGENT" }, "LOW")).toBe(true);
    expect(holds({ field: "x", op: "neq", value: 1 }, undefined)).toBe(false);
    const fields = triggerDef("rent.overdue")!.fields;
    expect(parseValue(fields.outstanding, "100.50")).toBe(10050);
    expect(parseValue(fields.days_overdue, "-1")).toBeNull();
    expect(parseValue(triggerDef("maintenance.created")!.fields.priority, "constructor")).toBeNull();
    expect(triggerDef("toString")).toBeUndefined();
  });

  it("ships standard rules that only use placeholders their event can fill", () => {
    for (const r of DEFAULT_AUTOMATIONS) {
      const def = TRIGGERS[r.trigger] as NonNullable<ReturnType<typeof triggerDef>>;
      for (const a of r.actions) {
        expect(unknownPlaceholders(def, a.title + a.body), r.key).toEqual([]);
        expect(def.audiences, r.key).toContain(a.to);
      }
      for (const c of r.conditions) expect(Object.keys(def.fields), r.key).toContain(c.field);
    }
    expect(fill("{a} {b}", { a: "x" })).toBe("x ");
  });
});

describe("automation engine", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("goes from overdue rent through the balance check to the message, and records how it ended", async () => {
    await only({ conditions: [{ field: "outstanding", op: "gte", value: "100.00" }], actions: [rule().actions[0], { to: "managers", title: "{student} owes {outstanding}", body: "Room {room}", email: true, whatsapp: false }] });
    await overdueInvoice();
    await processOverdue(today());
    expect(await runAutomations()).toMatchObject({ events: 1, planned: 1, succeeded: 1, skipped: 0, failed: 0 });
    expect(await mails("Please pay €600.00")).toBe(1);
    // The admin and the property's own manager, not the other manager.
    const told = await db.notification.findMany({ where: { title: "student-a owes €600.00", channel: "IN_APP" } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.admin.userId, w.managerA.userId].sort());
    const { rows } = await runHistory(w.admin, parseList({}, { sortable: [], defaultSort: "" }));
    expect(rows[0]).toMatchObject({ status: "SUCCEEDED", subject: "INV-1, student-a" });
    expect(rows[0].steps[0]).toMatchObject({ kind: "condition", ok: true, text: "Still unpaid is at least €100.00" });
    expect(rows[0].steps[1].email).toEqual([{ status: "SENT", count: 1 }]);
  });

  it("checks the balance when the wait is over, so someone who paid in time hears nothing", async () => {
    await only({ delayMinutes: 7 * 1440 });
    const invoice = await overdueInvoice();
    await processOverdue(today());
    expect(await runAutomations()).toMatchObject({ planned: 1, succeeded: 0, skipped: 0 });
    await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 60000, method: "CASH", paidAt: new Date() });
    expect(await runAutomations(500, new Date(Date.now() + 8 * DAY))).toMatchObject({ succeeded: 0, skipped: 1 });
    expect(await mails("Please pay €600.00")).toBe(0);
    expect(JSON.stringify((await runs())[0].steps)).toContain("The invoice has been settled.");
  });

  it("skips and says why when a condition is not met or the property is not covered", async () => {
    const r = await only({ conditions: [{ field: "outstanding", op: "gte", value: "700.00" }] });
    await overdueInvoice();
    await processOverdue(today());
    expect(await runAutomations()).toMatchObject({ skipped: 1, succeeded: 0 });
    await saveRule(w.admin, rule({ propertyIds: [w.propertyB.id] }), r.id);
    await overdueInvoice("INV-2");
    await processOverdue(today());
    expect(await runAutomations()).toMatchObject({ skipped: 1, succeeded: 0 });
    expect(JSON.stringify((await runs())[1].steps)).toContain("property this automation does not cover");
  });

  it("never sends twice, however many workers run at once or how often an event is reported", async () => {
    await only();
    await overdueInvoice();
    await processOverdue(today());
    await processOverdue(today());
    await Promise.all(Array.from({ length: 6 }, () => runAutomations()));
    await runAutomations(500, new Date(Date.now() + DAY));
    expect(await runs()).toHaveLength(1);
    expect(await mails("Please pay €600.00")).toBe(1);
  });

  it("picks up a run whose server died half way, without writing to anyone twice", async () => {
    await only();
    await overdueInvoice();
    await processOverdue(today());
    await runAutomations();
    // As if the process had stopped after sending but before saving the result.
    await db.automationRun.updateMany({ data: { status: "PENDING", finishedAt: null, scheduledFor: new Date() } });
    expect(await runAutomations()).toMatchObject({ succeeded: 1 });
    expect(await mails("Please pay €600.00")).toBe(1);
  });

  it("only acts on what happens after it was switched on", async () => {
    await overdueInvoice();
    await db.automationRule.updateMany({ data: { enabled: false } });
    await processOverdue(today());
    await runAutomations();
    await only();
    expect(await runAutomations()).toMatchObject({ events: 0, succeeded: 0 });
    // Still overdue the next day, but that is not a new event.
    await processOverdue(addDays(today(), 1));
    expect(await runAutomations()).toMatchObject({ events: 0 });
  });

  it("retries a webhook that is down, then gives up and shows the error", async () => {
    vi.stubEnv("AUTOMATION_WEBHOOK_URL", "https://hooks.example.test/x");
    vi.stubEnv("AUTOMATION_WEBHOOK_SECRET", "s".repeat(32));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 400 })));
    await only();
    await overdueInvoice();
    await processOverdue(today());
    // The message goes out although the outside service is down.
    expect(await runAutomations()).toMatchObject({ succeeded: 1 });
    expect(await db.automationEvent.findFirstOrThrow()).toMatchObject({ status: "PENDING", attempts: 1 });
    for (let i = 1; i <= 4; i++) await runAutomations(500, new Date(Date.now() + i * 2 * DAY));
    const event = await db.automationEvent.findFirstOrThrow();
    expect(event).toMatchObject({ status: "FAILED", attempts: 5 });
    expect(event.error).toBeTruthy();
    expect(await mails("Please pay €600.00")).toBe(1);
  });

  it("reports a run that keeps failing to the admins, and lets them try it again", async () => {
    await only();
    await overdueInvoice();
    await processOverdue(today());
    // A broken setting makes every attempt throw.
    await db.systemSetting.create({ data: { key: "timeZone", value: "Not/AZone" } });
    for (let i = 0; i < 5; i++) await runAutomations(500, new Date(Date.now() + i * 2 * DAY));
    const [run] = await runs();
    expect(run).toMatchObject({ status: "FAILED", attempts: 5 });
    expect(await db.notification.count({ where: { type: "automation.failed", channel: "IN_APP", userId: w.admin.userId } })).toBe(1);
    expect(await db.notification.count({ where: { type: "automation.failed", userId: w.managerA.userId } })).toBe(0);
    await db.systemSetting.deleteMany();
    await retryRun(w.admin, run.id);
    expect(await runAutomations()).toMatchObject({ succeeded: 1 });
    await expect(retryRun(w.admin, run.id)).rejects.toThrow("Only failed runs");
  });

  it("saves the event with the change itself, and drops it when the change is undone", async () => {
    await expect(db.$transaction(async (tx) => {
      await recordEvent("rent.overdue", "x", tx);
      throw new Error("undone");
    })).rejects.toThrow("undone");
    expect(await db.automationEvent.count()).toBe(0);
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.managerA, { applicationId: app.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    expect(await db.automationEvent.findFirst({ where: { type: "allocation.created" } })).toMatchObject({ status: "PROCESSED" });
  });

  it("warns managers about an undeliverable message once, and cannot start a loop", async () => {
    await only({ trigger: "message.failed", actions: [{ to: "managers", title: "Not delivered to {student}", body: "{reason}", email: false, whatsapp: true }] });
    await db.student.update({ where: { id: w.studentA.id }, data: { whatsappOptIn: true, phone: "+4915123456789" } });
    await queueMessage({ recipient: (await recipientFor(w.studentA.id))!, body: "Hi", dedupeKey: "m1", templateKey: "rent_due" });
    await db.messageLog.updateMany({ data: { toAddress: null } }); // makes the send fail for good
    expect(await dispatchMessages()).toMatchObject({ failed: 1 });
    expect(await runAutomations()).toMatchObject({ succeeded: 1 });
    expect(await runAutomations()).toMatchObject({ events: 0 });
    expect(await db.notification.count({ where: { title: "Not delivered to student-a", channel: "IN_APP" } })).toBeGreaterThan(0);
    expect(await db.messageLog.count()).toBe(1);
    await expect(only({ trigger: "message.failed", actions: [{ to: "student", title: "x", body: "y", email: true, whatsapp: true }] })).rejects.toThrow("not involved");
  });

  it("escalates an urgent problem only if nobody has looked at it", async () => {
    await ensureAutomations();
    const ignored = await createMaintenance(w.managerA, { category: "PLUMBING", title: "Burst pipe", description: "x", priority: "URGENT", propertyId: w.propertyA.id });
    const seen = await createMaintenance(w.managerA, { category: "PLUMBING", title: "Dripping tap", description: "x", priority: "URGENT", propertyId: w.propertyA.id });
    await db.maintenanceRequest.update({ where: { id: seen.id }, data: { status: "REVIEWED" } });
    await runAutomations(500, new Date(Date.now() + 2 * DAY));
    const told = await db.notification.findMany({ where: { title: "Urgent problem still waiting", channel: "IN_APP" }, select: { link: true } });
    expect(new Set(told.map((n) => n.link))).toEqual(new Set([`/bo/maintenance/${ignored.id}`]));
  });

  it("does not call it done when there was nobody to tell", async () => {
    await only({ trigger: "maintenance.created" , actions: [{ to: "student", title: "{problem}", body: "Seen", email: true, whatsapp: false }] });
    await createMaintenance(w.managerA, { category: "PLUMBING", title: "Tap", description: "x", propertyId: w.propertyA.id });
    await runAutomations();
    const [run] = await runs();
    expect(run.status).toBe("SKIPPED");
    expect(JSON.stringify(run.steps)).toContain("No student is involved");
  });

  it("notices stays that are ending once per end date", async () => {
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    const stay = await allocateRoom(w.managerA, { applicationId: app.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(today(), -30), endDate: addDays(today(), 40), depositAmount: 0 });
    await db.roomAllocation.update({ where: { id: stay.id }, data: { status: "ACTIVE" } });
    await findEndingStays(today());
    await findEndingStays(today());
    expect(await db.automationEvent.count({ where: { type: "stay.ending" } })).toBe(1);
    await db.roomAllocation.update({ where: { id: stay.id }, data: { endDate: addDays(today(), 50) } });
    await findEndingStays(today());
    expect(await db.automationEvent.count({ where: { type: "stay.ending" } })).toBe(2);
  });

  it("runs from the hourly address, which refuses strangers", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-for-tests");
    const call = (auth?: string) => cronReminders(new Request("http://x/api/cron/reminders", { headers: auth ? { authorization: auth } : {} }) as never);
    expect((await call()).status).toBe(401);
    await only();
    await overdueInvoice();
    await processOverdue(today());
    const body = await (await call("Bearer cron-secret-for-tests")).json();
    expect(body.automations).toMatchObject({ succeeded: 1 });
    expect(await db.jobRun.count({ where: { job: "run-automations", status: "SUCCEEDED" } })).toBe(1);
  });
});

describe("managing automations", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("is for admins only", async () => {
    await expect(listRules(w.managerA)).rejects.toThrow("permission");
    await expect(saveRule(w.managerA, rule())).rejects.toThrow("permission");
    await ensureAutomations();
    const { id } = await db.automationRule.findFirstOrThrow();
    await expect(setRuleEnabled(w.managerA, id, false)).rejects.toThrow("permission");
    await expect(runHistory(w.managerA, parseList({}, { sortable: [], defaultSort: "" }))).rejects.toThrow("permission");
  });

  it("refuses rules that could never work", async () => {
    await expect(saveRule(w.admin, rule({ trigger: "nope" }))).rejects.toThrow("Choose what starts");
    await expect(saveRule(w.admin, rule({ actions: [] }))).rejects.toThrow("Choose who");
    await expect(saveRule(w.admin, rule({ delayMinutes: 181 * 1440 }))).rejects.toThrow("180 days");
    await expect(saveRule(w.admin, rule({ conditions: [{ field: "outstanding", op: "gte", value: "lots" }] }))).rejects.toThrow("Condition 1");
    await expect(saveRule(w.admin, rule({ conditions: [{ field: "priority", op: "eq", value: "URGENT" }] }))).rejects.toThrow("Condition 1");
    await expect(saveRule(w.admin, rule({ actions: [{ ...rule().actions[0], body: "Hi {nmae}" }] }))).rejects.toThrow("{nmae}");
  });

  it("starts new rules switched off, previews without sending, and keeps an archived rule's history", async () => {
    const saved = await saveRule(w.admin, rule());
    expect(saved.enabled).toBe(false);
    expect(await previewRule(w.admin, saved.id)).toBeNull();
    await db.invoice.update({ where: { id: (await overdueInvoice()).id }, data: { status: "OVERDUE" } });
    const preview = await previewRule(w.admin, saved.id);
    expect(preview).toMatchObject({ wouldSend: true, messages: [{ to: "student", title: "Please pay €600.00" }] });
    expect(await db.notification.count()).toBe(0);

    await setRuleEnabled(w.admin, saved.id, true);
    await recordEvent("rent.overdue", (await db.invoice.findFirstOrThrow()).id);
    await runAutomations();
    await archiveRule(w.admin, saved.id);
    await expect(getRule(w.admin, saved.id)).rejects.toThrow("Not found");
    expect((await runHistory(w.admin, parseList({ rule: saved.id }, { sortable: [], defaultSort: "" }))).total).toBe(1);
    const actions = (await db.auditLog.findMany({ where: { entityType: "AutomationRule" } })).map((a) => a.action);
    expect(actions.sort()).toEqual(["automation.created", "automation.deleted", "automation.enabled"]);
  });

  it("keeps an admin's changes to a standard rule and forgets erased people", async () => {
    await ensureAutomations();
    const standard = await db.automationRule.findUniqueOrThrow({ where: { key: "rent-escalation" } });
    await setRuleEnabled(w.admin, standard.id, false);
    await archiveRule(w.admin, (await db.automationRule.findUniqueOrThrow({ where: { key: "urgent-repair" } })).id);
    await ensureAutomations();
    expect((await getRule(w.admin, standard.id)).enabled).toBe(false);
    expect((await listRules(w.admin)).some((r) => r.key === "urgent-repair")).toBe(false);

    const event = await db.automationEvent.create({ data: { type: "message.failed", entityId: "x", dedupeKey: "x" } });
    await db.automationRun.create({ data: { ruleId: standard.id, eventId: event.id, scheduledFor: new Date(), status: "SUCCEEDED", subject: "student-b", studentId: w.studentB.id, steps: [{ kind: "action", text: "Told student-b", ok: true }] } });
    await erasePersonalData(w.admin, "student", w.studentB.id);
    expect((await db.automationRun.findFirstOrThrow())).toMatchObject({ subject: null, steps: [] });
  });
});
