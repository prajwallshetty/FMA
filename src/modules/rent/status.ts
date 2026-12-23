import type { DepositStatus, InvoiceStatus } from "@/generated/prisma/enums";

export type InvoiceFacts = {
  amount: number;
  amountPaid: number;
  dueDate: Date;
  lastAttemptFailed?: boolean;
  hasRefund?: boolean;
};

// The single definition of an invoice's status. Partly paid invoices past their
// due date count as overdue; the paid part remains visible as amountPaid.
export function computeInvoiceStatus(invoice: InvoiceFacts, today: Date): InvoiceStatus {
  if (invoice.amountPaid >= invoice.amount) return "PAID";
  if (invoice.dueDate < today) return "OVERDUE";
  if (invoice.amountPaid > 0) return "PARTIALLY_PAID";
  if (invoice.hasRefund) return "REFUNDED";
  if (invoice.lastAttemptFailed) return "FAILED";
  return "PENDING";
}

export const outstanding = (invoice: { amount: number; amountPaid: number }) => Math.max(invoice.amount - invoice.amountPaid, 0);

// Whole calendar months touched by [start, end). See docs/ARCHITECTURE.md
// section 10: rent is not prorated until a proration rule is confirmed.
export function billingPeriods(start: Date, end: Date) {
  const periods: { periodStart: Date; periodEnd: Date }[] = [];
  let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (cursor < end) {
    const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    periods.push({ periodStart: cursor, periodEnd: new Date(next.getTime() - 86_400_000) });
    cursor = next;
  }
  return periods;
}

export function dueDateFor(periodStart: Date, dueDay: number, agreementStart: Date) {
  const due = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), dueDay));
  return due < agreementStart ? agreementStart : due;
}

/** How a deposit ends once the deductions from the money actually held are known. */
export function depositOutcome(held: number, deductions: number): DepositStatus {
  if (held === 0) return "NOT_COLLECTED";
  if (deductions === 0) return "REFUNDED";
  return deductions >= held ? "FORFEITED" : "PARTIALLY_REFUNDED";
}

/** What a payment is worth after any refund. */
export const netPaid = (payment: { amount: number; refundedAmount: number }) => payment.amount - payment.refundedAmount;
