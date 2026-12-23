import { existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { ForbiddenError } from "@/lib/errors";
import { getStorage } from "@/lib/integrations/storage";
import { sandboxDir } from "@/lib/integrations/sandbox";
import { erasePersonalData, exportPersonalData } from "@/modules/privacy/service";
import { issuePortalToken, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
});

const stored = async (key: string) => { await getStorage().put(key, new TextEncoder().encode("%PDF-1.7"), "application/pdf"); return path.join(sandboxDir(), "uploads", key); };
const version = (storageKey: string) => ({ create: { version: 1, storageKey, fileName: "f.pdf", mimeType: "application/pdf", sizeBytes: 8, sha256: "x" } });

describe("personal data requests", () => {
  it("only an admin can export or erase, and both are recorded", async () => {
    await expect(exportPersonalData(w.managerA, "student", w.studentA.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(erasePersonalData(w.managerA, "student", w.studentA.id)).rejects.toBeInstanceOf(ForbiddenError);
    const data = await exportPersonalData(w.admin, "student", w.studentA.id);
    expect(data.record).toMatchObject({ email: w.studentA.email, invoices: [], documents: [] });
    expect(JSON.stringify(data)).not.toMatch(/tokenHash|codeHash|storageKey/);
    expect(JSON.stringify(data)).not.toContain(w.studentB.email);
    expect(await db.auditLog.count({ where: { action: "student.data_exported", entityId: w.studentA.id } })).toBe(1);
  });

  it("erases identity, ID files and the private link, and keeps financial records", async () => {
    const id = w.studentA.id;
    await db.student.update({ where: { id }, data: { phone: "+491515550000", photoKey: "students/p.png" } });
    const token = await issuePortalToken(w.admin, "STUDENT", id);
    expect(token).toBeTruthy();
    const passport = await stored("students/passport.pdf");
    const photo = await stored("students/p.png");
    const receipt = await stored("students/receipt.pdf");
    await db.document.create({ data: { title: "Passport", category: "STUDENT_ID", studentId: id, versions: version("students/passport.pdf") } });
    await db.document.create({ data: { title: "Receipt", category: "PAYMENT_RECEIPT", studentId: id, versions: version("students/receipt.pdf") } });
    await db.studentNote.create({ data: { studentId: id, body: "private" } });

    await erasePersonalData(w.admin, "student", id);
    const after = await db.student.findUniqueOrThrow({ where: { id }, include: { accessTokens: true, staffNotes: true, notifications: true, documents: true } });
    expect(after).toMatchObject({ phone: null, photoKey: null, accessTokens: [], staffNotes: [], notifications: [] });
    expect(after.name).toMatch(/^Former student/);
    expect(after.email).toBe(`erased-${id}@erased.invalid`);
    expect(after.documents.map((d) => d.title)).toEqual(["Receipt"]);
    expect([existsSync(passport), existsSync(photo), existsSync(receipt)]).toEqual([false, false, true]);
    await expect(erasePersonalData(w.admin, "student", id)).rejects.toThrow(/already/);
  });

  it("refuses to erase someone with an open tenancy matter, and says why", async () => {
    await db.studentApplication.create({ data: { studentId: w.studentA.id, propertyId: w.propertyA.id, status: "UNDER_REVIEW" } });
    await expect(erasePersonalData(w.admin, "student", w.studentA.id)).rejects.toThrow(/open application/);
    await expect(erasePersonalData(w.admin, "landlord", w.landlordA.id)).rejects.toThrow(/still has properties/);
  });
});
