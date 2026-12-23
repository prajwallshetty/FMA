"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { date, id, integer, money, optionalText } from "@/lib/forms/fields";
import { PaymentMethod } from "@/generated/prisma/enums";
import * as service from "./service";

export const generateInvoices = action({ schema: z.object({}), permission: "rent.write" }, async (_input, actor) => {
  const { created } = await service.runInvoiceGeneration(actor);
  return created === 0 ? "All due invoices have already been generated." : `Generated ${created} ${created === 1 ? "invoice" : "invoices"}.`;
});

export const recordPayment = action(
  {
    schema: z.object({ invoiceId: id, amount: money, method: z.enum(PaymentMethod), paidAt: date, reference: optionalText(120) }),
    permission: "rent.write",
  },
  async (input, actor) => {
    await service.recordManualPayment(actor, input);
    return "Payment recorded.";
  },
);

export const updateSchedule = action(
  { schema: z.object({ id, monthlyAmount: money, dueDay: integer(1, 28) }), permission: "rent.write" },
  async (input, actor) => {
    await service.updateSchedule(actor, input.id, { monthlyAmount: input.monthlyAmount, dueDay: input.dueDay });
    return "Schedule updated.";
  },
);

export const sendReminders = action({ schema: z.object({ ids: z.array(z.string()).default([]) }), permission: "rent.write" }, async (input, actor) => {
  const sent = await service.sendReminders(actor, input.ids);
  return sent === 0 ? "Select at least one unpaid invoice." : `Sent ${sent} ${sent === 1 ? "reminder" : "reminders"}.`;
});

export const refundPayment = action({ schema: z.object({ id, amount: money }), permission: "payments.refund" }, async (input, actor) => {
  await service.refundPayment(actor, input.id, input.amount);
  return "Payment refunded.";
});

export const confirmDepositPayment = action({ schema: z.object({ id, amount: money }), permission: "rent.write" }, async (input, actor) => {
  await service.recordDepositPayment(actor, input.id, input.amount);
  return "Deposit payment recorded.";
});

export const settleDepositAction = action(
  {
    schema: z.object({
      id,
      deductions: money,
      notes: optionalText(1000),
      reference: optionalText(120),
    }),
    permission: "rent.write",
  },
  async (input, actor) => {
    await service.settleDeposit(actor, input.id, input.deductions, input.notes, input.reference);
    return "Deposit settled.";
  },
);

export const syncAccounting = action({ schema: z.object({}), permission: "settings.manage" }, async (_input, actor) => {
  const result = await service.syncAccounting(actor);
  return `Synced ${result.invoices} invoices and ${result.payments} payments (${result.provider}).`;
});
