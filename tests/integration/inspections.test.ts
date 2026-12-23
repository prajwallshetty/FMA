import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, todayIn, zonedDateTime } from "@/lib/format";
import { parseList } from "@/lib/list";
import { allocateRoom } from "@/modules/allocations/service";
import { runAutomations } from "@/modules/automation/engine";
import { photoUrl } from "@/modules/documents/service";
import { cancelInspection, completeInspection, getInspection, itemsOf, listInspections, moveInspection, openRepair, planInspection, remindInspections, studentInspections, type InspectionInput } from "@/modules/inspections/service";
import { portfolioOperations, propertyOperations } from "@/modules/operations/service";
import { portalStay } from "@/modules/allocations/service";
import { approvedApplication, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
const today = () => todayIn("Europe/Berlin");
const at = (days: number, time = "10:00") => zonedDateTime(`${addDays(today(), days).toISOString().slice(0, 10)}T${time}`, "Europe/Berlin");
const plan = (over: Partial<InspectionInput> = {}): InspectionInput => ({ propertyId: w.propertyA.id, type: "ROUTINE", scheduledFor: at(3), checklist: [], tell: true, ...over });
const list = (params = {}) => parseList(params, { sortable: ["scheduledFor"], defaultSort: "scheduledFor" });

async function live(student: { id: string }, bedId: string, days = [-10, 100]) {
  const app = await approvedApplication(student.id, w.propertyA.id);
  const stay = await allocateRoom(w.managerA, { applicationId: app.id, bedId, startDate: addDays(today(), days[0]), endDate: addDays(today(), days[1]), depositAmount: 0 });
  await db.roomAllocation.update({ where: { id: stay.id }, data: { status: "ACTIVE" } });
  return stay;
}

describe("room inspections", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("tells the people who live there, and nobody else", async () => {
    const room1 = w.propertyA.rooms[0];
    const room2 = await db.room.create({ data: { propertyId: w.propertyA.id, roomNumber: "A-2", type: "SINGLE", capacity: 1, monthlyRent: 50000, beds: { create: { label: "Bed 1" } } }, include: { beds: true } });
    await live(w.studentA, room1.beds[0].id);
    await live(w.studentB, room2.beds[0].id);
    const one = await planInspection(w.managerA, plan({ roomId: room1.id, message: "Please clear the desk." }));
    expect(one.told).toBe(1);
    const notice = await db.notification.findFirstOrThrow({ where: { type: "inspection.planned", channel: "IN_APP" } });
    expect(notice).toMatchObject({ studentId: w.studentA.id });
    expect(notice.body).toContain("Please clear the desk.");
    expect((await planInspection(w.managerA, plan())).told).toBe(2);
    expect((await planInspection(w.managerA, plan({ scheduledFor: at(4), tell: false }))).told).toBe(0);
    // In the portal, a student sees their own room and the building, not a neighbour's room.
    expect(await studentInspections(await portalStay(w.studentA.id))).toHaveLength(3);
    expect(await studentInspections(await portalStay(w.studentB.id))).toHaveLength(2);
    expect(await studentInspections(null)).toEqual([]);
  });

  it("refuses rooms of another property, past dates, duplicates and other managers", async () => {
    await expect(planInspection(w.managerA, plan({ roomId: w.propertyB.rooms[0].id }))).rejects.toThrow("not in this property");
    await expect(planInspection(w.managerA, plan({ scheduledFor: at(-3) }))).rejects.toThrow("has not passed");
    await expect(planInspection(w.managerB, plan())).rejects.toThrow();
    const both = await Promise.allSettled([planInspection(w.managerA, plan()), planInspection(w.managerA, plan())]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { id } = await db.roomInspection.findFirstOrThrow();
    await expect(getInspection(w.managerB, id)).rejects.toThrow("Not found");
    await expect(cancelInspection(w.managerB, id)).rejects.toThrow("Not found");
    expect((await listInspections(w.managerB, list())).total).toBe(0);
    expect((await listInspections(w.managerA, list())).total).toBe(1);
  });

  it("moves, reminds the day before and cancels, once each", async () => {
    await live(w.studentA, w.propertyA.rooms[0].beds[0].id);
    const { inspection } = await planInspection(w.managerA, plan());
    await moveInspection(w.managerA, inspection.id, at(1, "15:30"));
    const moved = await db.notification.findFirstOrThrow({ where: { type: "inspection.moved", channel: "IN_APP" } });
    expect(moved.body).toContain("15:30");
    // Planned only today, so a reminder now would be a second message on the same day.
    expect(await remindInspections(today())).toMatchObject({ inspections: 0 });
    await db.roomInspection.updateMany({ data: { createdAt: addDays(new Date(), -3) } });
    await remindInspections(today());
    await remindInspections(today());
    expect(await db.notification.count({ where: { type: "inspection.tomorrow", channel: "IN_APP" } })).toBe(1);
    await cancelInspection(w.managerA, inspection.id);
    expect(await db.notification.count({ where: { type: "inspection.cancelled", channel: "IN_APP" } })).toBe(1);
    await expect(cancelInspection(w.managerA, inspection.id)).rejects.toThrow("already finished");
    await expect(moveInspection(w.managerA, inspection.id, at(5))).rejects.toThrow("already finished");
  });

  it("derives the result from the checklist and cannot be completed twice", async () => {
    const { inspection } = await planInspection(w.managerA, plan({ checklist: ["Heating", "Window"] }));
    await expect(completeInspection(w.managerA, inspection.id, { findings: [], photoStorageKeys: [] })).rejects.toThrow("at least one point");
    await expect(completeInspection(w.managerA, inspection.id, { findings: [{ ok: false }], photoStorageKeys: [] })).rejects.toThrow("Describe what is wrong");
    const done = { findings: [{ ok: true }, { ok: false, note: "Does not close" }], photoStorageKeys: ["inspections/x.png"] };
    const both = await Promise.allSettled([completeInspection(w.managerA, inspection.id, done), completeInspection(w.managerA, inspection.id, done)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const saved = await getInspection(w.managerA, inspection.id);
    expect(saved).toMatchObject({ status: "COMPLETED", result: "ACTION_NEEDED", findings: "Window: Does not close", photos: [{ storageKey: "inspections/x.png" }] });
    expect(itemsOf(saved.checklist)).toEqual([{ label: "Heating", ok: true }, { label: "Window", ok: false, note: "Does not close" }]);
    // The photo follows the same rule as the record.
    await expect(photoUrl(w.managerA, "inspection", saved.photos[0].id)).resolves.toBeTruthy();
    await expect(photoUrl(w.managerB, "inspection", saved.photos[0].id)).rejects.toThrow("Not found");
    expect(await db.auditLog.count({ where: { action: "inspection.completed" } })).toBe(1);
  });

  it("starts one repair from the findings, never two", async () => {
    const { inspection } = await planInspection(w.managerA, plan({ roomId: w.propertyA.rooms[0].id, checklist: ["Heating"] }));
    const repair = { title: "Heating cold", category: "HEATING", priority: "HIGH" } as const;
    await expect(openRepair(w.managerA, inspection.id, repair)).rejects.toThrow("found a problem");
    await completeInspection(w.managerA, inspection.id, { findings: [{ ok: false, note: "Stays cold" }], photoStorageKeys: [] });
    expect(await db.automationEvent.count({ where: { type: "inspection.action_needed" } })).toBe(1);
    const both = await Promise.allSettled([openRepair(w.managerA, inspection.id, repair), openRepair(w.managerA, inspection.id, repair)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const requests = await db.maintenanceRequest.findMany();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ roomId: w.propertyA.rooms[0].id, priority: "HIGH" });
    expect(requests[0].description).toContain("Heating: Stays cold");
    expect((await getInspection(w.managerA, inspection.id)).maintenance?.id).toBe(requests[0].id);
    await runAutomations();
  });
});

describe("operations centre", () => {
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("adds up occupancy, rent, cleaning, repairs and moves from the live records", async () => {
    const stay = await live(w.studentA, w.propertyA.rooms[0].beds[0].id, [-10, 5]);
    await db.checkIn.create({ data: { allocationId: stay.id, roomId: w.propertyA.rooms[0].id, bedId: stay.bedId, studentId: w.studentA.id, propertyId: w.propertyA.id, checkInDate: today(), roomCondition: "Good", inventory: [] } });
    await db.invoice.deleteMany();
    const invoice = (number: string, status: "OVERDUE" | "PENDING", amountPaid = 0) => db.invoice.create({ data: { number, studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: today(), amount: 50000, amountPaid, status } });
    await invoice("I-1", "OVERDUE", 10000);
    await invoice("I-2", "PENDING");
    const task = (status: "VERIFIED" | "MISSED" | "ASSIGNED", days: number) => db.cleaningTask.create({ data: { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Kitchen", scheduledFor: addDays(new Date(), days), status } });
    await task("VERIFIED", -2);
    await task("MISSED", -3);
    await task("ASSIGNED", 3); // not due yet, so it does not count against anyone
    await db.maintenanceRequest.create({ data: { propertyId: w.propertyA.id, category: "HEATING", title: "Cold", description: "x", priority: "URGENT" } });
    await db.maintenanceRequest.create({ data: { propertyId: w.propertyA.id, category: "HEATING", title: "Old", description: "x", status: "CLOSED" } });
    await planInspection(w.managerA, plan());

    const beds = w.propertyA.rooms.flatMap((r) => r.beds).length;
    const { figures, rooms, departures, landlord } = await propertyOperations(w.managerA, w.propertyA.id).then((o) => ({ ...o, landlord: o.property.landlord }));
    expect(figures).toEqual({ beds, occupied: 1, occupancy: Math.round(100 / beds), overdue: 40000, unpaid: 90000, cleaning: { due: 2, done: 1, rate: 50 }, repairs: { open: 1, urgent: 1 }, arrivals: 0, departures: 1, inspections: 1 });
    expect(rooms.flatMap((r) => r.beds).find((b) => b.stay)?.stay).toMatchObject({ owed: 40000, student: { name: "student-a" } });
    expect(departures).toHaveLength(1);
    expect(landlord).not.toBeNull();
  });

  it("shows managers their own properties and only what they may see", async () => {
    await expect(propertyOperations(w.managerB, w.propertyA.id)).rejects.toThrow();
    const { rows } = await portfolioOperations(w.managerA, list());
    expect(rows.map((r) => r.id)).toEqual([w.propertyA.id]);
    expect((await portfolioOperations(w.admin, list())).total).toBe(2);
    const limited = { ...w.managerA, permissions: new Set(["properties.read"]) } as typeof w.managerA;
    const o = await propertyOperations(limited, w.propertyA.id);
    expect(o.figures).toMatchObject({ overdue: null, cleaning: null, repairs: null, arrivals: null });
    expect([o.arrivals, o.cleaning, o.repairs, o.inspections, o.property.landlord]).toEqual([null, null, null, null, null]);
  });
});
