import { beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "@/lib/auth/crypto";
import { resolveSession, issueSession } from "@/lib/auth/resolve";
import { db } from "@/lib/database/client";
import { NotFoundError } from "@/lib/errors";
import { addDays } from "@/lib/format";
import { parseList } from "@/lib/list";
import { allocateRoom } from "@/modules/allocations/service";
import { photoUrl } from "@/modules/documents/service";
import { createAccessLink, previewAccessLink, redeemAccessLink, revokeAccessLink, accessLinkStatus } from "@/modules/students/access-link";
import { listStudentOverview, paymentState, studentsCsv } from "@/modules/students/overview";
import { activityData, financialData, studentCore } from "@/modules/students/profile";
import { addStudentNote } from "@/modules/students/service";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

const list = (raw = {}) => parseList(raw, { sortable: ["name", "createdAt", "institution"], defaultSort: "createdAt" });
const tokenOf = (url: string) => url.split("/access/")[1];

describe("student access links", () => {
  beforeEach(resetDatabase);

  it("issues a link, stores only its hash, and shows the raw token once", async () => {
    const w = await makeWorld();
    const { url } = await createAccessLink(w.admin, w.studentA.studentId!);
    const token = tokenOf(url);
    const row = await db.studentAccessLink.findFirstOrThrow({ where: { studentId: w.studentA.studentId! } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect((await accessLinkStatus(w.admin, w.studentA.studentId!)).state).toBe("active");
  });

  it("creating a new link retires the old one", async () => {
    const w = await makeWorld();
    const first = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    const second = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    expect(await previewAccessLink(first, "9.9.9.1")).toBeNull();
    expect(await previewAccessLink(second, "9.9.9.1")).not.toBeNull();
  });

  it("previewing never uses the link up; redeeming records the use", async () => {
    const w = await makeWorld();
    const token = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    await previewAccessLink(token, "9.9.9.2");
    await previewAccessLink(token, "9.9.9.2");
    expect((await db.studentAccessLink.findFirstOrThrow({})).useCount).toBe(0);
    const userId = await redeemAccessLink(token, "9.9.9.2");
    expect(userId).toBe(w.studentA.userId);
    const used = await db.studentAccessLink.findFirstOrThrow({});
    expect(used.useCount).toBe(1);
    expect(used.lastUsedAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { action: "student.access_link_used" } })).toBe(1);
    // The session it leads to is the student's own and nothing more.
    const { token: sessionToken } = await issueSession(userId);
    const state = await resolveSession(sessionToken);
    expect(state.kind === "active" && state.actor.role).toBe("STUDENT");
  });

  it("rejects revoked, expired, malformed and suspended-account links", async () => {
    const w = await makeWorld();
    const token = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    await revokeAccessLink(w.admin, w.studentA.studentId!);
    await expect(redeemAccessLink(token, "9.9.9.3")).rejects.toThrow(/no longer valid/);

    const fresh = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    await db.studentAccessLink.updateMany({ where: { revokedAt: null }, data: { expiresAt: addDays(new Date(), -1) } });
    await expect(redeemAccessLink(fresh, "9.9.9.3")).rejects.toThrow(/no longer valid/);
    expect(await previewAccessLink("short", "9.9.9.3")).toBeNull();
    expect(await previewAccessLink("../../etc/passwd", "9.9.9.3")).toBeNull();

    const again = tokenOf((await createAccessLink(w.admin, w.studentA.studentId!)).url);
    await db.user.update({ where: { id: w.studentA.userId }, data: { isActive: false } });
    expect(await previewAccessLink(again, "9.9.9.3")).toBeNull();
  });

  it("only people who can see the student may issue a link", async () => {
    const w = await makeWorld();
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    const { startDate, endDate } = term();
    await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 0 });
    await expect(createAccessLink(w.staffB, w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(createAccessLink(w.studentB, w.studentA.studentId!)).rejects.toThrow();
    await expect(createAccessLink(w.landlordA, w.studentA.studentId!)).rejects.toThrow();
    expect(await createAccessLink(w.staffA, w.studentA.studentId!)).toHaveProperty("url");
  });
});

describe("student register and profile", () => {
  beforeEach(resetDatabase);

  async function seeded() {
    const w = await makeWorld();
    const a = await approvedApplication(w.studentA.studentId!, w.propertyA.id);
    const { startDate, endDate } = term();
    const allocation = await allocateRoom(w.staffA, { applicationId: a.id, bedId: w.propertyA.rooms[0].beds[0].id, startDate, endDate, depositAmount: 20000 });
    await db.invoice.create({
      data: { number: "INV-OVERDUE", studentId: w.studentA.studentId!, propertyId: w.propertyA.id, description: "Rent", periodStart: startDate, periodEnd: startDate, issueDate: startDate, dueDate: addDays(startDate, -3), amount: 60000, status: "OVERDUE" },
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
    const a = rows.find((r) => r.id === w.studentA.studentId)!;
    expect(a.property).toBe(w.propertyA.name);
    expect(a.room).toContain("101");
    expect(a.rent?.amount).toBe(60000);
    expect(a.payment).toBe("OVERDUE");
    expect(a.agreement).toBeTruthy();
    expect(rows.find((r) => r.id === w.studentB.studentId)!.property).toBeNull();

    const overdue = await listStudentOverview(w.admin, list({ payment: "OVERDUE" }));
    expect(overdue.rows.map((r) => r.id)).toEqual([w.studentA.studentId]);
    const byProperty = await listStudentOverview(w.admin, list({ property: w.propertyA.id }));
    expect(byProperty.rows.map((r) => r.id)).toEqual([w.studentA.studentId]);
    const nothing = await listStudentOverview(w.admin, list({ property: w.propertyB.id }));
    expect(nothing.total).toBe(0);
  });

  it("keeps the register inside each staff member's properties", async () => {
    const { w } = await seeded();
    const forB = await listStudentOverview(w.staffB, list());
    expect(forB.rows.map((r) => r.id)).not.toContain(w.studentA.studentId);
    await expect(studentCore(w.staffB, w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(financialData(w.staffB, w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(activityData(w.staffB, w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listStudentOverview(w.landlordA, list())).rejects.toThrow();
  });

  it("builds the financial summary and an activity timeline", async () => {
    const { w } = await seeded();
    const f = await financialData(w.staffA, w.studentA.studentId!);
    expect(f.overdue).toBe(60000);
    expect(f.overdueCount).toBe(1);
    expect(f.agreement?.depositAmount).toBe(20000);
    const { events } = await activityData(w.staffA, w.studentA.studentId!);
    const titles = events.map((e) => e.title);
    expect(titles).toContain("Application submitted");
    expect(titles).toContain("Room allocated");
    expect(events.every((e, i) => i === 0 || events[i - 1].at >= e.at)).toBe(true);
  });

  it("exports a safe CSV that matches the list and neutralises formulas", async () => {
    const { w } = await seeded();
    await db.user.update({ where: { id: w.studentB.userId }, data: { name: "=HYPERLINK(\"http://evil\")" } });
    const { rows } = await listStudentOverview(w.admin, list(), { all: true });
    const csv = studentsCsv(rows);
    expect(csv.split("\r\n")[0]).toContain("Monthly rent (EUR)");
    expect(csv).toContain("600.00");
    expect(csv).toContain(`"'=HYPERLINK`);
    expect(csv).not.toContain(`"=HYPERLINK`);
  });

  it("stores notes against the student, scoped and audited", async () => {
    const { w } = await seeded();
    await addStudentNote(w.staffA, w.studentA.studentId!, "Prefers email in the evening");
    expect(await db.studentNote.count({ where: { studentId: w.studentA.studentId! } })).toBe(1);
    await expect(addStudentNote(w.staffB, w.studentA.studentId!, "nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(addStudentNote(w.studentA, w.studentA.studentId!, "self")).rejects.toThrow();
    expect(await db.auditLog.count({ where: { action: "student.note_added" } })).toBe(1);
  });

  it("serves a student photo only to people who may see that student", async () => {
    const { w } = await seeded();
    await db.user.update({ where: { id: w.studentA.userId }, data: { photoKey: "students/x/photo/a.png" } });
    await expect(photoUrl(w.staffB, "student", w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(photoUrl(w.studentB, "student", w.studentA.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(photoUrl(w.staffA, "student", w.studentB.studentId!)).rejects.toBeInstanceOf(NotFoundError);
    expect(typeof (await photoUrl(w.studentA, "student", w.studentA.studentId!))).toBe("string");
  });
});
