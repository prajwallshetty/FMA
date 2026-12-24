import { inflateSync } from "node:zlib";
import { PDFDocument, PDFRawStream } from "pdf-lib";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { NotFoundError } from "@/lib/errors";
import { getStorage } from "@/lib/integrations/storage";
import { generateAccessLink, requireStudentPortal, revokeAccessLinks, sendPortalVerificationCode, verifyAndConsumePortalCode } from "@/modules/access/service";
import { allocateRoom } from "@/modules/allocations/service";
import { cancelContract, contractHistory, createCustomContract, expireContracts, markContractViewed, portalDeclineContract, portalSignContract, reissueContract, sendContract, verifySignedDocument } from "@/modules/contracts/service";
import { addDocumentVersion, createDocumentTemplate, deleteDocument, portalDocumentDownloadUrl } from "@/modules/documents/service";
import { saveSettings } from "@/lib/settings";
import { approvedApplication, makeWorld, resetDatabase, term } from "../helpers";

type World = Awaited<ReturnType<typeof makeWorld>>;
type Party = "STUDENT" | "LANDLORD";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const upload = { storageKey: "x/y.pdf", fileName: "y.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "0" };

const person = (w: World, party: Party, who: "A" | "B" = "A") => {
  if (party === "STUDENT") {
    const s = w[`student${who}`];
    return { id: s.id, name: s.name, email: s.email };
  }
  const l = w[`landlord${who}`];
  return { id: l.id, name: l.contactName, email: l.email };
};

async function portal(w: World, party: Party, who: "A" | "B" = "A") {
  const link = await generateAccessLink(w.admin, { subjectType: party, subjectId: person(w, party, who).id, sendEmail: false });
  return { tokenId: link.id, token: link.path.split("/").pop()! };
}

async function code(token: string, party: Party, contractId: string) {
  return (await sendPortalVerificationCode(token, party, `SIGN_${contractId}`, "1.1.1.1")).previewCode!;
}

async function sign(w: World, party: Party, contractId: string, extra: { who?: "A" | "B"; signatureImage?: string } = {}) {
  const p = await portal(w, party, extra.who);
  const me = person(w, party, extra.who);
  await portalSignContract({
    contractId, accessTokenId: p.tokenId, signerType: party, subjectId: me.id, signerName: me.name, signerEmail: me.email, signatureText: me.name,
    signatureImage: extra.signatureImage, verificationCode: await code(p.token, party, contractId), ipAddress: "1.1.1.1", userAgent: "vitest",
  });
}

async function decline(w: World, party: Party, contractId: string, reason?: string, verificationCode?: string) {
  const p = await portal(w, party);
  const me = person(w, party);
  const real = await code(p.token, party, contractId);
  return portalDeclineContract({ contractId, accessTokenId: p.tokenId, signerType: party, subjectId: me.id, signerEmail: me.email, reason, verificationCode: verificationCode ?? real, ipAddress: "1.1.1.1" });
}

async function tenancy(w: World) {
  const application = await approvedApplication(w.studentA.id, w.propertyA.id);
  const allocation = await allocateRoom(w.managerA, { applicationId: application.id, bedId: w.propertyA.rooms[0].beds[0].id, ...term(), depositAmount: 50000 });
  const contract = await db.contract.findFirstOrThrow({ where: { agreement: { allocationId: allocation.id } } });
  await sendContract(w.managerA, contract.id);
  return { allocation, contract };
}

const latest = async (contractId: string) => {
  const document = await db.document.findFirstOrThrow({ where: { contractId }, include: { versions: { orderBy: { version: "desc" } } } });
  return { document, version: document.versions[0], bytes: await getStorage().get(document.versions[0].storageKey) };
};

/** The text drawn on the pages. Fonts are subset, so glyph ids are mapped back through each font's ToUnicode table. */
async function pdfText(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const streams: string[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    try {
      streams.push(inflateSync(object.contents).toString("latin1"));
    } catch {
      streams.push(Buffer.from(object.contents).toString("latin1"));
    }
  }
  const maps = streams.filter((s) => s.includes("beginbfchar")).map((s) => new Map([...s.matchAll(/<([0-9a-f]{4})> <([0-9a-f]+)>/gi)].map((m) => [m[1].toLowerCase(), Buffer.from(m[2], "hex").swap16().toString("utf16le")])));
  const content = streams.filter((s) => / Tj/.test(s));
  return content.flatMap((s) => [...s.matchAll(/<([0-9a-f]+)> Tj/gi)].map((m) => maps.map((map) => (m[1].match(/.{4}/g) ?? []).map((g) => map.get(g.toLowerCase()) ?? "").join("")).join("|"))).join("\n");
}

describe("e-signature", () => {
  let w: World;
  beforeEach(async () => {
    await resetDatabase();
    w = await makeWorld();
  });

  it("needs both the student and the landlord before the agreement is signed and the tenancy starts", async () => {
    const { allocation, contract } = await tenancy(w);
    const pending = await db.signature.findMany({ where: { contractId: contract.id }, orderBy: { signerType: "asc" } });
    expect(pending.map((s) => [s.signerType, s.status])).toEqual([["STUDENT", "PENDING"], ["LANDLORD", "PENDING"]]);

    await sign(w, "STUDENT", contract.id);
    expect(await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).toMatchObject({ status: "PARTIALLY_SIGNED", signedAt: null });
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("RESERVED");
    expect(await db.rentSchedule.count()).toBe(0);
    // The landlord is told it is their turn.
    expect(await db.notification.count({ where: { landlordId: w.landlordA.id, type: "contract.awaiting_signature" } })).toBeGreaterThan(0);

    await sign(w, "LANDLORD", contract.id);
    expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("SIGNED");
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("ACTIVE");
    expect(await db.rentSchedule.count()).toBe(1);
  });

  it("records evidence for each signature and keeps every version of the PDF intact", async () => {
    const { contract } = await tenancy(w);
    const draft = await latest(contract.id);
    await sign(w, "STUDENT", contract.id, { signatureImage: PNG });
    await sign(w, "LANDLORD", contract.id);

    const { document, version, bytes } = await latest(contract.id);
    expect(document.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(sha256(bytes)).toBe(version.sha256);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe((await PDFDocument.load(draft.bytes)).getPageCount() + 2);

    const [student, landlord] = await db.signature.findMany({ where: { contractId: contract.id }, orderBy: { signedAt: "asc" } });
    expect(student).toMatchObject({ signerType: "STUDENT", status: "SIGNED", ipAddress: "1.1.1.1", userAgent: "vitest", verificationMethod: "EMAIL_OTP", documentSha256: document.versions[1].sha256 });
    expect(student.signatureImageKey).toBeTruthy();
    expect((student.certificateJson as { sourceSha256: string }).sourceSha256).toBe(draft.version.sha256);
    expect((landlord.certificateJson as { sourceSha256: string }).sourceSha256).toBe(document.versions[1].sha256);

    expect(await verifySignedDocument(w.managerA, contract.id)).toEqual({ intact: true, checked: 2 });
    const history = (await contractHistory(w.managerA, contract.id)).map((h) => h.action);
    for (const step of ["contract.sent", "contract.signed", "contract.completed"]) expect(history).toContain(step);
  });

  it("detects a signed file that was changed in storage", async () => {
    const { contract } = await tenancy(w);
    await sign(w, "STUDENT", contract.id);
    const { version } = await latest(contract.id);
    await getStorage().put(version.storageKey, Buffer.from("%PDF-1.7 changed"), "application/pdf");
    expect((await verifySignedDocument(w.managerA, contract.id)).intact).toBe(false);
  });

  it("does not let staff replace or delete a document that carries a signature", async () => {
    const { contract } = await tenancy(w);
    await sign(w, "STUDENT", contract.id);
    const { document } = await latest(contract.id);
    await expect(deleteDocument(w.admin, document.id)).rejects.toThrow(/signed/i);
    await expect(addDocumentVersion(w.admin, document.id, upload)).rejects.toThrow(/signed/i);
    await expect(cancelContract(w.managerA, contract.id)).resolves.toBeUndefined(); // still open, so it may be withdrawn
  });

  it("refuses a second signature from the same person with a clear reason, even at the same moment", async () => {
    const { contract } = await tenancy(w);
    const p = await portal(w, "STUDENT");
    const me = person(w, "STUDENT");
    const attempt = (verificationCode: string) =>
      portalSignContract({ contractId: contract.id, accessTokenId: p.tokenId, signerType: "STUDENT", subjectId: me.id, signerName: me.name, signerEmail: me.email, signatureText: me.name, verificationCode, ipAddress: "1.1.1.1" });
    const otp = await code(p.token, "STUDENT", contract.id);
    const results = await Promise.allSettled([attempt(otp), attempt(otp), attempt(otp)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await latest(contract.id)).document.currentVersion).toBe(2);
    await expect(sign(w, "STUDENT", contract.id)).rejects.toThrow(/already signed/i);
    expect((await latest(contract.id)).document.currentVersion).toBe(2);
  });

  it("keeps both signatures when the two parties sign at the same moment", async () => {
    const { contract } = await tenancy(w);
    await Promise.all([sign(w, "STUDENT", contract.id), sign(w, "LANDLORD", contract.id)]);
    expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("SIGNED");
    expect((await latest(contract.id)).document.currentVersion).toBe(3);
    expect((await verifySignedDocument(w.managerA, contract.id)).intact).toBe(true);
  });

  it("never attaches one person's signature or code to another's agreement", async () => {
    const { contract } = await tenancy(w);
    await expect(sign(w, "STUDENT", contract.id, { who: "B" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(sign(w, "LANDLORD", contract.id, { who: "B" })).rejects.toBeInstanceOf(NotFoundError);

    // A code asked for one agreement does not sign another.
    const other = await createCustomContract(w.admin, { type: "OTHER", title: "House rules", studentId: w.studentA.id, propertyId: w.propertyA.id });
    await sendContract(w.admin, other.id);
    const p = await portal(w, "STUDENT");
    const me = person(w, "STUDENT");
    const otp = await code(p.token, "STUDENT", other.id);
    await expect(
      portalSignContract({ contractId: contract.id, accessTokenId: p.tokenId, signerType: "STUDENT", subjectId: me.id, signerName: me.name, signerEmail: me.email, signatureText: me.name, verificationCode: otp, ipAddress: "1.1.1.1" }),
    ).rejects.toThrow(/code/i);
    expect(await db.signature.count({ where: { status: "SIGNED" } })).toBe(0);
  });

  it("refuses expired and withdrawn agreements, and expired or revoked links", async () => {
    const { contract } = await tenancy(w);
    await db.contract.update({ where: { id: contract.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(sign(w, "STUDENT", contract.id)).rejects.toThrow(/expired/i);
    await expireContracts();
    await expect(sign(w, "STUDENT", contract.id)).rejects.toThrow(/expired/i);

    const second = await createCustomContract(w.admin, { type: "OTHER", title: "Rules", studentId: w.studentA.id });
    await sendContract(w.admin, second.id);
    await cancelContract(w.admin, second.id);
    await expect(sign(w, "STUDENT", second.id)).rejects.toThrow(/withdrawn/i);

    const p = await portal(w, "STUDENT");
    await revokeAccessLinks(w.admin, "STUDENT", w.studentA.id);
    expect(await requireStudentPortal(p.token)).toBeNull();
    await expect(sendPortalVerificationCode(p.token, "STUDENT", `SIGN_${contract.id}`)).rejects.toThrow(/invalid|expired/i);
    const q = await portal(w, "STUDENT");
    await db.accessToken.update({ where: { id: q.tokenId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await requireStudentPortal(q.token)).toBeNull();
  });

  it("withdraws the agreement when a party declines, keeps their reason and tells staff and the other signer", async () => {
    const { allocation, contract } = await tenancy(w);
    await sign(w, "STUDENT", contract.id);
    await expect(decline(w, "LANDLORD", contract.id, "no", "000000")).rejects.toThrow();
    expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("PARTIALLY_SIGNED");

    await decline(w, "LANDLORD", contract.id, "The rent is wrong");
    expect(await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).toMatchObject({ status: "CANCELLED", signedAt: null });
    expect(await db.signature.findFirstOrThrow({ where: { contractId: contract.id, signerType: "LANDLORD" } })).toMatchObject({ status: "DECLINED", declineReason: "The rent is wrong", declinedAt: expect.any(Date) });
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("RESERVED");
    expect(await db.rentSchedule.count()).toBe(0);
    await expect(sign(w, "LANDLORD", contract.id)).rejects.toThrow(/withdrawn/i);
    await expect(decline(w, "LANDLORD", contract.id)).rejects.toThrow(/withdrawn/i);
    expect(await db.notification.count({ where: { userId: w.managerA.userId, type: "contract.declined", channel: "IN_APP" } })).toBe(1);
    expect(await db.notification.count({ where: { studentId: w.studentA.id, type: "contract.declined", channel: "IN_APP" } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "contract.declined", entityId: contract.id } })).toBe(1);
  });

  it("issues a new document after a refusal, and only the new one can be signed, downloaded complete and intact", async () => {
    const { contract } = await tenancy(w);
    await decline(w, "STUDENT", contract.id);
    const again = await reissueContract(w.managerA, contract.id);
    expect(again.id).not.toBe(contract.id);
    await sendContract(w.managerA, again.id);
    await expect(sign(w, "STUDENT", contract.id)).rejects.toThrow(/withdrawn/i);
    await sign(w, "STUDENT", again.id);
    expect((await db.contract.findUniqueOrThrow({ where: { id: again.id } })).status).toBe("PARTIALLY_SIGNED");
    await sign(w, "LANDLORD", again.id);
    expect((await db.contract.findUniqueOrThrow({ where: { id: again.id } })).status).toBe("SIGNED");

    const { document, version, bytes } = await latest(again.id);
    await expect(portalDocumentDownloadUrl({ studentId: w.studentA.id }, document.id)).resolves.toBeTruthy();
    await expect(portalDocumentDownloadUrl({ landlordId: w.landlordA.id }, document.id)).resolves.toBeTruthy();
    expect(sha256(bytes)).toBe(version.sha256);
    const text = await pdfText(bytes);
    expect(text).toContain(w.studentA.name);
    expect(text).toContain(w.landlordA.contactName);
    expect(await verifySignedDocument(w.admin, again.id)).toMatchObject({ intact: true, checked: 2 });
  });

  it("asks only the student when an admin has switched landlord signing off", async () => {
    await saveSettings({ landlordCountersigns: false });
    const { allocation, contract } = await tenancy(w);
    expect((await db.signature.findMany({ where: { contractId: contract.id } })).map((x) => x.signerType)).toEqual(["STUDENT"]);
    await expect(sign(w, "LANDLORD", contract.id)).rejects.toBeInstanceOf(NotFoundError);
    await sign(w, "STUDENT", contract.id);
    expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("SIGNED");
    expect((await db.roomAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("ACTIVE");
  });

  it("lets each party open the agreement, records the first view, and hides it from everyone else", async () => {
    const { contract } = await tenancy(w);
    const { document } = await latest(contract.id);
    await expect(portalDocumentDownloadUrl({ landlordId: w.landlordA.id }, document.id)).resolves.toBeTruthy();
    await expect(portalDocumentDownloadUrl({ landlordId: w.landlordB.id }, document.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(portalDocumentDownloadUrl({ studentId: w.studentB.id }, document.id)).rejects.toBeInstanceOf(NotFoundError);

    await markContractViewed({ studentId: w.studentA.id }, document.id);
    await markContractViewed({ studentId: w.studentA.id }, document.id);
    expect(await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).toMatchObject({ status: "VIEWED", viewedAt: expect.any(Date) });
    expect(await db.auditLog.count({ where: { action: "contract.viewed", entityId: contract.id } })).toBe(1);
    expect(await db.signature.count({ where: { contractId: contract.id, viewedAt: { not: null } } })).toBe(1);
  });

  it("uses the chosen template's text and fills in its fields, with names in any European script", async () => {
    await db.student.update({ where: { id: w.studentA.id }, data: { name: "Łukasz Şahin" } });
    const template = await createDocumentTemplate(w.admin, { name: "Rules", category: "OTHER", bodyText: "House rules for {{student_name}} at {{property_name}}." });
    const contract = await createCustomContract(w.admin, { type: "OTHER", title: "House rules", templateId: template.id, studentId: w.studentA.id, propertyId: w.propertyA.id });
    const text = await pdfText((await latest(contract.id)).bytes);
    expect(text).toContain(`House rules for Łukasz Şahin at ${w.propertyA.name}.`);
    expect(text).not.toContain("STANDARD STUDENT ACCOMMODATION AGREEMENT");
  });

  it("only lets managers write agreements for their own students, landlords and properties", async () => {
    await approvedApplication(w.studentA.id, w.propertyA.id); // links student A to property A
    const make = (input: object) => createCustomContract(w.managerB, { type: "OTHER", title: "x", ...input });
    await expect(make({ studentId: w.studentA.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(make({ landlordId: w.landlordA.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(make({ landlordId: w.landlordB.id, propertyId: w.propertyA.id })).rejects.toBeInstanceOf(NotFoundError);
    expect(await db.contract.count()).toBe(0);
  });
});

describe("one-time codes", () => {
  beforeEach(resetDatabase);

  it("counts guesses made at the same moment, and stores no hash that can be reversed offline", async () => {
    const w = await makeWorld();
    const p = await portal(w, "STUDENT");
    const { previewCode } = await sendPortalVerificationCode(p.token, "STUDENT", "UPDATE_PROFILE");
    const wrong = previewCode === "123456" ? "654321" : "123456";
    const guesses = await Promise.allSettled(Array.from({ length: 20 }, () => verifyAndConsumePortalCode(p.tokenId, "UPDATE_PROFILE", wrong, "x")));
    expect(guesses.every((g) => g.status === "rejected")).toBe(true);
    const row = await db.portalVerification.findFirstOrThrow();
    expect(row.attempts).toBe(5);
    expect(guesses.filter((g) => /incorrect/.test(String((g as PromiseRejectedResult).reason))).length).toBe(5);
    await expect(verifyAndConsumePortalCode(p.tokenId, "UPDATE_PROFILE", previewCode!, "x")).rejects.toThrow(/Too many/);
    // Six digits are guessable in an instant from a plain hash.
    expect(row.codeHash).not.toBe(sha256(previewCode!));
  });
});
