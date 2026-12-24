import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/database/client";
import { todayIn } from "@/lib/format";
import { getPaymentGateway, WebhookSignatureError } from "@/lib/integrations/payments";
import { saveSettings } from "@/lib/settings";
import { sendContract } from "@/modules/contracts/service";
import { allocateRoom } from "@/modules/allocations/service";
import { handlePaymentWebhook, onlinePaymentsAvailable, startOnlinePayment } from "@/modules/rent/online";
import { reportSandboxOutcome } from "@/modules/rent/sandbox";
import { refundPayment } from "@/modules/rent/service";
import { approvedApplication, asDate, makeWorld, resetDatabase, term } from "../helpers";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;

const invoice = (studentId: string, propertyId: string, amount = 60000) =>
  db.invoice.create({ data: { number: `INV-${randomUUID().slice(0, 8)}`, studentId, propertyId, description: "Rent", amount, currency: "EUR", dueDate: asDate(todayIn("Europe/Berlin")), periodStart: asDate(todayIn("Europe/Berlin")), periodEnd: asDate(todayIn("Europe/Berlin")), issueDate: asDate(todayIn("Europe/Berlin")) } });

const ref = (url: string) => url.split("/").pop()!;
const read = (id: string) => db.invoice.findUniqueOrThrow({ where: { id }, include: { payments: true, transactions: true } });

beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
  await saveSettings({ onlinePayments: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("online card payments (test mode)", () => {
  it("offers card payment only once an admin has switched it on", async () => {
    await saveSettings({ onlinePayments: false });
    expect(await onlinePaymentsAvailable()).toBe(false);
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    await expect(startOnlinePayment(w.studentA.id, { invoiceId: bill.id })).rejects.toThrow("not available");
    expect(await db.paymentTransaction.count()).toBe(0);
  });

  it("records a part payment and then the rest, only from the provider's signed report", async () => {
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    const first = await startOnlinePayment(w.studentA.id, { invoiceId: bill.id, amount: 20000 });
    expect((await read(bill.id)).amountPaid).toBe(0); // Opening the page, or coming back from it, pays nothing.
    expect(await reportSandboxOutcome(ref(first), "succeeded")).toBe(true);
    expect(await read(bill.id)).toMatchObject({ amountPaid: 20000, status: "PARTIALLY_PAID" });

    const rest = await startOnlinePayment(w.studentA.id, { invoiceId: bill.id });
    await reportSandboxOutcome(ref(rest), "succeeded");
    const done = await read(bill.id);
    expect(done).toMatchObject({ amountPaid: 60000, status: "PAID" });
    expect(done.payments.map((p) => [p.method, p.amount]).sort()).toEqual([["CARD", 20000], ["CARD", 40000]]);
    expect(new Set(done.payments.map((p) => p.receiptNumber)).size).toBe(2);
    expect(await db.auditLog.count({ where: { action: "payment.settled" } })).toBe(2);
  });

  it("refuses another student's invoice, too much and too little", async () => {
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    await expect(startOnlinePayment(w.studentB.id, { invoiceId: bill.id })).rejects.toThrow("nothing to pay");
    await expect(startOnlinePayment(w.studentA.id, { invoiceId: bill.id, amount: 60001 })).rejects.toThrow("more than");
    await expect(startOnlinePayment(w.studentA.id, { invoiceId: bill.id, amount: 50 })).rejects.toThrow("too small");
    expect(await db.paymentTransaction.count()).toBe(0);
  });

  it("keeps one payment page open per invoice, so it cannot be paid twice from two tabs", async () => {
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    const first = await startOnlinePayment(w.studentA.id, { invoiceId: bill.id });
    const second = await startOnlinePayment(w.studentA.id, { invoiceId: bill.id });
    expect(await reportSandboxOutcome(ref(first), "succeeded")).toBe(false);
    expect(await reportSandboxOutcome(ref(second), "succeeded")).toBe(true);
    expect((await read(bill.id)).payments).toHaveLength(1);
  });

  it("marks a declined card as failed without recording money", async () => {
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    const url = await startOnlinePayment(w.studentA.id, { invoiceId: bill.id });
    await reportSandboxOutcome(ref(url), "failed");
    const after = await read(bill.id);
    expect(after).toMatchObject({ amountPaid: 0, status: "FAILED" });
    expect(after.payments).toHaveLength(0);
    expect(after.transactions[0].status).toBe("FAILED");
    expect(await db.notification.count({ where: { studentId: w.studentA.id, type: "payment.failed", channel: "IN_APP" } })).toBe(1);
  });

  it("takes a security deposit online", async () => {
    const application = await approvedApplication(w.studentA.id, w.propertyA.id);
    await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, ...term(), depositAmount: 50000 });
    const deposit = await db.deposit.findFirstOrThrow({ where: { studentId: w.studentA.id } });
    // Not asked for while the agreement is still a draft.
    await expect(startOnlinePayment(w.studentA.id, { depositId: deposit.id })).rejects.toThrow("nothing to pay");
    await sendContract(w.managerA, (await db.contract.findFirstOrThrow({ where: { studentId: w.studentA.id } })).id);
    const url = await startOnlinePayment(w.studentA.id, { depositId: deposit.id });
    await reportSandboxOutcome(ref(url), "succeeded");
    expect(await db.deposit.findUniqueOrThrow({ where: { id: deposit.id } })).toMatchObject({ amountPaid: 50000, status: "HELD" });
    expect(await db.auditLog.count({ where: { action: "deposit.received" } })).toBe(1);
    await expect(startOnlinePayment(w.studentA.id, { depositId: deposit.id })).rejects.toThrow("nothing to pay");
  });
});

// Signed exactly as Stripe signs them. No request leaves this computer.
const WEBHOOK_SECRET = "whsec_test_secret";
const event = (type: string, object: Record<string, unknown>, id = `evt_${randomUUID()}`) => JSON.stringify({ id, object: "event", type, data: { object } });
const signed = (payload: string, secret = WEBHOOK_SECRET) => new Headers({ "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload, secret }) });
const deliver = (payload: string) => handlePaymentWebhook(payload, signed(payload));

describe("Stripe reports", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_real_key");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  });

  async function waiting(amount = 60000) {
    const bill = await invoice(w.studentA.id, w.propertyA.id, amount);
    const transaction = await db.paymentTransaction.create({ data: { invoiceId: bill.id, provider: "STRIPE", providerRef: `cs_test_${randomUUID()}`, status: "PENDING", amount, currency: "EUR" } });
    return { bill, transaction };
  }
  const paidSession = (providerRef: string) => ({ id: providerRef, object: "checkout.session", payment_status: "paid" });

  it("rejects a report that is not signed with the webhook secret", async () => {
    const { bill, transaction } = await waiting();
    const payload = event("checkout.session.completed", paidSession(transaction.providerRef));
    await expect(handlePaymentWebhook(payload, signed(payload, "whsec_someone_else"))).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(handlePaymentWebhook(payload, new Headers())).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(handlePaymentWebhook(payload.replace("paid", "PAID"), signed(payload))).rejects.toBeInstanceOf(WebhookSignatureError);
    expect((await read(bill.id)).amountPaid).toBe(0);
  });

  it("settles once, however many times the same report arrives", async () => {
    const { bill, transaction } = await waiting();
    const payload = event("checkout.session.completed", paidSession(transaction.providerRef), "evt_same");
    expect(await deliver(payload)).toEqual({ processed: true });
    expect(await deliver(payload)).toEqual({ duplicate: true });
    // A second event about the same session must not pay it again either.
    await deliver(event("checkout.session.async_payment_succeeded", paidSession(transaction.providerRef)));
    expect(await read(bill.id)).toMatchObject({ amountPaid: 60000, status: "PAID" });
    expect((await read(bill.id)).payments).toHaveLength(1);
  });

  it("writes in a refund made in Stripe's dashboard, once", async () => {
    const { bill, transaction } = await waiting();
    await deliver(event("checkout.session.completed", paidSession(transaction.providerRef)));
    const charge = (refunded: number) => ({ object: "charge", metadata: { transactionId: transaction.id }, amount_refunded: refunded });
    await deliver(event("charge.refunded", charge(10000)));
    await deliver(event("charge.refunded", charge(10000)));
    expect((await read(bill.id)).payments[0]).toMatchObject({ refundedAmount: 10000, status: "COMPLETED" });
    await deliver(event("charge.refunded", charge(60000)));
    const after = await read(bill.id);
    expect(after.payments[0]).toMatchObject({ refundedAmount: 60000, status: "REFUNDED" });
    expect(after).toMatchObject({ amountPaid: 0, status: "REFUNDED" });
    await expect(startOnlinePayment(w.studentA.id, { invoiceId: bill.id })).rejects.toThrow("nothing to pay");
    expect(after.transactions.filter((t) => t.type === "REFUND").map((t) => t.amount).sort()).toEqual([10000, 50000]);
  });

  it("tells staff about a disputed payment", async () => {
    const { transaction } = await waiting();
    await deliver(event("checkout.session.completed", paidSession(transaction.providerRef)));
    await deliver(event("charge.dispute.created", { object: "dispute", reason: "product_not_received", payment_intent: { id: "pi_1", metadata: { transactionId: transaction.id } } }));
    expect(await db.notification.count({ where: { userId: w.managerA.userId, type: "payment.review" } })).toBeGreaterThan(0);
    expect(await db.notification.count({ where: { userId: w.managerB.userId, type: "payment.review" } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "payment.disputed" } })).toBe(1);
  });

  it("will not take real money until the account owner has approved live payments", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_not_a_real_key");
    expect(await onlinePaymentsAvailable()).toBe(false);
    await expect(getPaymentGateway().createCheckout({ transactionId: "t", description: "Rent", amount: 100, currency: "EUR", customerEmail: "a@test.local" })).rejects.toThrow("not available");
    const bill = await invoice(w.studentA.id, w.propertyA.id);
    await expect(startOnlinePayment(w.studentA.id, { invoiceId: bill.id })).rejects.toThrow("not available");
    vi.stubEnv("STRIPE_LIVE_APPROVED", "true");
    expect(await onlinePaymentsAvailable()).toBe(true);
  });

  it("keeps refunds started here from being recorded twice when Stripe reports them back", async () => {
    const { bill, transaction } = await waiting();
    await deliver(event("checkout.session.completed", paidSession(transaction.providerRef)));
    const payment = (await read(bill.id)).payments[0];
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    // The provider call is replaced by the test gateway; the bookkeeping is the same.
    await db.paymentTransaction.update({ where: { id: transaction.id }, data: { provider: "SANDBOX" } });
    await refundPayment(w.admin, payment.id, 5000);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_real_key");
    await deliver(event("charge.refunded", { object: "charge", metadata: { transactionId: transaction.id }, amount_refunded: 5000 }));
    const after = await read(bill.id);
    expect(after).toMatchObject({ amountPaid: 55000, status: "PARTIALLY_PAID" });
    expect(after.payments[0].refundedAmount).toBe(5000);
    expect(after.transactions.filter((t) => t.type === "REFUND")).toHaveLength(1);
  });
});
