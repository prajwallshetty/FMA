import "server-only";
import { audit } from "@/lib/audit";
import { randomUUID } from "node:crypto";
import { db, type Tx } from "@/lib/database/client";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatDateTime, formatMoney, isoDate, titleCase, todayIn } from "@/lib/format";
import { datevCsv, getAccounting } from "@/lib/integrations/accounting";
import { emitEvent } from "@/lib/integrations/automation";
import { getPaymentGateway } from "@/lib/integrations/payments";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { invoiceScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { renderReceipt } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { beginWebhook, finishWebhook } from "@/lib/webhooks";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { nextNumber } from "./numbering";
import { billingPeriods, computeInvoiceStatus, dueDateFor, outstanding } from "./status";
import { sha256 } from "@/lib/auth/crypto";
import { InvoiceStatus, PaymentMethod, type TransactionProvider } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const invoiceInclude = {
  student: { include: { user: { select: { name: true, email: true } } } },
  property: { select: { id: true, name: true } },
} satisfies Prisma.InvoiceInclude;

const businessToday = async () => todayIn((await getSettings()).timeZone);

// ------------------------------------------------------------------ Reads

export async function listInvoices(actor: Actor, params: ListParams) {
  assertCan(actor, "rent.read");
  const status = enumFilter(params.filter("status"), InvoiceStatus);
  const propertyId = params.filter("property");
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      invoiceScope(actor),
      status ? { status } : {},
      propertyId ? { propertyId } : {},
      params.q ? { OR: [{ number: contains(params.q) }, { student: { user: { name: contains(params.q) } } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.invoice.findMany({
      where,
      include: invoiceInclude,
      orderBy: params.sort === "amount" ? { amount: params.dir } : params.sort === "number" ? { number: params.dir } : { dueDate: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.invoice.count({ where }),
  ]);
  return { rows, total };
}

/** Money totals for the rent overview tiles. Scoped exactly like the list. */
export async function rentSummary(actor: Actor) {
  assertCan(actor, "rent.read");
  const settings = await getSettings();
  const today = todayIn(settings.timeZone);
  const scope = invoiceScope(actor);
  const [unpaid, collected, dueSoon] = await Promise.all([
    db.invoice.findMany({
      where: { AND: [scope, { status: { in: [InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE, InvoiceStatus.FAILED] } }] },
      select: { amount: true, amountPaid: true, status: true },
    }),
    db.payment.findMany({ where: { status: "COMPLETED", paidAt: { gte: addDays(today, -30) }, invoice: scope }, select: { amount: true } }),
    db.invoice.count({ where: { AND: [scope, { status: { in: [InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID] }, dueDate: { gte: today, lt: addDays(today, 8) } }] } }),
  ]);
  const overdueInvoices = unpaid.filter((i) => i.status === InvoiceStatus.OVERDUE);
  return {
    currency: settings.currency,
    outstanding: unpaid.reduce((sum, i) => sum + outstanding(i), 0),
    overdue: overdueInvoices.reduce((sum, i) => sum + outstanding(i), 0),
    overdueCount: overdueInvoices.length,
    collected30: collected.reduce((sum, p) => sum + p.amount, 0),
    dueSoon,
  };
}

export async function getInvoice(actor: Actor, id: string) {
  assertCan(actor, "rent.read");
  const invoice = await db.invoice.findFirst({
    where: { AND: [{ id }, invoiceScope(actor)] },
    include: {
      ...invoiceInclude,
      payments: { orderBy: { paidAt: "desc" }, include: { recordedBy: { select: { name: true } } } },
      transactions: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!invoice) throw new NotFoundError();
  return invoice;
}

export async function listPayments(actor: Actor, params: ListParams) {
  assertCan(actor, "rent.read");
  const propertyId = params.filter("property");
  const where: Prisma.PaymentWhereInput = {
    invoice: { AND: [invoiceScope(actor), propertyId ? { propertyId } : {}] },
    ...(params.q ? { OR: [{ receiptNumber: contains(params.q) }, { invoice: { number: contains(params.q) } }, { student: { user: { name: contains(params.q) } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.payment.findMany({
      where,
      include: { invoice: { select: { id: true, number: true, currency: true, property: { select: { name: true } } } }, student: { include: { user: { select: { name: true } } } } },
      orderBy: params.sort === "amount" ? { amount: params.dir } : { paidAt: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.payment.count({ where }),
  ]);
  return { rows, total };
}

export async function listSchedules(actor: Actor, params: ListParams) {
  assertCan(actor, "rent.read");
  const where: Prisma.RentScheduleWhereInput = {
    agreement: { property: propertyScope(actor) },
    ...(params.q ? { student: { user: { name: contains(params.q) } } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.rentSchedule.findMany({
      where,
      include: { student: { include: { user: { select: { name: true } } } }, agreement: { include: { property: { select: { name: true } } } } },
      orderBy: { startDate: "desc" },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.rentSchedule.count({ where }),
  ]);
  return { rows, total };
}

export async function updateSchedule(actor: Actor, id: string, input: { monthlyAmount: number; dueDay: number }) {
  assertCan(actor, "rent.write");
  const schedule = await db.rentSchedule.findFirst({ where: { id, agreement: { property: propertyScope(actor) } } });
  if (!schedule) throw new NotFoundError();
  await db.rentSchedule.update({ where: { id }, data: input });
  await audit(actor, { action: "rent_schedule.updated", entityType: "RentSchedule", entityId: id, metadata: input });
}

// ------------------------------------------------------------------ Invoicing

// Idempotent: the unique (rentScheduleId, periodStart) index means a retry or a
// concurrent run cannot produce a second invoice for a month.
export async function generateInvoices(today: Date, options: { scheduleId?: string; propertyWhere?: Prisma.PropertyWhereInput } = {}) {
  const settings = await getSettings();
  const horizon = addDays(today, settings.invoiceLeadDays);
  const schedules = await db.rentSchedule.findMany({
    where: {
      isActive: true,
      startDate: { lte: horizon },
      ...(options.scheduleId ? { id: options.scheduleId } : {}),
      ...(options.propertyWhere ? { agreement: { property: options.propertyWhere } } : {}),
    },
    include: {
      agreement: { include: { property: { select: { id: true, name: true } } } },
      student: { select: { userId: true } },
      invoices: { select: { periodStart: true } },
    },
  });
  const created: string[] = [];
  for (const schedule of schedules) {
    const existing = new Set(schedule.invoices.map((i) => isoDate(i.periodStart!)));
    for (const period of billingPeriods(schedule.startDate, schedule.endDate)) {
      if (period.periodStart > horizon || existing.has(isoDate(period.periodStart))) continue;
      const number = await nextNumber("invoice");
      const dueDate = dueDateFor(period.periodStart, schedule.dueDay, schedule.startDate);
      const { count } = await db.invoice.createMany({
        data: [
          {
            number,
            studentId: schedule.studentId,
            propertyId: schedule.agreement.propertyId,
            rentScheduleId: schedule.id,
            description: `Rent ${new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(period.periodStart)} - ${schedule.agreement.property.name}`,
            periodStart: period.periodStart,
            periodEnd: period.periodEnd,
            issueDate: today,
            dueDate,
            amount: schedule.monthlyAmount,
            currency: schedule.currency,
            status: dueDate < today ? "OVERDUE" : "PENDING",
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) continue;
      created.push(number);
      await notify({
        userId: schedule.student.userId,
        type: "invoice.created",
        title: `Rent invoice ${number}`,
        body: `Your rent of ${formatMoney(schedule.monthlyAmount, schedule.currency)} is due on ${formatDate(dueDate)}.`,
        link: "/student/payments",
        dedupeKey: `invoice:${schedule.id}:${isoDate(period.periodStart)}`,
      });
    }
  }
  return { created: created.length };
}

export async function runInvoiceGeneration(actor: Actor) {
  assertCan(actor, "rent.write");
  const result = await generateInvoices(await businessToday(), { propertyWhere: propertyScope(actor) });
  await audit(actor, { action: "invoices.generated", entityType: "Invoice", metadata: result });
  return result;
}

// Overdue workflow: marks past-due invoices and sends each reminder threshold once.
export async function processOverdue(today: Date) {
  const settings = await getSettings();
  const marked = await db.invoice.updateMany({
    where: { status: { in: ["PENDING", "PARTIALLY_PAID", "FAILED"] }, dueDate: { lt: today } },
    data: { status: "OVERDUE" },
  });
  const overdue = await db.invoice.findMany({ where: { status: "OVERDUE" }, include: { student: { select: { userId: true } } } });
  const thresholds = [...settings.reminderDays].sort((a, b) => b - a);
  for (const invoice of overdue) {
    const days = Math.floor((today.getTime() - invoice.dueDate.getTime()) / 86_400_000);
    const threshold = thresholds.find((t) => days >= t);
    if (threshold === undefined) continue;
    await notify({
      userId: invoice.student.userId,
      type: "invoice.overdue",
      title: `Rent overdue: ${invoice.number}`,
      body: `${formatMoney(outstanding(invoice), invoice.currency)} was due on ${formatDate(invoice.dueDate)}. Please pay as soon as you can.`,
      link: `/student/payments/${invoice.id}`,
      dedupeKey: `overdue:${invoice.id}:${threshold}`,
      // WhatsApp overdue reminders come from the configurable reminder rules.
      skipWhatsApp: true,
    });
  }
  return { marked: marked.count, overdue: overdue.length };
}

export async function sendReminders(actor: Actor, ids: string[]) {
  assertCan(actor, "rent.write");
  const invoices = await db.invoice.findMany({
    where: { AND: [{ id: { in: ids } }, invoiceScope(actor), { status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }] },
    include: { student: { select: { userId: true } } },
  });
  const day = isoDate(new Date());
  await notify(
    invoices.map((invoice) => ({
      userId: invoice.student.userId,
      type: "invoice.reminder",
      title: `Rent reminder: ${invoice.number}`,
      body: `${formatMoney(outstanding(invoice), invoice.currency)} is outstanding, due ${formatDate(invoice.dueDate)}.`,
      link: `/student/payments/${invoice.id}`,
      dedupeKey: `reminder:${invoice.id}:${day}`,
    })),
  );
  return invoices.length;
}

// ------------------------------------------------------------------ Settlement

type Settlement = {
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  paidAt: Date;
  transactionId?: string;
  reference?: string;
  recordedById?: string;
};

// All balance changes pass through this function, inside a transaction, with
// the invoice row locked so concurrent settlements serialize.
async function applyPayment(tx: Tx, settlement: Settlement, receiptNumber: string, today: Date) {
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${settlement.invoiceId} FOR UPDATE`;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: settlement.invoiceId } });
  // Money already taken by a provider is always recorded. The cap keeps the
  // invoice balance valid; the excess is flagged for a manual refund.
  const applied = Math.min(settlement.amount, outstanding(invoice));
  const payment = await tx.payment.create({
    data: {
      invoiceId: invoice.id,
      studentId: invoice.studentId,
      transactionId: settlement.transactionId,
      amount: settlement.amount,
      currency: invoice.currency,
      method: settlement.method,
      paidAt: settlement.paidAt,
      receiptNumber,
      reference: settlement.reference,
      recordedById: settlement.recordedById,
    },
  });
  const amountPaid = invoice.amountPaid + applied;
  await tx.invoice.update({
    where: { id: invoice.id },
    data: { amountPaid, status: computeInvoiceStatus({ amount: invoice.amount, amountPaid, dueDate: invoice.dueDate }, today) },
  });
  return { payment, invoice, excess: settlement.amount - applied };
}

export async function issueReceipt(paymentId: string) {
  const existing = await db.document.findFirst({ where: { paymentId, category: "PAYMENT_RECEIPT" } });
  if (existing) return existing;
  const payment = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { invoice: { include: { property: { select: { id: true, name: true } } } }, student: { include: { user: { select: { name: true, id: true } } } } },
  });
  const settings = await getSettings();
  const pdf = await renderReceipt({
    organization: settings.organizationName,
    receiptNumber: payment.receiptNumber,
    invoiceNumber: payment.invoice.number,
    student: payment.student.user.name,
    property: payment.invoice.property.name,
    description: payment.invoice.description,
    amount: formatMoney(payment.amount, payment.currency),
    method: titleCase(payment.method),
    paidAt: formatDateTime(payment.paidAt, settings.timeZone),
    outstanding: formatMoney(outstanding(payment.invoice), payment.currency),
  });
  const storageKey = `receipts/${payment.receiptNumber}.pdf`;
  await getStorage().put(storageKey, pdf, "application/pdf");
  return db.document.create({
    data: {
      title: `Receipt ${payment.receiptNumber}`,
      category: "PAYMENT_RECEIPT",
      studentId: payment.studentId,
      propertyId: payment.invoice.propertyId,
      invoiceId: payment.invoiceId,
      paymentId,
      versions: {
        create: {
          version: 1,
          storageKey,
          fileName: `${payment.receiptNumber}.pdf`,
          mimeType: "application/pdf",
          sizeBytes: pdf.length,
          sha256: sha256(pdf),
        },
      },
    },
  });
}

async function afterSettlement(paymentId: string, invoiceNumber: string, excess: number) {
  await issueReceipt(paymentId);
  const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { student: { select: { userId: true } }, invoice: { select: { id: true, propertyId: true } } } });
  await notify({
    userId: payment.student.userId,
    type: "payment.received",
    title: "Payment received",
    body: `We received ${formatMoney(payment.amount, payment.currency)} for invoice ${invoiceNumber}. Your receipt is ready.`,
    link: `/student/payments/${payment.invoiceId}`,
    dedupeKey: `payment:${paymentId}`,
  });
  if (excess > 0) {
    logger.error("Overpayment needs manual refund", { paymentId, excess });
    await notifyManagers(payment.invoice.propertyId, {
      type: "payment.overpaid",
      title: "Overpayment needs review",
      body: `Invoice ${invoiceNumber} was overpaid by ${formatMoney(excess, payment.currency)}. Please arrange a refund.`,
      link: `/bo/payments`,
      dedupeKey: `overpaid:${paymentId}`,
    });
  }
  await emitEvent("payment.received", { paymentId, amount: payment.amount, currency: payment.currency });
}

export async function recordManualPayment(
  actor: Actor,
  input: { invoiceId: string; amount: number; method: PaymentMethod; reference?: string; paidAt: Date },
) {
  assertCan(actor, "rent.write");
  if (input.method === PaymentMethod.CARD) throw new DomainError("Card payments are recorded automatically by the payment provider.");
  const invoice = await getInvoice(actor, input.invoiceId);
  if (input.amount <= 0) throw new DomainError("Enter an amount above zero.", { amount: "Enter an amount above zero." });
  if (input.amount > outstanding(invoice)) {
    throw new DomainError("That is more than the outstanding balance.", { amount: `Outstanding: ${formatMoney(outstanding(invoice), invoice.currency)}.` });
  }
  const today = await businessToday();
  const receiptNumber = await nextNumber("receipt");
  const { payment } = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${input.invoiceId} FOR UPDATE`;
    const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: input.invoiceId } });
    if (input.amount > outstanding(fresh)) throw new ConflictError("The balance has changed. Refresh and try again.");
    const transaction = await tx.paymentTransaction.create({
      data: {
        invoiceId: input.invoiceId,
        provider: "MANUAL",
        providerRef: `manual_${randomUUID()}`,
        status: "SUCCEEDED",
        amount: input.amount,
        currency: fresh.currency,
        initiatedById: actor.userId,
      },
    });
    const result = await applyPayment(
      tx,
      { invoiceId: input.invoiceId, amount: input.amount, method: input.method, paidAt: input.paidAt, reference: input.reference, recordedById: actor.userId, transactionId: transaction.id },
      receiptNumber,
      today,
    );
    await audit(actor, { action: "payment.recorded", entityType: "Payment", entityId: result.payment.id, metadata: { amount: input.amount, method: input.method } }, tx);
    return result;
  });
  await afterSettlement(payment.id, invoice.number, 0);
  return payment;
}

export async function startCheckout(actor: Actor, input: { invoiceId: string; amount: number }) {
  assertCan(actor, "payments.pay");
  const invoice = await db.invoice.findFirst({ where: { id: input.invoiceId, studentId: actor.studentId ?? "__none__" } });
  if (!invoice) throw new NotFoundError();
  const balance = outstanding(invoice);
  if (balance === 0) throw new ConflictError("This invoice is already paid.");
  if (input.amount <= 0 || input.amount > balance) {
    throw new DomainError("Enter an amount up to the outstanding balance.", { amount: `Up to ${formatMoney(balance, invoice.currency)}.` });
  }
  const gateway = getPaymentGateway();
  const transactionId = randomUUID();
  const { providerRef, url } = await gateway.createCheckout({
    transactionId,
    invoiceId: invoice.id,
    description: invoice.description,
    amount: input.amount,
    currency: invoice.currency,
    customerEmail: actor.email,
  });
  await db.paymentTransaction.create({
    data: {
      id: transactionId,
      invoiceId: invoice.id,
      provider: gateway.key as TransactionProvider,
      providerRef,
      amount: input.amount,
      currency: invoice.currency,
      initiatedById: actor.userId,
    },
  });
  return { url };
}

// Only this function, called from the signature-verified webhook route, marks
// an online payment successful. The success redirect only displays state.
export async function handlePaymentWebhook(rawBody: string, headers: Headers) {
  const gateway = getPaymentGateway();
  const event = await gateway.parseWebhook(rawBody, headers);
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
    else await failTransaction(transaction.id, event.outcome === "expired" ? "EXPIRED" : "FAILED", event.message);
    await finishWebhook(provider, event.eventId, "PROCESSED");
    return { processed: true };
  } catch (error) {
    await finishWebhook(provider, event.eventId, "FAILED", error instanceof Error ? error.message : "Unknown error");
    throw error;
  }
}

async function settleTransaction(transactionId: string) {
  const today = await businessToday();
  const receiptNumber = await nextNumber("receipt");
  const result = await db.$transaction(async (tx) => {
    // The status change is the idempotency gate. Payment.transactionId is unique as a second guard.
    const { count } = await tx.paymentTransaction.updateMany({
      where: { id: transactionId, status: { not: "SUCCEEDED" } },
      data: { status: "SUCCEEDED", failureMessage: null },
    });
    if (count === 0) return null;
    const transaction = await tx.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId } });
    const settled = await applyPayment(
      tx,
      { invoiceId: transaction.invoiceId, amount: transaction.amount, method: PaymentMethod.CARD, paidAt: new Date(), transactionId, reference: transaction.providerRef },
      receiptNumber,
      today,
    );
    await audit("system", { action: "payment.settled", entityType: "Payment", entityId: settled.payment.id, metadata: { amount: transaction.amount } }, tx);
    return settled;
  });
  if (result) await afterSettlement(result.payment.id, result.invoice.number, result.excess);
}

async function failTransaction(transactionId: string, status: "FAILED" | "EXPIRED", message?: string) {
  const today = await businessToday();
  const transaction = await db.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId }, include: { invoice: { include: { student: { select: { userId: true } } } } } });
  const { count } = await db.paymentTransaction.updateMany({ where: { id: transactionId, status: "PENDING" }, data: { status, failureMessage: message } });
  if (count === 0 || status === "EXPIRED") return;
  const { invoice } = transaction;
  await db.invoice.update({
    where: { id: invoice.id },
    data: { status: computeInvoiceStatus({ ...invoice, lastAttemptFailed: true }, today) },
  });
  await notify({
    userId: invoice.student.userId,
    type: "payment.failed",
    title: "Payment failed",
    body: `Your payment for invoice ${invoice.number} did not go through. You have not been charged. Please try again.`,
    link: `/student/payments/${invoice.id}`,
    dedupeKey: `payment-failed:${transactionId}`,
  });
}

export async function refundPayment(actor: Actor, paymentId: string) {
  assertCan(actor, "payments.refund");
  const payment = await db.payment.findFirst({ where: { id: paymentId, invoice: invoiceScope(actor) }, include: { transaction: true, invoice: true, student: { select: { userId: true } } } });
  if (!payment) throw new NotFoundError();
  // Claiming first means a double click cannot refund twice at the provider.
  const claim = await db.payment.updateMany({ where: { id: paymentId, status: "COMPLETED" }, data: { status: "REFUNDED", refundedAt: new Date() } });
  if (claim.count === 0) throw new ConflictError("This payment has already been refunded.");
  const provider = payment.transaction?.provider;
  if (provider === "STRIPE" || provider === "SANDBOX") {
    try {
      await getPaymentGateway().refund(payment.transaction!.providerRef, payment.amount);
    } catch (error) {
      await db.payment.update({ where: { id: paymentId }, data: { status: "COMPLETED", refundedAt: null } });
      logger.error("Refund failed", { paymentId, error });
      throw new DomainError("The payment provider could not process the refund. Nothing has changed.");
    }
  }
  const today = await businessToday();
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${payment.invoiceId} FOR UPDATE`;
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoiceId } });
    const amountPaid = Math.max(invoice.amountPaid - payment.amount, 0);
    await tx.paymentTransaction.create({
      data: {
        invoiceId: invoice.id,
        provider: provider ?? "MANUAL",
        type: "REFUND",
        providerRef: `refund_${paymentId}`,
        status: "SUCCEEDED",
        amount: payment.amount,
        currency: payment.currency,
        initiatedById: actor.userId,
      },
    });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { amountPaid, status: computeInvoiceStatus({ amount: invoice.amount, amountPaid, dueDate: invoice.dueDate, hasRefund: true }, today) },
    });
    await audit(actor, { action: "payment.refunded", entityType: "Payment", entityId: paymentId, metadata: { amount: payment.amount } }, tx);
  });
  await notify({
    userId: payment.student.userId,
    type: "payment.refunded",
    title: "Payment refunded",
    body: `${formatMoney(payment.amount, payment.currency)} for invoice ${payment.invoice.number} has been refunded.`,
    link: `/student/payments/${payment.invoiceId}`,
    dedupeKey: `refund:${paymentId}`,
  });
}

// ------------------------------------------------------------------ Student and accounting

export async function studentFinancials(actor: Actor) {
  if (!actor.studentId) throw new ForbiddenError();
  const [open, next] = await Promise.all([
    db.invoice.findMany({ where: { studentId: actor.studentId, status: { notIn: ["PAID", "REFUNDED"] } } }),
    db.invoice.findFirst({ where: { studentId: actor.studentId, status: { notIn: ["PAID", "REFUNDED"] } }, orderBy: { dueDate: "asc" } }),
  ]);
  return { outstanding: open.reduce((sum, i) => sum + outstanding(i), 0), next };
}

export async function receiptDocumentFor(actor: Actor, paymentId: string) {
  const payment = await db.payment.findFirst({ where: { id: paymentId, invoice: invoiceScope(actor) } });
  if (!payment) throw new NotFoundError();
  return issueReceipt(paymentId);
}

export async function studentScopeInvoices(actor: Actor) {
  return db.invoice.count({ where: { student: studentScope(actor) } });
}

export async function syncAccounting(actor: Actor) {
  assertCan(actor, "settings.manage");
  const provider = getAccounting();
  const [invoices, payments] = await Promise.all([
    db.invoice.findMany({ where: { accountingSyncedAt: null }, include: { student: { include: { user: { select: { name: true } } } } }, take: 100 }),
    db.payment.findMany({ where: { accountingSyncedAt: null, status: "COMPLETED" }, include: { invoice: { select: { number: true } } }, take: 100 }),
  ]);
  await provider.sync(
    invoices.map((i) => ({ number: i.number, contact: i.student.user.name, description: i.description, amount: i.amount, currency: i.currency, issueDate: i.issueDate, dueDate: i.dueDate })),
    payments.map((p) => ({ receiptNumber: p.receiptNumber, invoiceNumber: p.invoice.number, amount: p.amount, currency: p.currency, paidAt: p.paidAt })),
  );
  if (provider.pushes) {
    const now = new Date();
    await db.$transaction([
      db.invoice.updateMany({ where: { id: { in: invoices.map((i) => i.id) } }, data: { accountingSyncedAt: now } }),
      db.payment.updateMany({ where: { id: { in: payments.map((p) => p.id) } }, data: { accountingSyncedAt: now } }),
    ]);
  }
  await audit(actor, { action: "accounting.synced", entityType: "Invoice", metadata: { provider: provider.key, invoices: invoices.length, payments: payments.length } });
  return { invoices: invoices.length, payments: payments.length, provider: provider.key };
}

export async function datevExport(actor: Actor, from: Date, to: Date) {
  assertCan(actor, "settings.manage");
  const payments = await db.payment.findMany({
    where: { status: "COMPLETED", paidAt: { gte: from, lt: to } },
    include: { invoice: { select: { number: true } }, student: { include: { user: { select: { name: true } } } } },
    orderBy: { paidAt: "asc" },
  });
  return datevCsv(
    payments.map((p) => ({ receiptNumber: p.receiptNumber, invoiceNumber: p.invoice.number, amount: p.amount, currency: p.currency, paidAt: p.paidAt, contact: p.student.user.name })),
  );
}
