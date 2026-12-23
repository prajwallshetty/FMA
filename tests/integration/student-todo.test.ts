import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, addMonths, isoDate, startOfMonth, todayIn } from "@/lib/format";
import { allocateRoom, portalStay } from "@/modules/allocations/service";
import { createCleaningTask, studentCleaningTasks } from "@/modules/cleaning/service";
import { sendContract, studentContracts } from "@/modules/contracts/service";
import { planInspection } from "@/modules/inspections/service";
import { ensureDefaults } from "@/modules/messaging/reminders";
import { monthFrom, studentTodo } from "@/modules/portal/todo";
import { studentPortalFinancials } from "@/modules/rent/service";
import { approvedApplication, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
const today = () => todayIn("Europe/Berlin");

async function plan(student = w.studentA, month = startOfMonth(today())) {
  const [stay, financials, contracts, cleaning] = await Promise.all([portalStay(student.id), studentPortalFinancials(student.id), studentContracts(student.id), studentCleaningTasks(student.id)]);
  return studentTodo({ studentId: student.id, name: student.name, stay, financials, contracts, cleaning }, month);
}
async function moveIn(days = [-40, 200]) {
  const app = await approvedApplication(w.studentA.id, w.propertyA.id);
  const stay = await allocateRoom(w.managerA, { applicationId: app.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: addDays(today(), days[0]), endDate: addDays(today(), days[1]), depositAmount: 0 });
  await db.roomAllocation.update({ where: { id: stay.id }, data: { status: "ACTIVE" } });
  await db.contract.updateMany({ data: { status: "DRAFT" } });
  return stay;
}
const titles = (entries: { title: string }[]) => entries.map((e) => e.title);

describe("student to-do list and calendar", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("is empty, not broken, for someone without a room", async () => {
    expect(await plan()).toMatchObject({ todo: [], coming: [], calendar: [], energyTip: null });
  });

  it("collects what needs doing, overdue first, and drops what is done", async () => {
    const stay = await moveIn();
    await db.invoice.deleteMany();
    const invoice = (number: string, days: number, status: "OVERDUE" | "PENDING" | "PAID", amountPaid = 0) =>
      db.invoice.create({ data: { number, studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: addDays(today(), days), amount: 60000, amountPaid, status } });
    await invoice("I-1", -5, "OVERDUE", 20000);
    await invoice("I-2", 10, "PENDING");
    await invoice("I-3", 2, "PAID", 60000);
    const task = await createCleaningTask(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Kitchen turn", scheduledFor: addDays(new Date(), 2), checklist: [] });
    await sendContract(w.managerA, (await db.contract.findFirstOrThrow()).id);
    await db.contract.updateMany({ data: { expiresAt: addDays(new Date(), 5) } });

    const before = await plan();
    expect(titles(before.todo)).toEqual(["Check in", "Pay €400.00", "Kitchen turn", expect.stringMatching(/^Sign: /), "Pay €600.00"]);
    // The stay ends in 200 days: too early to nag about, but it is in that month's calendar.
    expect(titles(before.todo)).not.toContain("Check out");
    expect(titles((await plan(w.studentA, startOfMonth(stay.endDate))).calendar)).toContain("Check out");

    await db.cleaningTask.update({ where: { id: task.id }, data: { status: "COMPLETED" } });
    await db.signature.updateMany({ where: { signerType: "STUDENT" }, data: { status: "SIGNED" } });
    await db.checkIn.create({ data: { allocationId: stay.id, studentId: w.studentA.id, propertyId: w.propertyA.id, roomId: w.propertyA.rooms[0].id, bedId: stay.bedId, checkInDate: today(), roomCondition: "Good", inventory: [] } });
    expect(titles((await plan()).todo)).toEqual(["Confirm your room and inventory", "Pay €400.00", "Pay €600.00"]);
  });

  it("shows visits, coming rent and the energy reminder, in the right month", async () => {
    const stay = await moveIn();
    // What signing the agreement would create.
    const agreement = await db.rentalAgreement.findFirstOrThrow();
    await db.rentSchedule.create({ data: { rentalAgreementId: agreement.id, studentId: w.studentA.id, monthlyAmount: 60000, startDate: stay.startDate, endDate: stay.endDate } });
    await ensureDefaults();
    await db.invoice.deleteMany();
    const next = addMonths(startOfMonth(today()), 2);
    await planInspection(w.managerA, { propertyId: w.propertyA.id, roomId: w.propertyA.rooms[0].id, type: "SAFETY", scheduledFor: addDays(new Date(), 6), message: "Please clear the way to the detector.", checklist: [], tell: false });
    expect((await plan()).energyTip).toBeNull();
    await db.reminderRule.updateMany({ where: { kind: "HEATER" }, data: { enabled: true } });

    const now = await plan();
    expect(now.coming.find((e) => e.kind === "inspection")).toMatchObject({ title: "Inspection of your room", detail: "Safety. Please clear the way to the detector." });
    expect(now.energyTip).toContain("switch off the heater");
    const later = await plan(w.studentA, next);
    expect(later.calendar.every((e) => isoDate(e.day!).startsWith(isoDate(next).slice(0, 7)))).toBe(true);
    expect(later.calendar.filter((e) => e.kind === "rent")).toHaveLength(1);
    const weekly = later.calendar.filter((e) => e.kind === "reminder").map((e) => e.day!.getTime());
    expect(weekly.length).toBeGreaterThanOrEqual(4);
    expect(weekly.every((t, i) => i === 0 || t - weekly[i - 1] === 7 * 86_400_000)).toBe(true);
    // Someone else's list stays their own.
    expect(await plan(w.studentB)).toMatchObject({ todo: [], coming: [], calendar: [] });
  });

  it("keeps the coming turns after a hundred old ones", async () => {
    await db.cleaningTask.createMany({ data: Array.from({ length: 110 }, (_, i) => ({ propertyId: w.propertyA.id, studentId: w.studentA.id, title: `Old ${i}`, scheduledFor: addDays(new Date(), -200 + i), status: "VERIFIED" as const })) });
    await createCleaningTask(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Next turn", scheduledFor: addDays(new Date(), 1), checklist: [] });
    const tasks = await studentCleaningTasks(w.studentA.id);
    expect(tasks).toHaveLength(100);
    expect(tasks.at(-1)?.title).toBe("Next turn");
  });

  it("only accepts sensible months from the address", () => {
    const day = new Date("2026-12-23T00:00:00Z");
    expect(isoDate(monthFrom("2027-02", day))).toBe("2027-02-01");
    for (const bad of [undefined, "", "2027-13", "9999-01", "1900-01", "2027-2", "x"]) expect(isoDate(monthFrom(bad, day))).toBe("2026-12-01");
  });
});
