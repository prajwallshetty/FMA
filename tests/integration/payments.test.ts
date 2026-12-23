import { readFileSync, rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, addMonths, startOfMonth, todayIn } from "@/lib/format";
import { allocateRoom, endAllocation } from "@/modules/allocations/service";
import { generateAccessLink, sendPortalVerificationCode } from "@/modules/access/service";
import { cancelContract, expireContracts, portalSignContract, reissueContract, sendContract } from "@/modules/contracts/service";
import { generateInvoices, processOverdue, recordDepositPayment, recordManualPayment, refundPayment, sendReminders, settleDeposit, syncAccounting } from "@/modules/rent/service";
import { runDailyJobs } from "@/modules/jobs/service";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

type World = Awaited<ReturnType<typeof makeWorld>>;
const today = () => todayIn("Europe/Berlin");
const MAIL = `${process.env.SANDBOX_DIR}/sandbox-mail.log`;

function lastOtpCode(email: string) {
  const lines = readFileSync(MAIL, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { to: string; text: string })
    .filter((m) => m.to === email);
  return lines.at(-1)?.text.match(/\b(\d{6})\b/)?.[1] as string;
}

async function signedTenancy(w: World) {
  const application = await approvedApplication(w.studentA.id, w.propertyA.id);
  const { startDate, endDate } = term();
  const allocation = await allocateRoom(w.managerA, {
    applicationId: application.id,
    bedId: w.propertyA.rooms[0].beds[0].id,
    startDate,
    endDate,
    depositAmount: 50000,
  });
  const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
  await sendContract(w.managerA, contract.id);

  const link = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: false });
  const rawToken = link.path.split("/").pop()!;
  await sendPortalVerificationCode(rawToken, "STUDENT", `SIGN_${contract.id}`, "1.1.1.1");
  const code = lastOtpCode(w.studentA.email);

  await portalSignContract({
    contractId: contract.id,
    accessTokenId: link.id,
    signerType: "STUDENT",
    subjectId: w.studentA.id,
    signerName: w.studentA.name,
    signerEmail: w.studentA.email,
    signatureText: w.studentA.name,
    verificationCode: code,
    ipAddress: "1.1.1.1",
    userAgent: "vitest",
  });

  return { allocation, contract };
}

describe("internal e-signature contract signing", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    rmSync(MAIL, { force: true });
    w = await makeWorld();
  });

  it("verifies OTP, activates tenancy, appends signature certificate PDF, and starts billing", async () => {
    const { allocation, contract } = await signedTenancy(w);
    expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("SIGNED");
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("ACTIVE");
    expect((await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } })).status).toBe("ACTIVE");
    expect(await db.signature.count({ where: { contractId: contract.id, status: "SIGNED" } })).toBe(1);

    const document = await db.document.findFirstOrThrow({ where: { contractId: contract.id }, include: { versions: true } });
    expect(document.currentVersion).toBe(2);
    expect(document.versions.some((v) => v.storageKey.includes("/signed-"))).toBe(true);
    expect(await db.rentSchedule.count()).toBe(1);
    expect(await db.invoice.count()).toBeGreaterThanOrEqual(1);
  });

  it("cannot send twice, and a cancelled contract can be reissued", async () => {
    const application = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    const allocation = await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
    const results = await Promise.allSettled([sendContract(w.managerA, contract.id), sendContract(w.managerA, contract.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await cancelContract(w.managerA, contract.id);
    const fresh = await reissueContract(w.managerA, contract.id);
    expect(fresh.status).toBe("DRAFT");
  });

  it("expires unsigned contracts", async () => {
    const application = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    const allocation = await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
    await sendContract(w.managerA, contract.id);
    expect(await expireContracts(addDays(new Date(), 30))).toEqual({ expired: 1 });
  });
});

describe("rent generation & manual payments", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    rmSync(MAIL, { force: true });
    w = await makeWorld();
    await signedTenancy(w);
  });

  it("is idempotent across repeated and concurrent runs", async () => {
    const before = await db.invoice.count();
    await generateInvoices(today());
    await Promise.all([generateInvoices(today()), generateInvoices(today()), generateInvoices(today())]);
    expect(await db.invoice.count()).toBe(before);
  });

  it("invoices each month once, up to the lead-time horizon", async () => {
    const future = addMonths(startOfMonth(today()), 3);
    await generateInvoices(future);
    const invoices = await db.invoice.findMany({ orderBy: { periodStart: "asc" } });
    expect(new Set(invoices.map((i) => i.periodStart!.toISOString())).size).toBe(invoices.length);
    expect(invoices.length).toBeGreaterThanOrEqual(4);
    expect(invoices.every((i) => i.amount === 60000)).toBe(true);
    await generateInvoices(addMonths(future, 24));
    expect(await db.invoice.count()).toBe(6);
  });

  it("stops billing when a tenancy ends", async () => {
    const allocation = await db.roomAllocation.findFirstOrThrow();
    await endAllocation(w.managerA, allocation.id, addDays(allocation.startDate, 20));
    const before = await db.invoice.count();
    await generateInvoices(addMonths(today(), 5));
    expect(await db.invoice.count()).toBe(before);
    expect((await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } })).status).toBe("FORMER");
  });

  it("marks overdue and sends each reminder once", async () => {
    const invoice = await db.invoice.findFirstOrThrow();
    await db.invoice.update({ where: { id: invoice.id }, data: { dueDate: addDays(today(), -3) } });
    const reminders = () => db.notification.count({ where: { dedupeKey: { startsWith: `overdue:${invoice.id}:` }, channel: "EMAIL" } });
    await processOverdue(today());
    await processOverdue(today());
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("OVERDUE");
    expect(await reminders()).toBe(1);
    await processOverdue(addDays(today(), 5));
    expect(await reminders()).toBe(2);
  });

  it("records partial & full manual payments, issues PDF receipt, and handles refunds", async () => {
    const invoice = await db.invoice.findFirstOrThrow();
    await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 25000, method: "BANK_TRANSFER", paidAt: new Date(), reference: "TX-1" });
    let current = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(current.amountPaid).toBe(25000);
    expect(["PARTIALLY_PAID", "OVERDUE"]).toContain(current.status);

    await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 35000, method: "CASH", paidAt: new Date() });
    current = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(current).toMatchObject({ status: "PAID", amountPaid: 60000 });
    expect(await db.document.count({ where: { category: "PAYMENT_RECEIPT" } })).toBe(2);

    const payment = await db.payment.findFirstOrThrow();
    const results = await Promise.allSettled([refundPayment(w.admin, payment.id), refundPayment(w.admin, payment.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    current = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(current.amountPaid).toBe(35000);
  });

  it("blocks paying more than the balance and serializes concurrent manual payments", async () => {
    const invoice = await db.invoice.findFirstOrThrow();
    await expect(recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 60001, method: "CASH", paidAt: new Date() })).rejects.toThrow(/outstanding/);

    const results = await Promise.allSettled([
      recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 40000, method: "CASH", paidAt: new Date() }),
      recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 40000, method: "CASH", paidAt: new Date() }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).amountPaid).toBe(40000);
  });

  it("tracks deposit collection and settlement", async () => {
    const deposit = await db.deposit.findFirstOrThrow();
    await recordDepositPayment(w.managerA, deposit.id);
    expect((await db.deposit.findUniqueOrThrow({ where: { id: deposit.id } })).status).toBe("HELD");
    await settleDeposit(w.managerA, deposit.id, 15000, "Deep cleaning fee", "DEP-REF-1");
    const settled = await db.deposit.findUniqueOrThrow({ where: { id: deposit.id } });
    expect(settled).toMatchObject({ status: "PARTIALLY_REFUNDED", deductions: 15000, refundedAmount: 35000 });
  });

  it("marks records as synced to accounting once, deduplicates reminders, and runs daily jobs once", async () => {
    const invoice = await db.invoice.findFirstOrThrow();
    await sendReminders(w.managerA, [invoice.id]);
    await sendReminders(w.managerA, [invoice.id]);
    expect(await db.notification.count({ where: { type: "invoice.reminder", channel: "EMAIL" } })).toBe(1);

    await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 60000, method: "BANK_TRANSFER", paidAt: new Date() });
    expect((await syncAccounting(w.admin)).payments).toBe(1);
    expect((await syncAccounting(w.admin)).payments).toBe(0);

    const first = await runDailyJobs();
    expect(first.every((r) => !("failed" in r))).toBe(true);
    const second = await runDailyJobs();
    expect(second.every((r) => "skipped" in r)).toBe(true);
  });
});
