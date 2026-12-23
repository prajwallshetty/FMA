import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, todayIn } from "@/lib/format";
import { allocateRoom } from "@/modules/allocations/service";
import { authenticate, changePassword } from "@/modules/auth/service";
import { hashPassword } from "@/lib/auth/crypto";
import { createMaintenance, addMaintenanceNote, setMaintenancePriority } from "@/modules/maintenance/service";
import { availableReports, globalSearch, REPORTS, runReport } from "@/modules/reports/service";
import { recordManualPayment, sendReminders } from "@/modules/rent/service";
import type { Actor } from "@/lib/permissions/actor";
import { approvedApplication, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
const today = () => todayIn("Europe/Berlin");
const period = (from = -365, to = 0) => ({ from: addDays(today(), from), to: addDays(today(), to) });

const stay = async (studentId: string, bedId: string, from: number, to: number, status: "ACTIVE" | "ENDED" | "RESERVED") => {
  const app = await approvedApplication(studentId, w.propertyA.id);
  return db.roomAllocation.create({ data: { studentId, applicationId: app.id, bedId, startDate: addDays(today(), from), endDate: addDays(today(), to), status } });
};
const row = (report: Awaited<ReturnType<typeof runReport>>, property: string) => report.rows.find((r) => r.property === property)!;

describe("reports from live records", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("counts who stayed on after a stay ended", async () => {
    const [bed1, bed2] = w.propertyA.rooms[0].beds;
    await stay(w.studentA.id, bed1.id, -300, -100, "ENDED");
    await stay(w.studentA.id, bed1.id, -90, 100, "ACTIVE"); // back within 60 days
    await stay(w.studentB.id, bed2.id, -300, -50, "ENDED");
    const report = await runReport(w.admin, "retention", period());
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ ended: 2, stayed: 1, left: 1, rate: "50%" });
    // A period without endings has no rate, rather than a misleading 0%.
    expect((await runReport(w.admin, "retention", period(-20))).summary.find((s) => s.label === "Retention")?.value).toBe("—");
  });

  it("finds beds that become free, looking past bookings that follow on", async () => {
    const [bed1, bed2] = w.propertyA.rooms[0].beds;
    await stay(w.studentA.id, bed1.id, -30, 20, "ACTIVE");
    await stay(w.studentB.id, bed1.id, 20, 40, "RESERVED"); // follows directly, so the gap starts after 40 days
    const report = await runReport(w.admin, "upcoming-vacancies", { ...period(), propertyId: w.propertyA.id });
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({ room: expect.stringContaining(bed2.label), from: "Now", until: "—" });
    expect(report.rows[1].room).toContain(bed1.label);
    expect(report.rows[1].from).not.toBe("Now");
    expect(report.summary).toEqual([{ label: "Free now", value: "1" }, { label: "Becoming free", value: "1" }, { label: "Beds in service", value: "2" }]);
  });

  it("adds up money, cleaning and repairs per property", async () => {
    const invoice = (number: string, propertyId: string, amount: number) => db.invoice.create({ data: { number, studentId: w.studentA.id, propertyId, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: addDays(today(), -3), amount, status: "OVERDUE" } });
    const paid = await invoice("I-1", w.propertyA.id, 50000);
    await invoice("I-2", w.propertyB.id, 70000);
    await recordManualPayment(w.managerA, { invoiceId: paid.id, amount: 20000, method: "CASH", paidAt: new Date() });
    const money = await runReport(w.admin, "property-financials", period());
    expect(row(money, w.propertyA.name)).toMatchObject({ billed: "€500.00", collected: "€200.00", open: "€300.00", overdue: "€300.00" });
    expect(row(money, w.propertyB.name)).toMatchObject({ billed: "€700.00", collected: "€0.00", overdue: "€700.00" });

    const task = (status: "VERIFIED" | "MISSED" | "ASSIGNED", days: number) => db.cleaningTask.create({ data: { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "x", scheduledFor: addDays(new Date(), days), status } });
    await task("VERIFIED", -1);
    await task("MISSED", -2);
    await task("ASSIGNED", 0.5); // later today or tomorrow: not due yet
    expect(row(await runReport(w.admin, "cleaning-properties", period(-30, 5)), w.propertyA.name)).toMatchObject({ due: 2, done: 1, missed: 1, rate: "50%" });

    for (const category of ["HEATING", "HEATING", "PLUMBING"] as const) await createMaintenance(w.managerA, { category, title: "x", description: "x", propertyId: w.propertyA.id, roomId: w.propertyA.rooms[0].id });
    expect(row(await runReport(w.admin, "maintenance-frequency", period()), w.propertyA.name)).toMatchObject({ requests: 3, per: "15.0", top: "Heating (2)", repeats: 1 });
  });

  it("runs every report for an admin, scopes managers and hides money without permission", async () => {
    for (const { key } of REPORTS) await expect(runReport(w.admin, key, period()), key).resolves.toMatchObject({ key });
    for (const key of ["property-financials", "retention", "cleaning-properties", "maintenance-frequency", "upcoming-vacancies"]) {
      const names = (await runReport({ ...w.managerA, permissions: w.admin.permissions } as Actor, key, period())).rows.map((r) => r.property);
      expect(names, key).not.toContain(w.propertyB.name);
    }
    const limited = { ...w.managerA, permissions: new Set(["reports.read"]) } as unknown as Actor;
    expect(availableReports(limited).map((r) => r.key)).not.toContain("property-financials");
    await expect(runReport(limited, "property-financials", period())).rejects.toThrow();
  });
});

describe("global search", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });
  const find = async (actor: Actor, q: string) => Object.fromEntries((await globalSearch(actor, q)).map((g) => [g.title, g.items.map((i) => i.label)]));

  it("finds people, places, papers, money and repairs", async () => {
    await db.student.update({ where: { id: w.studentA.id }, data: { phone: "+4915123456789" } });
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    await allocateRoom(w.managerA, { applicationId: app.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate: today(), endDate: addDays(today(), 200), depositAmount: 0 });
    await db.invoice.deleteMany();
    const invoice = await db.invoice.create({ data: { number: "INV-77", studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: today(), amount: 100, status: "PENDING" } });
    const payment = await recordManualPayment(w.managerA, { invoiceId: invoice.id, amount: 100, method: "CASH", paidAt: new Date(), reference: "Quittung 4711" });
    await createMaintenance(w.managerA, { category: "HEATING", title: "Radiator cold", description: "x", propertyId: w.propertyA.id });

    expect((await find(w.managerA, "student-a")).Students).toEqual(["student-a"]);
    expect((await find(w.managerA, "student-a")).Agreements).toHaveLength(1);
    expect((await find(w.managerA, "0151 2345 6789")).Students).toEqual(["student-a"]);
    expect((await find(w.managerA, w.propertyA.name)).Properties).toEqual([w.propertyA.name]);
    expect((await find(w.managerA, w.propertyA.rooms[0].roomNumber)).Rooms).toEqual([`Room ${w.propertyA.rooms[0].roomNumber}`]);
    expect((await find(w.managerA, "INV-77")).Invoices).toEqual(["INV-77"]);
    const receipt = (await db.payment.findFirstOrThrow({ where: { invoiceId: invoice.id } })).receiptNumber;
    expect(payment).toBeTruthy();
    expect((await find(w.managerA, "4711")).Payments).toEqual([receipt]);
    expect((await find(w.managerA, "radiator")).Maintenance).toEqual(["Radiator cold"]);
    const landlord = await db.landlord.findFirstOrThrow({ where: { properties: { some: { id: w.propertyA.id } } } });
    expect((await find(w.managerA, landlord.email)).Landlords).toHaveLength(1);
    // Another manager finds none of it, and neither does one without the permissions.
    for (const q of ["INV-77", "4711", "radiator", w.propertyA.name]) expect(await find(w.managerB, q), q).toEqual({});
    // Both houses have a room with this number; each manager is only shown their own.
    const rooms = (await globalSearch(w.managerB, w.propertyA.rooms[0].roomNumber)).find((g) => g.title === "Rooms");
    expect(rooms?.items.map((i) => i.detail)).toEqual([w.propertyB.name]);
    expect(await find({ ...w.managerA, permissions: new Set() } as unknown as Actor, "a")).toEqual({});
    // Characters with a meaning in SQL are only text here.
    for (const q of ["%", "_", "'; DROP TABLE"]) await expect(globalSearch(w.admin, q)).resolves.toBeInstanceOf(Array);
  });
});

describe("audit trail", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("records sign-ins, failed tries, password changes, reminders and maintenance changes", async () => {
    await db.user.update({ where: { id: w.admin.userId }, data: { passwordHash: await hashPassword("Right-Password-1"), emailVerifiedAt: new Date() } });
    await expect(authenticate(w.admin.email, "wrong", "1.2.3.4")).rejects.toThrow("Incorrect");
    await expect(authenticate("stranger@example.com", "wrong", "1.2.3.4")).rejects.toThrow("Incorrect");
    await authenticate(w.admin.email, "Right-Password-1", "1.2.3.4");
    await changePassword(w.admin.userId, "Right-Password-1", "Other-Password-1");
    const request = await createMaintenance(w.managerA, { category: "HEATING", title: "x", description: "x", propertyId: w.propertyA.id });
    await setMaintenancePriority(w.managerA, request.id, "URGENT");
    await addMaintenanceNote(w.managerA, request.id, "Private remark", true);
    const invoice = await db.invoice.create({ data: { number: "I-1", studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: today(), amount: 100, status: "PENDING" } });
    await sendReminders(w.managerA, [invoice.id]);
    const logs = await db.auditLog.findMany({ orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => l.action)).toEqual(["user.sign_in_failed", "user.signed_in", "user.password_changed", "maintenance.created", "maintenance.priority_changed", "maintenance.note_added", "invoices.reminded"]);
    // The trail says that something happened. It never repeats passwords, notes or strangers' addresses.
    expect(JSON.stringify(logs)).not.toMatch(/Password-1|Private remark|stranger@/);
  });
});
