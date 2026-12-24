import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:net";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/database/client";
import { getAccounting } from "@/lib/integrations/accounting";
import { getEmailProvider } from "@/lib/integrations/email";
import { emailHtml } from "@/lib/integrations/email-html";
import { WebhookSignatureError } from "@/lib/integrations/payments";
import { pingScanner } from "@/lib/integrations/scanner";
import { hasActiveContent } from "@/lib/pdf-safety";
import { DOCUMENT_TYPES, storeUpload } from "@/lib/uploads";
import { sendManualMessage } from "@/modules/messaging/service";
import { handleEmailWebhook } from "@/modules/notifications/email-webhook";
import { deliverNotifications, notify } from "@/modules/notifications/service";
import { setProcessingRestriction } from "@/modules/privacy/service";
import { makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

const production = () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ALLOW_SANDBOX", "");
};
const emails = (studentId: string) => db.notification.findMany({ where: { studentId, channel: "EMAIL" } });

describe("email delivery", () => {
  it("sends a branded page that cannot be injected into, with private links as buttons", () => {
    const html = emailHtml({ subject: "Hello <b>", text: "Dear <script>alert(1)</script>\n\nhttps://app.test/student/abc\n\n123456", organization: "A & B", links: [{ label: "Privacy", href: "https://app.test/privacy" }] });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Open secure link");
    expect(html).toContain('href="https://app.test/student/abc"');
    expect(html).toContain("A &amp; B");
  });

  it("never claims to have sent email in production when no provider is connected", async () => {
    production();
    await expect(getEmailProvider().send({ to: "a@test.local", subject: "x", text: "y" })).rejects.toThrow("no email provider");
    await notify({ studentId: w.studentA.id, type: "test", title: "Hello", body: "Body", dedupeKey: randomUUID() });
    await deliverNotifications();
    const [row] = await emails(w.studentA.id);
    expect(row.status).not.toBe("SENT");
    expect(row.lastError).toContain("no email provider");
  });

  it("does not mark records as synced to accounting in production without an accounting system", async () => {
    production();
    await expect(getAccounting().sync([], [])).rejects.toThrow();
  });

  const SECRET = `whsec_${Buffer.from("resend-test-secret").toString("base64")}`;
  function report(type: string, messageId: string, { id = randomUUID() as string, age = 0, secret = SECRET } = {}) {
    const body = JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: messageId, to: ["student-a@test.local"] } });
    const timestamp = String(Math.floor(Date.now() / 1000) - age);
    const signature = createHmac("sha256", Buffer.from(secret.replace("whsec_", ""), "base64")).update(`${id}.${timestamp}.${body}`).digest("base64");
    return [body, new Headers({ "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` })] as const;
  }
  async function sentEmail() {
    await notify({ studentId: w.studentA.id, type: "test", title: "Hello", body: "Body", dedupeKey: randomUUID() });
    const [row] = await emails(w.studentA.id);
    return db.notification.update({ where: { id: row.id }, data: { status: "SENT", providerMessageId: "msg_1" } });
  }

  it("accepts delivery reports only when signed and recent", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", SECRET);
    await sentEmail();
    await expect(handleEmailWebhook(...report("email.delivered", "msg_1", { secret: `whsec_${Buffer.from("other").toString("base64")}` }))).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(handleEmailWebhook(...report("email.delivered", "msg_1", { age: 3600 }))).rejects.toBeInstanceOf(WebhookSignatureError);
    expect((await emails(w.studentA.id))[0].deliveredAt).toBeNull();
    await handleEmailWebhook(...report("email.delivered", "msg_1"));
    expect((await emails(w.studentA.id))[0].deliveredAt).not.toBeNull();
  });

  it("marks a bounced email as failed and tells the administrators once", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", SECRET);
    await sentEmail();
    const bounce = report("email.bounced", "msg_1", { id: "evt_bounce" });
    await handleEmailWebhook(...bounce);
    expect(await handleEmailWebhook(...bounce)).toEqual({ duplicate: true });
    expect((await emails(w.studentA.id))[0]).toMatchObject({ status: "FAILED", lastError: "The address refused the message." });
    const told = await db.notification.findMany({ where: { type: "email.bounced" } });
    expect(told.map((n) => [n.userId, n.channel])).toEqual([[w.admin.userId, "IN_APP"]]);
  });
});

describe("restriction of processing", () => {
  it("stops email and WhatsApp to the person while keeping their portal news, until lifted", async () => {
    await db.student.update({ where: { id: w.studentA.id }, data: { whatsappOptIn: true } });
    await notify({ studentId: w.studentA.id, type: "test", title: "Before", body: "x", dedupeKey: randomUUID() });
    await db.notification.updateMany({ where: { studentId: w.studentA.id, channel: "EMAIL" }, data: { status: "PENDING" } }); // still waiting to go out
    await expect(setProcessingRestriction(w.managerA, w.studentA.id, true)).rejects.toThrow();
    await setProcessingRestriction(w.admin, w.studentA.id, true);
    expect((await emails(w.studentA.id)).map((n) => n.status)).toEqual(["SKIPPED"]);

    await notify({ studentId: w.studentA.id, type: "test", title: "During", body: "x", dedupeKey: randomUUID() });
    await sendManualMessage(w.admin, { studentIds: [w.studentA.id], body: "Hi {name}", emailOthers: true });
    expect((await emails(w.studentA.id)).filter((n) => n.status !== "SKIPPED")).toHaveLength(0);
    expect((await db.messageLog.findFirstOrThrow({ where: { studentId: w.studentA.id, createdById: w.admin.userId } })).status).toBe("SKIPPED");
    expect(await db.notification.count({ where: { studentId: w.studentA.id, channel: "IN_APP" } })).toBe(3);

    await setProcessingRestriction(w.admin, w.studentA.id, false);
    await notify({ studentId: w.studentA.id, type: "test", title: "After", body: "x", dedupeKey: randomUUID() });
    expect((await emails(w.studentA.id)).filter((n) => n.title === "After")).toHaveLength(1);
    expect(await db.auditLog.count({ where: { entityId: w.studentA.id, action: { startsWith: "student." } } })).toBe(2);
  });

  it("emails an announcement to those WhatsApp cannot reach, and only to them", async () => {
    await db.student.update({ where: { id: w.studentA.id }, data: { whatsappOptIn: true } });
    const result = await sendManualMessage(w.admin, { studentIds: [w.studentA.id, w.studentB.id], body: "Water is off on Monday, {name}.", emailOthers: true });
    expect(result.emailed).toBe(1);
    expect(await emails(w.studentA.id)).toHaveLength(0);
    expect((await emails(w.studentB.id))[0].body).toBe("Water is off on Monday, student-b.");
    await expect(sendManualMessage(w.admin, { studentIds: [w.studentB.id], body: "x", emailOthers: true, at: new Date(Date.now() + 3_600_000) })).rejects.toThrow("cannot be scheduled");
  });
});

async function pdf(change?: (d: PDFDocument) => void) {
  const document = await PDFDocument.create();
  document.addPage().drawText("Enrolment letter");
  change?.(document);
  return document.save(); // compressed object streams, as most programs write them
}
const scripted = () => pdf((d) => d.catalog.set(PDFName.of("OpenAction"), d.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") })));
const file = (bytes: Uint8Array) => new File([bytes as BlobPart], "letter.pdf", { type: "application/pdf" });
const upload = (bytes: Uint8Array) => storeUpload(file(bytes), "test", DOCUMENT_TYPES, w.admin.userId);

describe("upload safety", () => {
  it("accepts an ordinary PDF and refuses scripts and attachments, even hidden or renamed", async () => {
    await expect(upload(await pdf())).resolves.toMatchObject({ mimeType: "application/pdf" });
    await expect(upload(await scripted())).rejects.toThrow("scripts or attached files");
    const attached = await PDFDocument.create();
    await attached.attach(Buffer.from("MZ"), "setup.exe");
    await expect(upload(await attached.save())).rejects.toThrow("scripts or attached files");
    expect(await hasActiveContent(Buffer.from("%PDF-1.4\n1 0 obj << /S /J#61vaScript >> endobj"))).toBe(true);
  });

  describe("with a virus scanner", () => {
    let server: Server;
    let port: number;
    let answer = "stream: OK";
    beforeAll(async () => {
      // Speaks clamd's protocol: reads until the closing zero-length chunk, then answers.
      server = createServer((socket) => {
        let seen = Buffer.alloc(0);
        socket.on("data", (chunk) => {
          seen = Buffer.concat([seen, chunk]);
          if (seen.toString("latin1").startsWith("zPING")) socket.end("PONG\0");
          else if (seen.subarray(-4).equals(Buffer.alloc(4))) socket.end(`${answer}\0`);
        });
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      port = (server.address() as { port: number }).port;
    });
    afterAll(() => server.close());
    const scanning = (at = port) => {
      vi.stubEnv("CLAMAV_HOST", "127.0.0.1");
      vi.stubEnv("CLAMAV_PORT", String(at));
    };

    it("stores what is clean, refuses what is infected, and refuses when it cannot check", async () => {
      scanning();
      expect(await pingScanner()).toBe(true);
      answer = "stream: OK";
      await expect(upload(await pdf())).resolves.toBeTruthy();
      answer = "stream: Eicar-Test-Signature FOUND";
      await expect(upload(await pdf())).rejects.toThrow("virus check");
      scanning(1); // nothing listens there
      await expect(upload(await pdf())).rejects.toThrow("not available");
    });
  });
});
