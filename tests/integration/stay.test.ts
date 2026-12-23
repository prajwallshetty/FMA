import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, addMonths } from "@/lib/format";
import { allocateRoom, closeAllocation } from "@/modules/allocations/service";
import { createCheckIn, createCheckOut, listCheckInsAndOuts } from "@/modules/checkin/service";
import { sendContract } from "@/modules/contracts/service";
import { recordDepositPayment, recordManualPayment, refundPayment, settleDeposit } from "@/modules/rent/service";
import { approvedApplication, makeWorld, resetDatabase, signAs, term } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
});

async function stay({ sign = true, depositAmount = 50000 } = {}) {
  const application = await approvedApplication(w.studentA.id, w.propertyA.id);
  const allocation = await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, ...term(), depositAmount });
  const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
  if (sign) {
    await sendContract(w.managerA, contract.id);
    await signAs(w.managerA, "STUDENT", w.studentA, contract.id);
    await signAs(w.managerA, "LANDLORD", { ...w.landlordA, name: w.landlordA.contactName }, contract.id);
  }
  return allocation;
}
const deposit = () => db.deposit.findFirstOrThrow({ where: { studentId: w.studentA.id } });
const checkIn = (allocationId: string, extra: Partial<Parameters<typeof createCheckIn>[1]> = {}) =>
  createCheckIn(w.managerA, { allocationId, checkInDate: term().startDate, roomCondition: "Clean", inventory: [{ item: "Desk", condition: "Good", quantity: 1 }], depositConfirmed: true, signedDocsVerified: true, ...extra });
const checkOut = (allocationId: string, extra: Partial<Parameters<typeof createCheckOut>[1]> = {}) =>
  createCheckOut(w.managerA, { allocationId, checkOutDate: addDays(term().startDate, 10), roomInspection: "Fine", inventoryVerification: [], damageCost: 0, cleaningVerified: true, depositDeductions: 0, roomStatusAfter: "AVAILABLE", ...extra });

describe("check-in", () => {
  it("refuses to record the agreement as verified when it is not signed", async () => {
    const allocation = await stay({ sign: false });
    await expect(checkIn(allocation.id)).rejects.toThrow(/not signed/i);
    expect(await db.checkIn.count()).toBe(0);
    expect((await deposit()).status).toBe("PENDING");
  });

  it("marks the deposit as held, keeps several photos and stores the form", async () => {
    const allocation = await stay();
    const record = await checkIn(allocation.id, { photoStorageKeys: ["checkin/a.png", "checkin/b.png"] });
    expect(await deposit()).toMatchObject({ status: "HELD", amountPaid: 50000 });
    expect(await db.inspectionPhoto.count({ where: { checkInId: record.id } })).toBe(2);
    expect(await db.document.count({ where: { category: "CHECK_IN_FORM" } })).toBe(1);
  });

  it("is recorded once when submitted twice at the same moment", async () => {
    const allocation = await stay();
    const results = await Promise.allSettled([checkIn(allocation.id), checkIn(allocation.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(refused.reason.message)).toMatch(/already been recorded/);
    expect(await db.document.count({ where: { category: "CHECK_IN_FORM" } })).toBe(1);
  });
});

describe("check-out and deposit settlement", () => {
  it("does not refund a deposit that was never paid", async () => {
    const allocation = await stay();
    await checkIn(allocation.id, { depositConfirmed: false });
    const record = await checkOut(allocation.id);
    expect(record.refundAmount).toBe(0);
    expect(await deposit()).toMatchObject({ status: "NOT_COLLECTED", refundedAmount: 0, deductions: 0 });
  });

  it("refuses deductions when nothing is held", async () => {
    const allocation = await stay();
    await checkIn(allocation.id, { depositConfirmed: false });
    await expect(checkOut(allocation.id, { depositDeductions: 10000 })).rejects.toThrow(/deposit/i);
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("ACTIVE");
  });

  it("does not assume a deposit is held when none was asked for", async () => {
    const allocation = await stay({ depositAmount: 0 });
    await checkIn(allocation.id, { depositConfirmed: false });
    expect((await checkOut(allocation.id)).refundAmount).toBe(0);
  });

  it("leaves a deposit alone when it was settled before check-out", async () => {
    const allocation = await stay();
    await checkIn(allocation.id);
    await settleDeposit(w.managerA, (await deposit()).id, 20000, "Cleaning", "REF-1");
    await expect(checkOut(allocation.id, { depositDeductions: 5000 })).rejects.toThrow(/already been settled/i);
    await checkOut(allocation.id);
    expect(await deposit()).toMatchObject({ status: "PARTIALLY_REFUNDED", deductions: 20000, refundedAmount: 30000, refundReference: "REF-1" });
  });

  it("still offers check-out after the stay has ended by date", async () => {
    const allocation = await stay();
    await checkIn(allocation.id);
    await closeAllocation(allocation.id, null);
    expect((await listCheckInsAndOuts(w.managerA)).readyForCheckOut.map((a) => a.id)).toContain(allocation.id);
    const before = await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } });
    await checkOut(allocation.id);
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).endDate).toEqual(before.endDate);
    expect((await listCheckInsAndOuts(w.managerA)).readyForCheckOut).toHaveLength(0);
  });

  it("invoices damage the deposit does not cover, when asked", async () => {
    const allocation = await stay();
    await checkIn(allocation.id);
    await checkOut(allocation.id, { damages: "Broken window", damageCost: 80000, depositDeductions: 50000, invoiceRemainder: true });
    const invoice = await db.invoice.findFirstOrThrow({ where: { rentScheduleId: null } });
    expect(invoice).toMatchObject({ amount: 30000, studentId: w.studentA.id, propertyId: w.propertyA.id });
    expect(invoice.description).toMatch(/damage/i);
    expect((await deposit()).status).toBe("FORFEITED");
  });

  it("refuses a check-out dated before the check-in", async () => {
    const allocation = await stay();
    await checkIn(allocation.id);
    await expect(checkOut(allocation.id, { checkOutDate: addDays(term().startDate, -3) })).rejects.toThrow(/before/i);
  });

  it("stops rent invoices and frees the bed", async () => {
    const allocation = await stay();
    await checkIn(allocation.id);
    await checkOut(allocation.id);
    expect(await db.rentSchedule.findFirstOrThrow()).toMatchObject({ isActive: false });
    const next = await approvedApplication(w.studentB.id, w.propertyA.id);
    await expect(allocateRoom(w.managerA, { applicationId: next.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(term().startDate, 11), endDate: addMonths(term().startDate, 5), depositAmount: 0 })).resolves.toBeTruthy();
  });
});

describe("deposit payments", () => {
  it("adds up instalments and is held only when paid in full", async () => {
    await stay();
    const { id } = await deposit();
    await recordDepositPayment(w.managerA, id, 20000);
    expect(await deposit()).toMatchObject({ status: "PENDING", amountPaid: 20000 });
    await expect(recordDepositPayment(w.managerA, id, 30001)).rejects.toThrow(/outstanding/i);
    await recordDepositPayment(w.managerA, id, 30000);
    expect(await deposit()).toMatchObject({ status: "HELD", amountPaid: 50000 });
  });

  it("settles once when two people settle at the same moment", async () => {
    await stay();
    const { id } = await deposit();
    await recordDepositPayment(w.managerA, id);
    const results = await Promise.allSettled([settleDeposit(w.managerA, id, 0), settleDeposit(w.managerA, id, 50000)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("refunds", () => {
  const paid = async () => {
    await stay();
    const invoice = await db.invoice.findFirstOrThrow();
    const payment = await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 60000, method: "CASH", paidAt: new Date() });
    return { invoice, payment };
  };
  const balance = async (id: string) => (await db.invoice.findUniqueOrThrow({ where: { id } })).amountPaid;

  it("refunds part of a payment, then the rest, and never more than was paid", async () => {
    const { invoice, payment } = await paid();
    await refundPayment(w.admin, payment.id, 15000);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "COMPLETED", refundedAmount: 15000 });
    expect(await balance(invoice.id)).toBe(45000);
    await expect(refundPayment(w.admin, payment.id, 45001)).rejects.toThrow(/more than/i);
    await refundPayment(w.admin, payment.id);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "REFUNDED", refundedAmount: 60000 });
    expect(await balance(invoice.id)).toBe(0);
  });

  it("returning an overpayment leaves the invoice paid", async () => {
    const { invoice, payment } = await paid();
    // A card payment that arrived after the invoice was already settled in cash.
    const extra = await db.payment.create({ data: { invoiceId: invoice.id, studentId: w.studentA.id, amount: 60000, method: "BANK_TRANSFER", paidAt: new Date(), receiptNumber: "RCT-EXTRA" } });
    await refundPayment(w.admin, extra.id);
    expect(await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).toMatchObject({ status: "PAID", amountPaid: 60000 });
    expect(payment.amount).toBe(60000);
  });
});
