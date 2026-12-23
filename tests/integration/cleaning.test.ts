import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { addDays, zonedDateTime } from "@/lib/format";
import {
  completeStudentCleaningTask,
  createCleaningSchedule,
  createCleaningTask,
  generateDueCleaningTasks,
  markMissedCleaning,
  nextOccurrence,
  setCleaningScheduleActive,
  toggleStudentChecklistItem,
  verifyCleaningTask,
} from "@/modules/cleaning/service";
import { makeWorld, resetDatabase } from "../helpers";

const TZ = "Europe/Berlin";
const at = (local: string) => zonedDateTime(local, TZ);

describe("cleaning schedules", () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  const weekly = (nextDueAt: Date, extra = {}) =>
    createCleaningSchedule(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Kitchen", frequency: "WEEKLY", nextDueAt, checklist: ["Floor"], ...extra });

  it("creates each turn once, however often the job runs", async () => {
    const start = new Date(Date.now() + 86_400_000);
    const schedule = await weekly(start);
    await generateDueCleaningTasks(addDays(start, 1));
    await generateDueCleaningTasks(addDays(start, 1));
    const tasks = await db.cleaningTask.findMany({ where: { scheduleId: schedule.id } });
    expect(new Set(tasks.map((t) => t.scheduledFor.getTime())).size).toBe(tasks.length);
  });

  it("creates turns a week ahead, so a reminder can go out the day before", async () => {
    const start = new Date(Date.now() + 3_600_000);
    const schedule = await weekly(start);
    await generateDueCleaningTasks(addDays(start, 1));
    const tasks = await db.cleaningTask.findMany({ where: { scheduleId: schedule.id }, orderBy: { scheduledFor: "asc" } });
    expect(tasks).toHaveLength(2);
    expect(tasks[1].scheduledFor.getTime()).toBeGreaterThan(addDays(start, 1).getTime());
  });

  it("keeps the local time across a clock change and the calendar day across short months", () => {
    // Germany moves to summer time on 28 March 2027.
    expect(nextOccurrence(at("2027-03-25T10:00"), "WEEKLY", TZ, null)).toEqual(at("2027-04-01T10:00"));
    const feb = nextOccurrence(at("2027-01-31T10:00"), "MONTHLY", TZ, 31);
    expect(feb).toEqual(at("2027-02-28T10:00"));
    expect(nextOccurrence(feb, "MONTHLY", TZ, 31)).toEqual(at("2027-03-31T10:00"));
  });

  it("skips turns that are already in the past after an outage instead of recording them as missed", async () => {
    const schedule = await weekly(new Date(Date.now() + 3_600_000));
    await db.cleaningTask.deleteMany({});
    await db.cleaningSchedule.update({ where: { id: schedule.id }, data: { nextDueAt: addDays(new Date(), -40) } });
    await generateDueCleaningTasks();
    const tasks = await db.cleaningTask.findMany();
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.scheduledFor.getTime() > Date.now() - 86_400_000)).toBe(true);
  });

  it("a paused schedule creates nothing; resuming continues from the next future turn", async () => {
    const schedule = await weekly(new Date(Date.now() + 3_600_000));
    await setCleaningScheduleActive(w.managerA, schedule.id, false);
    const before = await db.cleaningTask.count();
    await generateDueCleaningTasks(addDays(new Date(), 30));
    expect(await db.cleaningTask.count()).toBe(before);
    await expect(setCleaningScheduleActive(w.managerB, schedule.id, true)).rejects.toThrow();
    await setCleaningScheduleActive(w.managerA, schedule.id, true);
    await generateDueCleaningTasks(addDays(new Date(), 30));
    expect(await db.cleaningTask.count()).toBeGreaterThan(before);
  });
});

describe("missed and late cleaning", () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });
  const NOW = new Date("2027-03-10T12:00:00Z");
  const task = (day: string) =>
    createCleaningTask(w.managerA, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "Room clean", scheduledFor: at(`${day}T10:00`), checklist: ["Floor"] });

  it("marks a turn missed only after its day has passed, and tells the managers once", async () => {
    const yesterday = await task("2027-03-09");
    const today = await task("2027-03-10");
    expect(await markMissedCleaning(NOW)).toEqual({ missed: 1 });
    expect((await db.cleaningTask.findUniqueOrThrow({ where: { id: yesterday.id } })).status).toBe("MISSED");
    expect((await db.cleaningTask.findUniqueOrThrow({ where: { id: today.id } })).status).toBe("ASSIGNED");
    const alerts = () => db.notification.findMany({ where: { type: "cleaning.missed_alert", channel: "IN_APP" } });
    expect((await alerts()).map((n) => n.userId).sort()).toEqual([w.admin.userId, w.managerA.userId].sort());
    expect(await markMissedCleaning(NOW)).toEqual({ missed: 0 });
    expect(await alerts()).toHaveLength(2);
  });

  it("a student can still finish a turn late, but not one the manager closed as missed", async () => {
    const late = await task("2027-03-09");
    await markMissedCleaning(NOW);
    const [item] = await db.cleaningChecklist.findMany({ where: { taskId: late.id } });
    await toggleStudentChecklistItem(w.studentA.id, item.id, true);
    await completeStudentCleaningTask(w.studentA.id, late.id);
    const done = await db.cleaningTask.findUniqueOrThrow({ where: { id: late.id } });
    expect(done.status).toBe("COMPLETED");
    expect(done.missedReason).toBeTruthy(); // the history still shows it was late

    const closed = await task("2027-03-08");
    await verifyCleaningTask(w.managerA, closed.id, "MISSED", "Not done");
    await db.cleaningChecklist.updateMany({ where: { taskId: closed.id }, data: { isDone: true } });
    await expect(completeStudentCleaningTask(w.studentA.id, closed.id)).rejects.toThrow(/closed/);
  });

  it("tells the managers when a student finishes, and only finished work can be verified", async () => {
    const t = await task("2027-03-10");
    await expect(verifyCleaningTask(w.managerA, t.id, "VERIFIED")).rejects.toThrow(/completed/);
    await db.cleaningChecklist.updateMany({ where: { taskId: t.id }, data: { isDone: true } });
    await completeStudentCleaningTask(w.studentA.id, t.id);
    expect(await db.notification.count({ where: { type: "cleaning.completed", userId: w.managerA.userId, channel: "IN_APP" } })).toBe(1);
    await expect(completeStudentCleaningTask(w.studentA.id, t.id)).rejects.toThrow(/already/);
    await verifyCleaningTask(w.managerA, t.id, "VERIFIED");
  });
});

