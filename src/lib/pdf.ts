import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const NAVY = rgb(0.063, 0.063, 0.184); // #10102F
const CORAL = rgb(1.0, 0.271, 0.294); // #FF454B
const GREY = rgb(0.4, 0.42, 0.5);
const LINE = rgb(0.92, 0.85, 0.86);
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 48;

// The fonts built into PDF readers only cover Western European letters, which
// would print "Łukasz" as "?ukasz". DejaVu covers Latin, Greek and Cyrillic.
type Fonts = { font: PDFFont; bold: PDFFont };
const file = (name: string) => readFile(path.join(process.cwd(), "assets/fonts", name));
let files: Promise<[Buffer, Buffer]> | undefined;
let covered: Set<number> | undefined;

async function embedFonts(doc: PDFDocument): Promise<Fonts> {
  const [regular, bold] = await (files ??= Promise.all([file("DejaVuSans.ttf"), file("DejaVuSans-Bold.ttf")]));
  doc.registerFontkit(fontkit);
  // Ligatures off, so copied and searched text matches what was typed.
  const options = { subset: true, features: { liga: false } };
  const fonts = { font: await doc.embedFont(regular, options), bold: await doc.embedFont(bold, options) };
  covered ??= new Set(fonts.font.getCharacterSet());
  return fonts;
}

const safe = (value: string) => [...value.normalize("NFC").replace(/\r/g, "").replace(/\t/g, "    ")].map((c) => (c === "\n" || covered?.has(c.codePointAt(0)!) ? c : "?")).join("");

class Writer {
  page!: PDFPage;
  y = 0;
  private constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly size: [number, number],
  ) {
    this.addPage();
  }
  static async create(size = A4) {
    const doc = await PDFDocument.create();
    const { font, bold } = await embedFonts(doc);
    return new Writer(doc, font, bold, size);
  }
  static async fromTemplate(templatePdf?: Uint8Array) {
    const doc = templatePdf ? await PDFDocument.load(templatePdf) : await PDFDocument.create();
    const { font, bold } = await embedFonts(doc);
    const w = Object.create(Writer.prototype) as Writer;
    Object.assign(w, { doc, font, bold, size: A4 });
    w.addPage();
    return w;
  }
  addPage() {
    this.page = this.doc.addPage(this.size);
    this.y = this.size[1] - MARGIN;
  }
  ensure(height: number) {
    if (this.y - height < MARGIN) this.addPage();
  }
  brandBar() {
    this.page.drawRectangle({ x: MARGIN, y: this.size[1] - 28, width: 42, height: 4, color: CORAL });
  }
  text(value: string, { size = 10, bold = false, color = rgb(0.1, 0.1, 0.18), x = MARGIN } = {}) {
    this.ensure(size + 6);
    this.page.drawText(safe(value), { x, y: this.y - size, size, font: bold ? this.bold : this.font, color });
    this.y -= size + 6;
  }
  /** Breaks text to a width; a single word that is too long is split. */
  wrap(value: string, font: PDFFont, size: number, width: number) {
    const lines: string[] = [];
    for (const raw of safe(value).split("\n")) {
      let line = "";
      for (let word of raw.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) {
          line = next;
          continue;
        }
        if (line) lines.push(line);
        while (word.length > 1 && font.widthOfTextAtSize(word, size) > width) {
          let end = word.length - 1;
          while (end > 1 && font.widthOfTextAtSize(word.slice(0, end), size) > width) end--;
          lines.push(word.slice(0, end));
          word = word.slice(end);
        }
        line = word;
      }
      lines.push(line);
    }
    return lines;
  }
  paragraph(value: string, size = 10) {
    for (const line of this.wrap(value, this.font, size, this.size[0] - MARGIN * 2)) this.text(line, { size });
  }
  gap(height = 10) {
    this.y -= height;
  }
  rule() {
    this.ensure(8);
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: this.size[0] - MARGIN, y: this.y }, thickness: 0.75, color: LINE });
    this.y -= 8;
  }
  rows(rows: [string, string][], size = 10) {
    for (const [label, value] of rows) {
      const lines = this.wrap(value, this.bold, size, this.size[0] - MARGIN * 2 - 175);
      this.ensure(18);
      this.page.drawText(safe(label), { x: MARGIN, y: this.y - size, size, font: this.font, color: GREY });
      for (const line of lines) {
        this.ensure(size + 4);
        this.page.drawText(line, { x: MARGIN + 175, y: this.y - size, size, font: this.bold, color: NAVY });
        this.y -= size + 4;
      }
      this.y -= 4;
    }
  }
}

export async function renderReceipt(input: {
  organization: string;
  receiptNumber: string;
  invoiceNumber: string;
  student: string;
  property: string;
  description: string;
  amount: string;
  method: string;
  paidAt: string;
  outstanding: string;
}) {
  const w = await Writer.create();
  w.brandBar();
  w.text(input.organization, { size: 12, bold: true, color: NAVY });
  w.gap(14);
  w.text("Payment receipt", { size: 22, bold: true, color: NAVY });
  w.text(input.receiptNumber, { color: CORAL, bold: true });
  w.gap(10);
  w.rule();
  w.rows([
    ["Received from", input.student],
    ["Property", input.property],
    ["For", input.description],
    ["Invoice", input.invoiceNumber],
    ["Date received", input.paidAt],
    ["Payment method", input.method],
    ["Amount received", input.amount],
    ["Balance outstanding on invoice", input.outstanding],
  ]);
  w.rule();
  w.gap(6);
  w.text("Find Me Accommodation – The Right Provider", { size: 9, color: GREY });
  return w.doc.save();
}

export async function renderInspectionDocument(input: {
  organization: string;
  heading: string;
  reference: string;
  rows: [string, string][];
  inventory: { item: string; condition: string; quantity: number; notes?: string }[];
  notes?: string;
}) {
  const w = await Writer.create();
  w.brandBar();
  w.text(input.organization, { size: 12, bold: true, color: NAVY });
  w.gap(10);
  w.text(input.heading, { size: 20, bold: true, color: NAVY });
  w.text(`Reference: ${input.reference}`, { color: CORAL, bold: true });
  w.gap(8);
  w.rule();
  w.rows(input.rows);
  w.rule();
  w.gap(6);
  if (input.inventory.length > 0) {
    w.text("Room Inventory & Condition", { size: 12, bold: true, color: NAVY });
    w.rows(input.inventory.map((i) => [i.item, `${i.condition} (Qty: ${i.quantity})${i.notes ? ` — ${i.notes}` : ""}`]));
    w.gap(6);
  }
  if (input.notes?.trim()) {
    w.text("Inspection & Settlement Notes", { size: 12, bold: true, color: NAVY });
    w.paragraph(input.notes);
    w.gap(8);
  }
  w.text("Find Me Accommodation – The Right Provider", { size: 9, color: GREY });
  return w.doc.save();
}

export async function renderAgreement(input: {
  organization: string;
  title: string;
  reference: string;
  parties: [string, string][];
  terms: string;
  templatePdf?: Uint8Array;
  valuesMap?: Record<string, string>;
}) {
  let basePdf = input.templatePdf;
  // If an uploaded PDF template has AcroForm fields, populate matching field names automatically.
  if (basePdf && input.valuesMap) {
    try {
      const loaded = await PDFDocument.load(basePdf);
      const form = loaded.getForm();
      for (const field of form.getFields()) {
        const key = field.getName();
        const val = input.valuesMap[key] ?? input.valuesMap[key.toLowerCase()];
        if (val !== undefined && "setText" in field && typeof field.setText === "function") {
          field.setText(val);
        }
      }
      if (form.getFields().length > 0) {
        form.updateFieldAppearances((await embedFonts(loaded)).font);
        form.flatten(); // the filled values become part of the page and cannot be edited later
      }
      basePdf = await loaded.save();
    } catch {
      // Template has no AcroForm fields or is flat PDF; append populated summary page below.
    }
  }

  const w = await Writer.fromTemplate(basePdf);
  w.brandBar();
  w.text(input.organization, { size: 12, bold: true, color: NAVY });
  w.gap(12);
  for (const line of w.wrap(input.title, w.bold, 18, A4[0] - MARGIN * 2)) w.text(line, { size: 18, bold: true, color: NAVY });
  w.text(`Reference: ${input.reference}`, { color: CORAL, bold: true });
  w.gap(8);
  w.rule();
  w.rows(input.parties);
  w.rule();
  w.gap(6);
  if (input.terms.trim()) {
    w.text("Terms & Schedule", { size: 12, bold: true, color: NAVY });
    w.paragraph(input.terms);
    w.gap(20);
  }
  w.text("Signed electronically. Each signature is recorded on its own certificate page after this one.", { size: 9, color: GREY });
  return w.doc.save();
}

export async function appendSignatureCertificate(
  pdf: Uint8Array,
  cert: {
    organization: string;
    reference: string;
    signerType: string;
    signerName: string;
    signerEmail: string;
    signatureText: string;
    signatureImage?: Uint8Array;
    verifiedAt: string;
    signedAt: string;
    ipAddress: string;
    documentSha256: string;
    signatureId: string;
  },
) {
  const w = await Writer.fromTemplate(pdf);
  w.brandBar();
  w.text(cert.organization, { size: 12, bold: true, color: NAVY });
  w.gap(8);
  w.text("Signature certificate", { size: 20, bold: true, color: NAVY });
  w.text(`Agreement ${cert.reference}`, { color: CORAL, bold: true });
  w.gap(8);
  w.rule();
  w.gap(4);
  w.text(`Signature of the ${cert.signerType.toLowerCase()}`, { size: 9, color: GREY });
  if (cert.signatureImage) {
    const image = await w.doc.embedPng(cert.signatureImage);
    const scale = Math.min(240 / image.width, 80 / image.height, 1);
    w.ensure(90);
    w.page.drawImage(image, { x: MARGIN, y: w.y - image.height * scale, width: image.width * scale, height: image.height * scale });
    w.y -= image.height * scale + 6;
  }
  for (const line of w.wrap(cert.signatureText, w.bold, 16, A4[0] - MARGIN * 2)) w.text(line, { size: 16, bold: true, color: NAVY });
  w.gap(4);
  w.rule();
  w.gap(4);
  w.rows(
    [
      ["Name on record", cert.signerName],
      ["Email", cert.signerEmail],
      ["Identity check", "One-time code sent to this email address"],
      ["Code confirmed (UTC)", cert.verifiedAt],
      ["Signed (UTC)", cert.signedAt],
      ["IP address", cert.ipAddress],
      ["Signature ID", cert.signatureId],
      ["Document SHA-256", cert.documentSha256],
    ],
    9,
  );
  w.rule();
  w.gap(4);
  w.paragraph(
    `${cert.organization} recorded this signature. The SHA-256 fingerprint above identifies the exact document as it was before this signature; the fingerprint of this file, with the certificate, is kept in the audit record.`,
    8.5,
  );
  return w.doc.save();
}

export async function renderReport(input: {
  title: string;
  subtitle: string;
  summary: { label: string; value: string }[];
  columns: string[];
  rows: string[][];
}) {
  const landscape: [number, number] = [A4[1], A4[0]];
  const w = await Writer.create(landscape);
  w.brandBar();
  w.text(input.title, { size: 18, bold: true, color: NAVY });
  w.text(input.subtitle, { size: 9, color: GREY });
  w.gap(6);
  if (input.summary.length > 0) {
    w.text(input.summary.map((s) => `${s.label}: ${s.value}`).join("    "), { size: 10, bold: true });
    w.gap(6);
  }
  const width = (landscape[0] - MARGIN * 2) / Math.max(input.columns.length, 1);
  const clip = (value: string) => {
    let out = safe(value);
    while (out.length > 1 && w.font.widthOfTextAtSize(out, 8) > width - 6) out = out.slice(0, -1);
    return out;
  };
  const row = (cells: string[], bold: boolean) => {
    w.ensure(16);
    const y = w.y - 9;
    cells.forEach((cell, i) =>
      w.page.drawText(clip(cell), { x: MARGIN + i * width, y, size: 8, font: bold ? w.bold : w.font, color: bold ? NAVY : rgb(0.1, 0.1, 0.18) }),
    );
    w.y -= 15;
  };
  row(input.columns, true);
  w.rule();
  for (const cells of input.rows) row(cells, false);
  if (input.rows.length === 0) w.text("No data for the selected filters.", { size: 9, color: GREY });
  return w.doc.save();
}
