import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { NotFoundError } from "@/lib/errors";
import { addDays } from "@/lib/format";
import { parseList } from "@/lib/list";
import { allocateRoom } from "@/modules/allocations/service";
import { photoUrl } from "@/modules/documents/service";
import { listStudentOverview, paymentState, studentsCsv } from "@/modules/students/overview";
import { notify } from "@/modules/notifications/service";
import { activityData, communicationData, financialData, studentCore } from "@/modules/students/profile";
import { addStudentNote } from "@/modules/students/service";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

const list = (raw = {}) => parseList(raw, { sortable: ["name", "createdAt", "institution"], defaultSort: "createdAt" });

describe("student register and profile", () => {
  beforeEach(resetDatabase);

  async function seeded() {
    const w = await makeWorld();
    const a = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    const allocation = await allocateRoom(w.managerA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 20000 });
    await db.invoice.create({
      data: { number: "INV-OVERDUE", studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: startDate, periodEnd: startDate, issueDate: startDate, dueDate: addDays(startDate, -3), amount: 60000, status: "OVERDUE" },
    });
    return { w, allocation };
  }

  it("derives payment state from open invoices", () => {
    expect(paymentState([])).toBe("NONE");
    expect(paymentState([{ status: "PAID" }])).toBe("UP_TO_DATE");
    expect(paymentState([{ status: "PAID" }, { status: "PENDING" }])).toBe("PENDING");
    expect(paymentState([{ status: "PENDING" }, { status: "OVERDUE" }])).toBe("OVERDUE");
  });

  it("lists property, bed, rent and statuses, and filters on them", async () => {
    const { w } = await seeded();
    const { rows } = await listStudentOverview(w.admin, list());
    const a = rows.find((r) => r.id === w.studentA.id)!;
    expect(a.property).toBe(w.propertyA.name);
    expect(a.room).toContain("101");
    expect(a.rent?.amount).toBe(60000);
    expect(a.payment).toBe("OVERDUE");
    expect(a.agreement).toBeTruthy();
    expect(rows.find((r) => r.id === w.studentB.id)!.property).toBeNull();

    const overdue = await listStudentOverview(w.admin, list({ payment: "OVERDUE" }));
    expect(overdue.rows.map((r) => r.id)).toEqual([w.studentA.id]);
    const byProperty = await listStudentOverview(w.admin, list({ property: w.propertyA.id }));
    expect(byProperty.rows.map((r) => r.id)).toEqual([w.studentA.id]);
    const nothing = await listStudentOverview(w.admin, list({ property: w.propertyB.id }));
    expect(nothing.total).toBe(0);
  });

  it("keeps the register inside each staff member's properties", async () => {
    const { w } = await seeded();
    const forB = await listStudentOverview(w.managerB, list());
    expect(forB.rows.map((r) => r.id)).not.toContain(w.studentA.id);
    await expect(studentCore(w.managerB, w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(financialData(w.managerB, w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(activityData(w.managerB, w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("builds the financial summary and an activity timeline", async () => {
    const { w } = await seeded();
    const f = await financialData(w.managerA, w.studentA.id);
    expect(f.overdue).toBe(60000);
    expect(f.overdueCount).toBe(1);
    expect(f.agreement?.depositAmount).toBe(20000);
    const { events } = await activityData(w.managerA, w.studentA.id);
    const titles = events.map((e) => e.title);
    expect(titles).toContain("Application submitted");
    expect(titles).toContain("Room allocated");
    expect(events.every((e, i) => i === 0 || events[i - 1].at >= e.at)).toBe(true);
  });

  it("exports a safe CSV that matches the list and neutralises formulas", async () => {
    const { w } = await seeded();
    await db.student.update({ where: { id: w.studentB.id }, data: { name: "=HYPERLINK(\"http://evil\")" } });
    const { rows } = await listStudentOverview(w.admin, list(), { all: true });
    const csv = studentsCsv(rows);
    expect(csv.split("\r\n")[0]).toContain("Monthly rent");
    expect(csv).toContain("600.00");
    expect(csv).toContain(`"'=HYPERLINK`);
    expect(csv).not.toContain(`"=HYPERLINK`);
  });

  it("stores notes against the student, scoped and audited", async () => {
    const { w } = await seeded();
    await addStudentNote(w.managerA, w.studentA.id, "Prefers email in the evening");
    expect(await db.studentNote.count({ where: { studentId: w.studentA.id } })).toBe(1);
    await expect(addStudentNote(w.managerB, w.studentA.id, "nope")).rejects.toBeInstanceOf(NotFoundError);
    expect(await db.auditLog.count({ where: { action: "student.note_added" } })).toBe(1);
  });

  it("serves a student photo only to people who may see that student", async () => {
    const { w } = await seeded();
    await db.student.update({ where: { id: w.studentA.id }, data: { photoKey: "students/x/photo/a.png" } });
    await expect(photoUrl(w.managerB, "student", w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(photoUrl(w.managerA, "student", w.studentB.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(typeof (await photoUrl(w.managerA, "student", w.studentA.id))).toBe("string");
  });

  it("finds an overdue invoice however many newer ones there are", async () => {
    const { w } = await seeded();
    const { startDate } = term();
    await db.invoice.createMany({ data: Array.from({ length: 30 }, (_, i) => ({ number: `INV-P${i}`, studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: startDate, periodEnd: startDate, issueDate: startDate, dueDate: addDays(startDate, i + 1), amount: 100, amountPaid: 100, status: "PAID" as const })) });
    const { rows } = await listStudentOverview(w.admin, list({ q: "student-a" }));
    expect(rows[0].payment).toBe("OVERDUE");
  });

  it("shows check-in in the history only once it has been recorded, and lists messages with their status", async () => {
    const { w } = await seeded();
    const { events } = await activityData(w.managerA, w.studentA.id);
    expect(events.map((e) => e.title)).not.toContain("Checked in");
    await notify({ studentId: w.studentA.id, type: "test", title: "Hello", body: "Body", dedupeKey: "hello" });
    const { messages } = await communicationData(w.managerA, w.studentA.id);
    expect(messages.some((m) => m.title === "Hello" && m.channel === "EMAIL")).toBe(true);
    await expect(communicationData(w.managerB, w.studentA.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
