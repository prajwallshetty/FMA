import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { deliverNotifications, notify } from "@/modules/notifications/service";
import {
  addInspectionPhoto,
  addStudentCleaningPhoto,
  completeStudentCleaningTask,
  createCleaningSchedule,
  createCleaningTask,
  generateDueCleaningTasks,
  getCleaningTask,
  studentCleaningTasks,
  toggleStudentChecklistItem,
  verifyCleaningTask,
} from "@/modules/cleaning/service";
import {
  addMaintenanceNote,
  addMaintenancePhoto,
  assignTechnician,
  createMaintenance,
  createStudentPortalMaintenance,
  getMaintenance,
  setMaintenancePriority,
  updateMaintenanceStatus,
} from "@/modules/maintenance/service";
import { allocateRoom } from "@/modules/allocations/service";
import { NotFoundError } from "@/lib/errors";
import { sniffFile } from "@/lib/integrations/storage";
import { storeUpload } from "@/lib/uploads";
import { csvCell } from "@/modules/reports/service";
import { approvedApplication, makeStudent, makeWorld, resetDatabase, term } from "../helpers";

type World = Awaited<ReturnType<typeof makeWorld>>;

describe("cleaning workflow (student-assigned)", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.managerA, { applicationId: app.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
  });

  const task = () =>
    createCleaningTask(w.managerA, {
      propertyId: w.propertyA.id,
      roomId: w.propertyA.rooms[0].id,
      studentId: w.studentA.id,
      title: "Room 101 weekly clean",
      scheduledFor: new Date(),
      checklist: [],
    });

  it("assigns to a student, completes checklist and photo, and passes manager verification", async () => {
    const created = await task();
    expect(created.status).toBe("ASSIGNED");
    expect(await db.notification.count({ where: { studentId: w.studentA.id, type: "cleaning.assigned", channel: "EMAIL" } })).toBe(1);

    const items = await db.cleaningChecklist.findMany({ where: { taskId: created.id } });
    expect(items.map((i) => i.label)).toContain("Bins emptied");

    await expect(completeStudentCleaningTask(w.studentA.id, created.id)).rejects.toThrow(/checklist/);
    for (const item of items) await toggleStudentChecklistItem(w.studentA.id, item.id, true);
    await addStudentCleaningPhoto(w.studentA.id, created.id, "AFTER", "c/after.png");
    await completeStudentCleaningTask(w.studentA.id, created.id, "All spotless");

    expect((await getCleaningTask(w.managerA, created.id)).status).toBe("COMPLETED");
    await addInspectionPhoto(w.managerA, created.id, "c/inspect.png");
    await verifyCleaningTask(w.managerA, created.id, "VERIFIED", "Looks great");
    const verified = await getCleaningTask(w.managerA, created.id);
    expect(verified).toMatchObject({ status: "VERIFIED", completionNote: "All spotless" });
    expect((await studentCleaningTasks(w.studentA.id))[0].status).toBe("VERIFIED");
  });

  it("isolates tasks between students and managers", async () => {
    const created = await task();
    await expect(completeStudentCleaningTask(w.studentB.id, created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getCleaningTask(w.managerB, created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createCleaningTask(w.managerB, { propertyId: w.propertyA.id, studentId: w.studentA.id, title: "x", scheduledFor: new Date(), checklist: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("generates due tasks from schedules and records missed cleanings", async () => {
    const sched = await createCleaningSchedule(w.managerA, {
      propertyId: w.propertyA.id,
      roomId: w.propertyA.rooms[0].id,
      studentId: w.studentA.id,
      title: "Scheduled Clean",
      frequency: "WEEKLY",
      nextDueAt: new Date(Date.now() - 60_000),
      checklist: ["Kitchen wiped"],
    });
    // Creating the schedule already made its turns; the nightly job must not repeat them.
    expect((await generateDueCleaningTasks()).created).toBe(0);

    const generatedTask = await db.cleaningTask.findFirstOrThrow({ where: { scheduleId: sched.id }, orderBy: { scheduledFor: "asc" } });
    await verifyCleaningTask(w.managerA, generatedTask.id, "MISSED", "Trash overflowing");
    const missed = await getCleaningTask(w.managerA, generatedTask.id);
    expect(missed.status).toBe("MISSED");
    expect(missed.missedReason).toBe("Trash overflowing");
  });
});

describe("maintenance workflow", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
    const application = await approvedApplication(w.studentA.id, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
  });

  it("runs from REPORTED to CLOSED, notifying both sides", async () => {
    const { generateAccessLink } = await import("@/modules/access/service");
    const link = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: false });
    const request = await createStudentPortalMaintenance(w.studentA.id, link.id, w.studentA.email, {
      category: "PLUMBING",
      priority: "HIGH",
      title: "Leak",
      description: "Under sink",
    });
    expect(request.status).toBe("REPORTED");
    expect(await db.notification.count({ where: { userId: w.managerA.userId, type: "maintenance.created", channel: "IN_APP" } })).toBe(1);

    await updateMaintenanceStatus(w.managerA, request.id, "REVIEWED");
    await setMaintenancePriority(w.managerA, request.id, "HIGH");
    await assignTechnician(w.managerA, request.id, { technicianName: "Karl", technicianPhone: "+49" });
    await updateMaintenanceStatus(w.managerA, request.id, "IN_PROGRESS");
    await addMaintenancePhoto(w.managerA, request.id, "COMPLETION", "m/after.png");
    await updateMaintenanceStatus(w.managerA, request.id, "RESOLVED");
    await updateMaintenanceStatus(w.managerA, request.id, "CLOSED");

    const final = await getMaintenance(w.managerA, request.id);
    expect(final.status).toBe("CLOSED");
    expect(final.resolvedAt).toBeTruthy();
    expect(final.events.length).toBeGreaterThanOrEqual(4);
    expect(await db.notification.count({ where: { studentId: w.studentA.id, type: "maintenance.updated" } })).toBeGreaterThanOrEqual(4);
  });

  it("rejects illegal status transitions", async () => {
    const request = await createMaintenance(w.managerA, { propertyId: w.propertyA.id, category: "GENERAL", title: "t", description: "d" });
    await expect(updateMaintenanceStatus(w.managerA, request.id, "CLOSED")).rejects.toThrow(/Cannot move/);
  });

  it("hides internal notes in portal list while exposing public notes", async () => {
    const { generateAccessLink } = await import("@/modules/access/service");
    const link = await generateAccessLink(w.managerA, { subjectType: "STUDENT", subjectId: w.studentA.id, sendEmail: false });
    const request = await createStudentPortalMaintenance(w.studentA.id, link.id, w.studentA.email, {
      category: "GENERAL",
      priority: "MEDIUM",
      title: "t",
      description: "d",
    });
    await addMaintenanceNote(w.managerA, request.id, "secret note", true);
    await addMaintenanceNote(w.managerA, request.id, "public note", false);
    const { studentPortalMaintenanceList } = await import("@/modules/maintenance/service");
    const portalList = await studentPortalMaintenanceList(w.studentA.id);
    expect(portalList[0].events.map((e) => e.message)).not.toContain("secret note");
    expect(portalList[0].events.map((e) => e.message)).toContain("public note");
    expect((await getMaintenance(w.managerA, request.id)).events.map((e) => e.message)).toContain("secret note");
  });
});

describe("notifications", () => {
  beforeEach(resetDatabase);

  it("deduplicates and honours WhatsApp opt-in for students", async () => {
    const student = await makeStudent("notice-student");
    await db.student.update({ where: { id: student.id }, data: { phone: "+4915155500000", whatsappOptIn: false } });
    const notice = { studentId: student.id, type: "t", title: "T", body: "B", dedupeKey: "k1" };
    await notify(notice);
    await notify(notice);
    expect(await db.notification.count()).toBe(2);
    await db.student.update({ where: { id: student.id }, data: { whatsappOptIn: true } });
    await notify({ ...notice, dedupeKey: "k2" });
    expect(await db.messageLog.count({ where: { studentId: student.id } })).toBe(1);
    expect(await db.notification.count({ where: { status: "SENT" } })).toBe(4);
  });

  it("never delivers one email twice when runs overlap", async () => {
    const student = await makeStudent("overlap-student");
    await db.notification.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({ studentId: student.id, channel: "EMAIL" as const, type: "t", title: "T", body: "B", dedupeKey: `x${i}` })),
    });
    const results = await Promise.all([deliverNotifications(), deliverNotifications(), deliverNotifications()]);
    expect(results.reduce((s, r) => s + r.sent, 0)).toBe(5);
  });
});

describe("upload validation", () => {
  beforeEach(resetDatabase);

  it("detects type from content, not the claimed name", async () => {
    const student = await makeStudent("upload-student");
    expect(sniffFile(new Uint8Array(Buffer.from("%PDF-1.7 hello")))?.type).toBe("application/pdf");
    const html = new File(["<script>alert(1)</script>"], "invoice.pdf", { type: "application/pdf" });
    await expect(storeUpload(html, "x", ["application/pdf"], student.id)).rejects.toThrow(/not allowed/);
    const big = new File([new Uint8Array(5 * 1024 * 1024)], "big.pdf");
    await expect(storeUpload(big, "x", ["application/pdf"], student.id)).rejects.toThrow(/4 MB/);
    await expect(storeUpload(null, "x", ["application/pdf"], student.id)).rejects.toThrow(/Choose/);
    const pdf = new File(["%PDF-1.7 hello"], "../../etc/passwd.pdf");
    const stored = await storeUpload(pdf, "x", ["application/pdf"], student.id);
    expect(stored.storageKey).toMatch(/^x\/[0-9a-f-]+\.pdf$/);
  });
});

it("neutralises spreadsheet formulas in CSV exports", () => {
  expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
  expect(csvCell("+49 151")).toBe(`"'+49 151"`);
  expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
  expect(csvCell(12)).toBe('"12"');
});
