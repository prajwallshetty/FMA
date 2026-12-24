import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError } from "@/lib/errors";
import { formatDate, formatMoney, todayIn } from "@/lib/format";
import { getPaymentGateway, livePaymentsBlocked, type PaymentEvent } from "@/lib/integrations/payments";
import { sandboxAllowed } from "@/lib/env";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";
import { beginWebhook, finishWebhook } from "@/lib/webhooks";
import { notify, notifyManagers, propertyManagers } from "@/modules/notifications/service";
import { recordRefund, settleTransaction } from "./service";
import { computeInvoiceStatus, netPaid, outstanding } from "./status";
import type { TransactionProvider } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/** A deposit is asked for only while its agreement is out for signature or signed. */
const PAYABLE_DEPOSIT = {
  status: "PENDING",
  agreement: { allocation: { status: { in: ["RESERVED", "ACTIVE"] } }, contracts: { some: { status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED", "SIGNED"] } } } },
} satisfies Prisma.DepositWhereInput;

/** What this student can pay by card right now. */
export async function payableItems(studentId: string) {
  const [invoices, deposits] = await Promise.all([
    db.invoice.findMany({ where: { studentId, status: { notIn: ["PAID", "REFUNDED"] } }, orderBy: { dueDate: "asc" } }),
    db.deposit.findMany({ where: { studentId, ...PAYABLE_DEPOSIT }, include: { property: { select: { name: true } } } }),
  ]);
  return [
    ...invoices.map((i) => ({ id: i.id, kind: "invoiceId" as const, label: i.number, detail: `${i.description} · due ${formatDate(i.dueDate)}`, owed: outstanding(i), currency: i.currency })),
    ...deposits.map((d) => ({ id: d.id, kind: "depositId" as const, label: "Security deposit", detail: d.property.name, owed: outstanding(d), currency: d.currency })),
  ].filter((item) => item.owed > 0);
}

/** The smallest amount a card provider accepts, in cents. */
export const MIN_ONLINE_AMOUNT = 100;

/** Whether students are offered card payment: switched on by an admin, and a provider that can take it. */
export async function onlinePaymentsAvailable() {
  const gateway = getPaymentGateway();
  if (!(await getSettings()).onlinePayments) return false;
  return gateway.key === "STRIPE" ? !livePaymentsBlocked() : sandboxAllowed();
}

export async function startOnlinePayment(studentId: string, target: { invoiceId?: string; depositId?: string; amount?: number }) {
  if (!(await onlinePaymentsAvailable())) throw new DomainError("Online payments are not available right now.");
  const student = await db.student.findUniqueOrThrow({ where: { id: studentId }, select: { email: true } });

  let owed: number, currency: string, description: string;
  if (target.invoiceId) {
    // Looked up together with the owner, so one student can never pay into another's record by accident.
    const invoice = await db.invoice.findFirst({ where: { id: target.invoiceId, studentId, status: { notIn: ["PAID", "REFUNDED"] } } });
    if (!invoice) throw new DomainError("There is nothing to pay on this invoice.");
    [owed, currency, description] = [outstanding(invoice), invoice.currency, `Invoice ${invoice.number}`];
  } else {
    const deposit = await db.deposit.findFirst({ where: { id: target.depositId ?? "", studentId, ...PAYABLE_DEPOSIT }, include: { property: { select: { name: true } } } });
    if (!deposit) throw new DomainError("There is nothing to pay on this deposit.");
    [owed, currency, description] = [outstanding(deposit), deposit.currency, `Security deposit, ${deposit.property.name}`];
  }
  const amount = target.amount ?? owed;
  if (owed <= 0) throw new DomainError("This is already paid.");
  if (amount > owed) throw new DomainError("That is more than what is owed.", { amount: `At most ${formatMoney(owed, currency)}.` });
  if (amount < Math.min(MIN_ONLINE_AMOUNT, owed)) throw new DomainError("That amount is too small.", { amount: `At least ${formatMoney(MIN_ONLINE_AMOUNT, currency)}.` });

  const gateway = getPaymentGateway();
  const on = target.invoiceId ? { invoiceId: target.invoiceId } : { depositId: target.depositId };
  // Only one payment page can be open at a time, or the same rent could be paid twice from two tabs.
  for (const open of await db.paymentTransaction.findMany({ where: { ...on, status: "PENDING", provider: gateway.key as TransactionProvider } })) {
    if (!open.providerRef.startsWith("starting_") && (await gateway.cancelCheckout(open.providerRef)) === "completed") {
      throw new DomainError("A payment for this has just been made. It will show here in a moment.");
    }
    await db.paymentTransaction.updateMany({ where: { id: open.id, status: "PENDING" }, data: { status: "EXPIRED" } });
  }

  const transaction = await db.paymentTransaction.create({
    data: { ...on, provider: gateway.key as TransactionProvider, providerRef: `starting_${crypto.randomUUID()}`, status: "PENDING", amount, currency },
  });
  try {
    const { providerRef, url } = await gateway.createCheckout({ transactionId: transaction.id, description, amount, currency, customerEmail: student.email });
    await db.paymentTransaction.update({ where: { id: transaction.id }, data: { providerRef } });
    return url;
  } catch (error) {
    await db.paymentTransaction.update({ where: { id: transaction.id }, data: { status: "FAILED", failureMessage: "The payment page could not be opened." } });
    logger.error("Checkout could not be created", { transactionId: transaction.id, error });
    throw new DomainError("The payment page could not be opened. Please try again shortly.");
  }
}

async function failTransaction(transactionId: string, status: "FAILED" | "EXPIRED", message?: string) {
  const transaction = await db.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { invoice: true, deposit: true } });
  const { count } = await db.paymentTransaction.updateMany({ where: { id: transactionId, status: "PENDING" }, data: { status, failureMessage: message } });
  if (count === 0 || status === "EXPIRED") return;
  const { invoice, deposit } = transaction;
  if (invoice) {
    const today = todayIn((await getSettings()).timeZone);
    await db.invoice.update({ where: { id: invoice.id }, data: { status: computeInvoiceStatus({ ...invoice, lastAttemptFailed: true }, today) } });
  }
  await notify({
    studentId: (invoice ?? deposit)!.studentId,
    type: "payment.failed",
    title: "Payment failed",
    body: `Your payment ${invoice ? `for invoice ${invoice.number}` : "of your security deposit"} did not go through. You have not been charged.`,
    dedupeKey: `payment-failed:${transactionId}`,
  });
}

/** Money returned from the provider's own dashboard is written into the records here. */
async function applyProviderRefund(transactionId: string, refundedTotal: number) {
  const transaction = await db.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { payment: true, deposit: true } });
  const payment = transaction.payment;
  if (payment) {
    const extra = Math.min(refundedTotal - payment.refundedAmount, netPaid(payment));
    // Zero when the refund was started here, which records it before asking the provider.
    if (extra > 0) await recordRefund(null, payment.id, extra);
    return;
  }
  if (transaction.deposit) {
    await tellStaff(transaction.deposit.propertyId, "A card refund was made on a deposit", `${formatMoney(refundedTotal, transaction.currency)} of a security deposit was refunded at the payment provider. Record it on the deposit.`, `deposit-refund:${transaction.id}:${refundedTotal}`);
  }
}

async function tellStaff(propertyId: string | null, title: string, body: string, dedupeKey: string) {
  await notifyManagers(propertyId, { type: "payment.review", title, body, link: "/bo/payments", dedupeKey });
}

async function flagDispute(transactionId: string, reason?: string) {
  const transaction = await db.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { invoice: true, deposit: true } });
  const what = transaction.invoice ? `invoice ${transaction.invoice.number}` : "a security deposit";
  await tellStaff((transaction.invoice ?? transaction.deposit)?.propertyId ?? null, "A card payment is disputed", `The bank has opened a dispute over ${formatMoney(transaction.amount, transaction.currency)} for ${what}${reason ? ` (${reason.replaceAll("_", " ")})` : ""}. Answer it in the payment provider's dashboard before its deadline.`, `dispute:${transaction.id}`);
  await audit("system", { action: "payment.disputed", entityType: "PaymentTransaction", entityId: transaction.id });
}

/** The only way an online payment becomes "paid": a signed report from the provider. A browser coming back proves nothing. */
export async function handlePaymentWebhook(rawBody: string, headers: Headers) {
  const gateway = getPaymentGateway();
  const event: PaymentEvent = await gateway.parseWebhook(rawBody, headers);
  const provider = gateway.key.toLowerCase();
  if (!(await beginWebhook(provider, event.eventId, event.type))) return { duplicate: true };
  try {
    if (event.outcome === "ignored") {
      await finishWebhook(provider, event.eventId, "IGNORED");
      return { ignored: true };
    }
    const transaction = await db.paymentTransaction.findFirst({
      where: event.transactionId ? { id: event.transactionId } : { provider: gateway.key as TransactionProvider, providerRef: event.providerRef },
    });
    if (!transaction) {
      await finishWebhook(provider, event.eventId, "IGNORED", "No matching transaction");
      return { ignored: true };
    }
    if (event.outcome === "succeeded") await settleTransaction(transaction.id);
    else if (event.outcome === "refunded") await applyProviderRefund(transaction.id, event.refundedTotal ?? 0);
    else if (event.outcome === "disputed") await flagDispute(transaction.id, event.message);
    else await failTransaction(transaction.id, event.outcome === "expired" ? "EXPIRED" : "FAILED", event.message);
    await finishWebhook(provider, event.eventId, "PROCESSED");
    return { processed: true };
  } catch (error) {
    await finishWebhook(provider, event.eventId, "FAILED", error instanceof Error ? error.message : "Unknown error");
    throw error;
  }
}

/**
 * Compares what the provider says was paid with what is recorded here, and
 * settles any payment whose report never arrived. The provider's own list is
 * as good a confirmation as its webhook.
 */
export async function reconcilePayments(now = new Date(), days = 7) {
  const gateway = getPaymentGateway();
  if (gateway.key !== "STRIPE") return { checked: 0, settled: 0, unknown: 0 };
  const paid = await gateway.listPaid(new Date(now.getTime() - days * 86_400_000));
  let settled = 0;
  const unknown: string[] = [];
  for (const session of paid) {
    const transaction = await db.paymentTransaction.findUnique({ where: { provider_providerRef: { provider: "STRIPE", providerRef: session.providerRef } } });
    if (!transaction || transaction.amount !== session.amount) unknown.push(session.providerRef);
    else if (transaction.status !== "SUCCEEDED") {
      await settleTransaction(transaction.id);
      settled++;
    }
  }
  if (unknown.length > 0) {
    const admins = await propertyManagers(null);
    await notify(admins.map((userId) => ({ userId, type: "payment.unmatched", title: "Card payments that do not match", body: `${unknown.length} payments at the provider have no matching record here: ${unknown.slice(0, 5).join(", ")}. Check them in the provider's dashboard.`, dedupeKey: `unmatched:${unknown.sort().join(",").slice(0, 200)}` })));
  }
  return { checked: paid.length, settled, unknown: unknown.length };
}
