import "server-only";
import { audit } from "@/lib/audit";
import { randomUUID } from "node:crypto";
import { db, type Tx } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { addDays, formatDate, formatDateTime, formatMoney, isoDate, titleCase, todayIn } from "@/lib/format";
import { datevCsv, getAccounting } from "@/lib/integrations/accounting";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { getPaymentGateway } from "@/lib/integrations/payments";
import { getStorage } from "@/lib/integrations/storage";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { logger } from "@/lib/logger";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { depositScope, invoiceScope, propertyScope } from "@/lib/permissions/scope";
import { renderReceipt } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { nextNumber } from "./numbering";
import { billingPeriods, computeInvoiceStatus, depositOutcome, dueDateFor, netPaid, outstanding } from "./status";
import { sha256 } from "@/lib/auth/crypto";
import { DepositStatus, InvoiceStatus, PaymentMethod } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const invoiceInclude = {
  student: { select: { id: true, name: true, email: true } },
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
      params.q ? { OR: [{ number: contains(params.q) }, { student: { name: contains(params.q) } }] } : {},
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
    ...(params.q ? { OR: [{ receiptNumber: contains(params.q) }, { invoice: { number: contains(params.q) } }, { student: { name: contains(params.q) } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.payment.findMany({
      where,
      include: {
        invoice: { select: { id: true, number: true, currency: true, property: { select: { name: true } } } },
        student: { select: { id: true, name: true } },
      },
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
    ...(params.q ? { student: { name: contains(params.q) } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.rentSchedule.findMany({
      where,
      include: { student: { select: { id: true, name: true } }, agreement: { include: { property: { select: { name: true } } } } },
      orderBy: { startDate: "desc" },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.rentSchedule.count({ where }),
  ]);
  return { rows, total };
}

export async function listDeposits(actor: Actor) {
  assertCan(actor, "rent.read");
  return db.deposit.findMany({
    where: depositScope(actor),
    include: {
      student: { select: { id: true, name: true } },
      property: { select: { id: true, name: true } },
      agreement: { select: { reference: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

/** Records money received towards a deposit: an instalment, or everything still owed when no amount is given. */
export async function recordDepositPayment(actor: Actor, depositId: string, amount?: number) {
  assertCan(actor, "rent.write");
  const deposit = await db.deposit.findFirst({ where: { id: depositId, ...depositScope(actor) } });
  if (!deposit) throw new NotFoundError();
  if (deposit.status !== DepositStatus.PENDING) throw new ConflictError("Deposit has already been recorded.");
  const owed = outstanding(deposit);
  const received = amount ?? owed;
  if (received <= 0) throw new DomainError("Enter an amount above zero.", { amount: "Enter an amount above zero." });
  if (received > owed) throw new DomainError("That is more than the outstanding deposit.", { amount: `Outstanding: ${formatMoney(owed, deposit.currency)}.` });
  const amountPaid = deposit.amountPaid + received;
  const { count } = await db.deposit.updateMany({
    where: { id: depositId, status: DepositStatus.PENDING, amountPaid: deposit.amountPaid },
    data: { amountPaid, status: amountPaid >= deposit.amount ? DepositStatus.HELD : DepositStatus.PENDING, paidAt: new Date() },
  });
  if (count === 0) throw new ConflictError("The deposit has just been changed by someone else. Refresh and try again.");
  await audit(actor, { action: "deposit.received", entityType: "Deposit", entityId: depositId, metadata: { amount: received, amountPaid } });
}

export async function settleDeposit(actor: Actor, depositId: string, deductions: number, notes?: string, reference?: string) {
  assertCan(actor, "rent.write");
  const deposit = await db.deposit.findFirst({ where: { id: depositId, ...depositScope(actor) } });
  if (!deposit) throw new NotFoundError();
  if (deposit.status !== DepositStatus.HELD && !(deposit.status === DepositStatus.PENDING && deposit.amountPaid > 0)) {
    throw new ConflictError("Only held deposits can be settled.");
  }
  if (deductions < 0 || deductions > deposit.amountPaid) {
    throw new DomainError("Deductions cannot exceed the held deposit.", { deductions: `Held: ${formatMoney(deposit.amountPaid, deposit.currency)}.` });
  }
  const refundedAmount = deposit.amountPaid - deductions;
  const { count } = await db.deposit.updateMany({
    where: { id: depositId, status: deposit.status, amountPaid: deposit.amountPaid },
    data: { deductions, refundedAmount, status: depositOutcome(deposit.amountPaid, deductions), settledAt: new Date(), deductionNotes: notes, refundReference: reference },
  });
  if (count === 0) throw new ConflictError("The deposit has just been changed by someone else. Refresh and try again.");
  await audit(actor, { action: "deposit.settled", entityType: "Deposit", entityId: depositId, metadata: { deductions, refundedAmount } });
}

export async function updateSchedule(actor: Actor, id: string, input: { monthlyAmount: number; dueDay: number }) {
  assertCan(actor, "rent.write");
  const schedule = await db.rentSchedule.findFirst({ where: { id, agreement: { property: propertyScope(actor) } } });
  if (!schedule) throw new NotFoundError();
  await db.rentSchedule.update({ where: { id }, data: input });
  await audit(actor, { action: "rent_schedule.updated", entityType: "RentSchedule", entityId: id, metadata: input });
}

// ------------------------------------------------------------------ Invoicing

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
        studentId: schedule.studentId,
        type: "invoice.created",
        title: `Rent invoice ${number}`,
        body: `Your rent of ${formatMoney(schedule.monthlyAmount, schedule.currency)} is due on ${formatDate(dueDate)}.`,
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

export async function processOverdue(today: Date) {
  const settings = await getSettings();
  const marked = await db.$transaction(async (tx) => {
    const rows = await tx.invoice.updateManyAndReturn({
      where: { status: { in: ["PENDING", "PARTIALLY_PAID", "FAILED"] }, dueDate: { lt: today } },
      data: { status: "OVERDUE" },
      select: { id: true },
    });
    for (const { id } of rows) await recordEvent("rent.overdue", id, tx);
    return rows.length;
  }, { timeout: 60_000 });
  const overdue = await db.invoice.findMany({ where: { status: "OVERDUE" } });
  const thresholds = [...settings.reminderDays].sort((a, b) => b - a);
  for (const invoice of overdue) {
    const days = Math.floor((today.getTime() - invoice.dueDate.getTime()) / 86_400_000);
    const threshold = thresholds.find((t) => days >= t);
    if (threshold === undefined) continue;
    await notify({
      studentId: invoice.studentId,
      type: "invoice.overdue",
      title: `Rent overdue: ${invoice.number}`,
      body: `${formatMoney(outstanding(invoice), invoice.currency)} was due on ${formatDate(invoice.dueDate)}. Please arrange payment promptly.`,
      dedupeKey: `overdue:${invoice.id}:${threshold}`,
      // WhatsApp overdue messages come from the reminder rules an admin configures.
      whatsapp: false,
    });
  }
  return { marked, overdue: overdue.length };
}

export async function sendReminders(actor: Actor, ids: string[]) {
  assertCan(actor, "rent.write");
  const invoices = await db.invoice.findMany({
    where: { AND: [{ id: { in: ids } }, invoiceScope(actor), { status: { in: ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] } }] },
  });
  const day = isoDate(new Date());
  await notify(
    invoices.map((invoice) => ({
      studentId: invoice.studentId,
      type: "invoice.reminder",
      title: `Rent reminder: ${invoice.number}`,
      body: `${formatMoney(outstanding(invoice), invoice.currency)} is outstanding, due ${formatDate(invoice.dueDate)}.`,
      dedupeKey: `reminder:${invoice.id}:${day}`,
    })),
  );
  if (invoices.length > 0) await audit(actor, { action: "invoices.reminded", entityType: "Invoice", entityId: invoices.length === 1 ? invoices[0].id : null, metadata: { invoices: invoices.map((i) => i.number) } });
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

async function applyPayment(tx: Tx, settlement: Settlement, receiptNumber: string, today: Date) {
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${settlement.invoiceId} FOR UPDATE`;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: settlement.invoiceId } });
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
  await recordEvent("payment.received", payment.id, tx);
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
    include: { invoice: { include: { property: { select: { id: true, name: true } } } }, student: { select: { id: true, name: true } } },
  });
  const settings = await getSettings();
  const pdf = await renderReceipt({
    organization: settings.organizationName,
    receiptNumber: payment.receiptNumber,
    invoiceNumber: payment.invoice.number,
    student: payment.student.name,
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
  const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { invoice: { select: { id: true, propertyId: true } } } });
  await notify({
    studentId: payment.studentId,
    type: "payment.received",
    title: "Payment received",
    body: `We received ${formatMoney(payment.amount, payment.currency)} for invoice ${invoiceNumber}. Your receipt is ready in your student portal.`,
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
  await processEventsSoon();
}

export async function recordManualPayment(
  actor: Actor,
  input: { invoiceId: string; amount: number; method: PaymentMethod; reference?: string; paidAt: Date },
) {
  assertCan(actor, "rent.write");
  if (input.method === PaymentMethod.CARD) throw new DomainError("Card payments are recorded automatically by the payment gateway.");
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

/** Turns a confirmed card payment into money on the invoice or deposit. Safe to call again. */
export async function settleTransaction(transactionId: string) {
  const today = await businessToday();
  const receiptNumber = await nextNumber("receipt");
  const result = await db.$transaction(async (tx) => {
    const { count } = await tx.paymentTransaction.updateMany({
      where: { id: transactionId, status: { not: "SUCCEEDED" } },
      data: { status: "SUCCEEDED", failureMessage: null },
    });
    if (count === 0) return null;
    const transaction = await tx.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId } });
    if (transaction.depositId) {
      await tx.$queryRaw`SELECT id FROM "Deposit" WHERE id = ${transaction.depositId} FOR UPDATE`;
      const deposit = await tx.deposit.findUniqueOrThrow({ where: { id: transaction.depositId } });
      const applied = deposit.status === DepositStatus.PENDING ? Math.min(transaction.amount, outstanding(deposit)) : 0;
      const amountPaid = deposit.amountPaid + applied;
      if (applied > 0) {
        await tx.deposit.update({ where: { id: deposit.id }, data: { amountPaid, status: amountPaid >= deposit.amount ? DepositStatus.HELD : DepositStatus.PENDING, paidAt: new Date() } });
      }
      await audit("system", { action: "deposit.received", entityType: "Deposit", entityId: deposit.id, metadata: { amount: transaction.amount, amountPaid } }, tx);
      return { deposit, excess: transaction.amount - applied, amount: transaction.amount, payment: null, invoice: null };
    }
    const settled = await applyPayment(
      tx,
      { invoiceId: transaction.invoiceId!, amount: transaction.amount, method: PaymentMethod.CARD, paidAt: new Date(), transactionId, reference: transaction.providerRef },
      receiptNumber,
      today,
    );
    await audit("system", { action: "payment.settled", entityType: "Payment", entityId: settled.payment.id, metadata: { amount: transaction.amount } }, tx);
    return { deposit: null, amount: transaction.amount, ...settled };
  });
  if (!result) return;
  if (result.payment) return afterSettlement(result.payment.id, result.invoice.number, result.excess);
  const { deposit, amount, excess } = result;
  await notify({
    studentId: deposit.studentId,
    type: "deposit.received",
    title: "Deposit payment received",
    body: `We received ${formatMoney(amount, deposit.currency)} towards your security deposit.`,
    dedupeKey: `deposit-payment:${transactionId}`,
  });
  if (excess > 0) {
    await notifyManagers(deposit.propertyId, {
      type: "payment.overpaid",
      title: "Overpayment needs review",
      body: `A security deposit was overpaid by ${formatMoney(excess, deposit.currency)}. Please refund it in the payment provider's dashboard.`,
      link: `/bo/payments`,
      dedupeKey: `overpaid:${transactionId}`,
    });
  }
}

/** Returns all or part of a payment. Without an amount, everything not yet refunded goes back. */
export async function refundPayment(actor: Actor, paymentId: string, amount?: number) {
  assertCan(actor, "payments.refund");
  const payment = await db.payment.findFirst({ where: { id: paymentId, invoice: invoiceScope(actor) }, include: { transaction: true, invoice: true } });
  if (!payment) throw new NotFoundError();
  if (payment.status !== "COMPLETED") throw new ConflictError("This payment has already been refunded.");
  const left = netPaid(payment);
  const refund = amount ?? left;
  if (refund <= 0) throw new DomainError("Enter an amount above zero.", { amount: "Enter an amount above zero." });
  if (refund > left) throw new DomainError("That is more than what is left of this payment.", { amount: `At most ${formatMoney(left, payment.currency)}.` });

  const refundedAmount = payment.refundedAmount + refund;
  const claim = await db.payment.updateMany({
    where: { id: paymentId, status: "COMPLETED", refundedAmount: payment.refundedAmount },
    data: { refundedAmount, refundedAt: new Date(), status: refundedAmount === payment.amount ? "REFUNDED" : "COMPLETED" },
  });
  if (claim.count === 0) throw new ConflictError("This payment has already been refunded.");
  const provider = payment.transaction?.provider;
  if (provider === "STRIPE" || provider === "SANDBOX") {
    try {
      await getPaymentGateway().refund(payment.transaction!.providerRef, refund, `${paymentId}-${refundedAmount}`);
    } catch (error) {
      await db.payment.update({ where: { id: paymentId }, data: { status: "COMPLETED", refundedAmount: payment.refundedAmount, refundedAt: payment.refundedAt } });
      logger.error("Refund failed", { paymentId, error });
      throw new DomainError("The payment provider could not process the refund. Nothing has changed.");
    }
  }
  await bookRefund(actor, payment, refund, refundedAmount);
}

/** A refund already made at the provider: only the records are changed. */
export async function recordRefund(actor: Actor | null, paymentId: string, amount: number) {
  const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { transaction: true, invoice: true } });
  const refundedAmount = payment.refundedAmount + amount;
  const { count } = await db.payment.updateMany({
    where: { id: paymentId, status: "COMPLETED", refundedAmount: payment.refundedAmount },
    data: { refundedAmount, refundedAt: new Date(), status: refundedAmount === payment.amount ? "REFUNDED" : "COMPLETED" },
  });
  if (count === 1) await bookRefund(actor, payment, amount, refundedAmount);
}

async function bookRefund(actor: Actor | null, payment: Prisma.PaymentGetPayload<{ include: { transaction: true; invoice: true } }>, refund: number, refundedAmount: number) {
  const paymentId = payment.id;
  const provider = payment.transaction?.provider;
  const today = await businessToday();
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${payment.invoiceId} FOR UPDATE`;
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoiceId }, include: { payments: { where: { status: "COMPLETED" } } } });
    // Counted afresh from the payments, so returning an overpayment does not reopen a paid invoice.
    const amountPaid = Math.min(invoice.payments.reduce((sum, p) => sum + netPaid(p), 0), invoice.amount);
    await tx.paymentTransaction.create({
      data: {
        invoiceId: invoice.id,
        provider: provider ?? "MANUAL",
        type: "REFUND",
        providerRef: `refund_${paymentId}_${refundedAmount}`,
        status: "SUCCEEDED",
        amount: refund,
        currency: payment.currency,
        initiatedById: actor?.userId,
      },
    });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { amountPaid, status: computeInvoiceStatus({ amount: invoice.amount, amountPaid, dueDate: invoice.dueDate, hasRefund: true }, today) },
    });
    await audit(actor ?? "system", { action: "payment.refunded", entityType: "Payment", entityId: paymentId, metadata: { amount: refund } }, tx);
  });
  await notify({
    studentId: payment.studentId,
    type: "payment.refunded",
    title: "Payment refunded",
    body: `${formatMoney(refund, payment.currency)} for invoice ${payment.invoice.number} has been refunded.`,
    dedupeKey: `refund:${paymentId}:${refundedAmount}`,
  });
}

// ------------------------------------------------------------------ Portal & Accounting

export async function studentPortalFinancials(studentId: string) {
  const [invoices, payments, deposits, schedule] = await Promise.all([
    db.invoice.findMany({ where: { studentId }, include: { property: { select: { name: true } } }, orderBy: { dueDate: "desc" } }),
    db.payment.findMany({ where: { studentId }, include: { invoice: { select: { number: true } } }, orderBy: { paidAt: "desc" } }),
    db.deposit.findMany({ where: { studentId }, include: { property: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    db.rentSchedule.findFirst({ where: { studentId, isActive: true }, orderBy: { startDate: "desc" } }),
  ]);
  const open = invoices.filter((i) => !["PAID", "REFUNDED"].includes(i.status));
  const next = [...open].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0] ?? null;
  return {
    invoices,
    payments,
    deposits,
    schedule,
    outstanding: open.reduce((sum, i) => sum + outstanding(i), 0),
    next,
  };
}

export async function receiptDocumentFor(actor: Actor, paymentId: string) {
  const payment = await db.payment.findFirst({ where: { id: paymentId, invoice: invoiceScope(actor) } });
  if (!payment) throw new NotFoundError();
  return issueReceipt(paymentId);
}

export async function portalReceiptDocumentFor(studentId: string, paymentId: string) {
  const payment = await db.payment.findFirst({ where: { id: paymentId, studentId } });
  if (!payment) throw new NotFoundError();
  return issueReceipt(paymentId);
}

export async function syncAccounting(actor: Actor) {
  assertCan(actor, "settings.manage");
  const provider = getAccounting();
  const [invoices, payments] = await Promise.all([
    db.invoice.findMany({ where: { accountingSyncedAt: null }, include: { student: { select: { name: true } } }, take: 100 }),
    db.payment.findMany({ where: { accountingSyncedAt: null, status: "COMPLETED" }, include: { invoice: { select: { number: true } } }, take: 100 }),
  ]);
  await provider.sync(
    invoices.map((i) => ({ number: i.number, contact: i.student.name, description: i.description, amount: i.amount, currency: i.currency, issueDate: i.issueDate, dueDate: i.dueDate })),
    payments.map((p) => ({ receiptNumber: p.receiptNumber, invoiceNumber: p.invoice.number, amount: netPaid(p), currency: p.currency, paidAt: p.paidAt })),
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
    include: { invoice: { select: { number: true } }, student: { select: { name: true } } },
    orderBy: { paidAt: "asc" },
  });
  return datevCsv(
    payments.map((p) => ({ receiptNumber: p.receiptNumber, invoiceNumber: p.invoice.number, amount: netPaid(p), currency: p.currency, paidAt: p.paidAt, contact: p.student.name })),
  );
}
