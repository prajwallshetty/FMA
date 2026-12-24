import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as health } from "@/app/api/health/route";
import { db } from "@/lib/database/client";
import { addDays, addMonths, todayIn } from "@/lib/format";
import { getStorage } from "@/lib/integrations/storage";
import { saveSettings } from "@/lib/settings";
import { DOCUMENT_TYPES, IMAGE_TYPES, storeUpload } from "@/lib/uploads";
import { onRequestError } from "@/instrumentation";
import { JOB_NAMES, runDailyJobs, runJob, watchDailyJobs } from "@/modules/jobs/service";
import { runCheck } from "@/modules/verification/checks";
import { applyRetention, countDuePeople, saveRetention } from "@/modules/privacy/retention";
import { NextRequest } from "next/server";
import { approvedApplication, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
});
const today = () => todayIn("Europe/Berlin");
const file = (bytes: Uint8Array, name = "x.jpg") => new File([Buffer.from(bytes)], name);

describe("uploaded photos", () => {
  it("turns them upright, makes them smaller and removes the place they were taken", async () => {
    const photo = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#c33" } })
      .jpeg()
      .withExif({ IFD0: { Make: "SecretPhone" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 31/1 12/1" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const stored = await storeUpload(file(photo), "t", IMAGE_TYPES, "u1");
    const saved = await getStorage().get(stored.storageKey);
    const meta = await sharp(saved).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 1000, height: 2000 });
    expect(meta.exif).toBeUndefined();
    expect(Buffer.from(saved).toString("latin1")).not.toContain("SecretPhone");
    expect(stored.sizeBytes).toBe(saved.length);
    // Photographed documents keep the detail that small print needs.
    const paper = await storeUpload(file(photo), "t", DOCUMENT_TYPES, "u1");
    expect(await sharp(await getStorage().get(paper.storageKey)).metadata()).toMatchObject({ width: 1500, height: 3000 });
  });

  it("keeps small pictures at their size and refuses damaged ones and huge ones", async () => {
    const small = await sharp({ create: { width: 40, height: 20, channels: 4, background: "#0000" } }).png().toBuffer();
    expect(await sharp(await getStorage().get((await storeUpload(file(small), "t", IMAGE_TYPES, "u1")).storageKey)).metadata()).toMatchObject({ format: "png", width: 40, hasAlpha: true });
    await expect(storeUpload(file(small.subarray(0, 30)), "t", IMAGE_TYPES, "u1")).rejects.toThrow("cannot be read");
    // A few kilobytes on disk, 100 million pixels once unpacked.
    const bomb = await sharp({ create: { width: 10_000, height: 10_000, channels: 3, background: "#fff" } }).png({ compressionLevel: 9 }).toBuffer();
    await expect(storeUpload(file(bomb), "t", IMAGE_TYPES, "u1")).rejects.toThrow("cannot be read");
  });
});

describe("monitoring", () => {
  const ask = (secret?: string) => health(new NextRequest("http://localhost/api/health", secret ? { headers: { authorization: `Bearer ${secret}` } } : {}));

  it("tells a stranger only that the system is up, and a monitor what is broken", async () => {
    vi.stubEnv("CRON_SECRET", "c".repeat(40));
    expect(await (await ask()).json()).toEqual({ status: "ok" });
    expect(await (await ask("wrong")).json()).toEqual({ status: "ok" });
    const before = await ask("c".repeat(40));
    expect(before.status).toBe(503); // no job has ever run
    await runDailyJobs();
    await db.jobRun.create({ data: { job: "send-reminders", periodKey: "x", status: "SUCCEEDED" } });
    const after = await ask("c".repeat(40));
    expect(await after.json()).toMatchObject({ status: "ok" });
    expect(after.status).toBe(200);
    await db.notification.create({ data: { userId: w.admin.userId, channel: "EMAIL", type: "x", title: "Private title", body: "x", dedupeKey: "old", createdAt: addDays(new Date(), -1) } });
    const stuck = await ask("c".repeat(40));
    const text = await stuck.text();
    expect(stuck.status).toBe(503);
    expect(text).toContain("1 waiting for more than 6 hours");
    expect(text).not.toMatch(/Private title|@/);
    vi.unstubAllEnvs();
  });

  it("tells the admins once when a daily job fails, and when the jobs stop running", async () => {
    await saveSettings({ timeZone: "Nowhere/Broken" });
    expect(await runJob("mark-missed-cleaning", today())).toMatchObject({ failed: true });
    await runJob("mark-missed-cleaning", today());
    await saveSettings({ timeZone: "Europe/Berlin" });
    const alerts = (title: string) => db.notification.findMany({ where: { type: "system.alert", channel: "IN_APP", title } });
    expect((await alerts("A daily job failed")).map((n) => n.userId)).toEqual([w.admin.userId]);

    await runDailyJobs({ force: true });
    expect(await watchDailyJobs()).toEqual({ late: 0 });
    const later = addDays(new Date(), 2);
    expect(await watchDailyJobs(later)).toEqual({ late: JOB_NAMES.length });
    await watchDailyJobs(later);
    expect(await alerts("The daily jobs have stopped")).toHaveLength(1);
  });

  it("logs a server error without the private link of the page it happened on", async () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError(new Error("broken"), { path: "/student/very-private-token", method: "GET", headers: { cookie: "sams_session=abc" } }, { routerKind: "App Router", routePath: "/student/[token]", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined } as never);
    const line = String(written.mock.calls[0][0]);
    written.mockRestore();
    expect(line).toContain("/student/[token]");
    expect(line).toContain("broken");
    expect(line).not.toMatch(/very-private-token|sams_session/);
  });
});

describe("how long personal data is kept", () => {
  const off = { retentionApplicantMonths: 0, retentionFormerMonths: 0, retentionMessageMonths: 0, retentionIpMonths: 0 };
  const old = addMonths(new Date(), -13);
  const oldApplication = async (studentId: string, status: "REJECTED" | "SUBMITTED") => {
    await db.student.update({ where: { id: studentId }, data: { createdAt: old } });
    await db.studentApplication.deleteMany({ where: { studentId } });
    await db.studentApplication.create({ data: { studentId, propertyId: w.propertyA.id, status, createdAt: old, updatedAt: old } });
  };

  it("erases nothing until an admin sets a period", async () => {
    await oldApplication(w.studentA.id, "REJECTED");
    expect(await applyRetention()).toEqual({ erased: 0, waiting: 0, messages: 0, addresses: 0 });
    expect((await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } })).erasedAt).toBeNull();
  });

  it("erases rejected applicants after the period and leaves everyone else", async () => {
    await oldApplication(w.studentA.id, "REJECTED");
    await oldApplication(w.studentB.id, "SUBMITTED");
    await expect(saveRetention(w.admin, { ...off, retentionApplicantMonths: 12 }, false)).rejects.toThrow(/of 1 person would be erased/);
    await saveRetention(w.admin, { ...off, retentionApplicantMonths: 12 }, true);
    expect(await applyRetention()).toMatchObject({ erased: 1 });
    expect(await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } })).toMatchObject({ erasedAt: expect.any(Date), phone: null });
    expect((await db.student.findUniqueOrThrow({ where: { id: w.studentB.id } })).erasedAt).toBeNull();
    expect(await db.auditLog.count({ where: { action: "student.data_erased", actorLabel: "System" } })).toBe(1);
    expect(await applyRetention()).toMatchObject({ erased: 0 });
  });

  it("keeps residents, recent leavers and people who still owe something", async () => {
    const bed = w.propertyA.rooms[0].beds[0].id;
    const app = await approvedApplication(w.studentA.id, w.propertyA.id);
    const stay = await db.roomAllocation.create({ data: { studentId: w.studentA.id, bedId: bed, applicationId: app.id, status: "ACTIVE", startDate: addDays(today(), -900), endDate: addDays(today(), 30) } });
    const due = () => countDuePeople({ ...off, retentionFormerMonths: 12 });
    await db.$executeRaw`UPDATE "StudentApplication" SET "updatedAt" = ${old}, status = 'ACTIVE' WHERE id = ${app.id}`;
    expect(await due()).toBe(0);
    await db.roomAllocation.update({ where: { id: stay.id }, data: { status: "ENDED", endDate: addDays(today(), -30) } });
    expect(await due()).toBe(0);
    await db.roomAllocation.update({ where: { id: stay.id }, data: { endDate: addDays(today(), -400) } });
    expect(await due()).toBe(1);
    await saveSettings({ retentionFormerMonths: 12 });
    const invoice = await db.invoice.create({ data: { number: "I-1", studentId: w.studentA.id, propertyId: w.propertyA.id, description: "Rent", periodStart: today(), periodEnd: today(), issueDate: today(), dueDate: today(), amount: 100, status: "OVERDUE" } });
    expect(await applyRetention()).toMatchObject({ erased: 0, waiting: 1 });
    await db.invoice.update({ where: { id: invoice.id }, data: { status: "PAID", amountPaid: 100 } });
    expect(await applyRetention()).toMatchObject({ erased: 1, waiting: 0 });
    expect(await db.invoice.count()).toBe(1);
  });

  it("clears old message texts and internet addresses only", async () => {
    await saveSettings({ retentionMessageMonths: 12, retentionIpMonths: 3 });
    const message = (dedupeKey: string, createdAt: Date) => db.messageLog.create({ data: { studentId: w.studentA.id, body: "Dear Ana", toAddress: "+49151", status: "SENT", dedupeKey, createdAt, scheduledFor: createdAt, provider: "x" } });
    await message("old", old);
    await message("new", new Date());
    await db.auditLog.createMany({ data: [{ actorLabel: "x", action: "a", entityType: "User", ipAddress: "1.1.1.1", createdAt: old }, { actorLabel: "x", action: "b", entityType: "User", ipAddress: "2.2.2.2" }] });
    expect(await applyRetention()).toMatchObject({ messages: 1, addresses: 1 });
    expect((await db.messageLog.findMany({ orderBy: { createdAt: "asc" } })).map((m) => [m.body, m.toAddress])).toEqual([["Erased", null], ["Dear Ana", "+49151"]]);
    expect((await db.auditLog.findMany({ where: { action: { in: ["a", "b"] } }, orderBy: { action: "asc" } })).map((l) => l.ipAddress)).toEqual([null, "2.2.2.2"]);
  });

  it("says when the privacy notice and imprint are missing", async () => {
    expect(await runCheck("legal")).toMatchObject({ status: "BLOCKED", actual: expect.stringContaining("privacy notice and imprint") });
    await saveSettings({ privacyNotice: "We keep…", imprint: "Company" });
    expect(await runCheck("legal")).toMatchObject({ status: "PASS" });
  });
});
