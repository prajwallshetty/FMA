import "server-only";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject } from "pdf-lib";

// Things a passport scan or an enrolment letter never needs, and that can do harm when opened.
const ACTIVE = new Set(["JavaScript", "JS", "Launch", "EmbeddedFile", "EmbeddedFiles", "RichMedia"]);

function namesIn(object: PDFObject, depth = 0): boolean {
  if (depth > 12) return false;
  if (object instanceof PDFName) return ACTIVE.has(object.decodeText());
  if (object instanceof PDFStream) return namesIn(object.dict, depth + 1);
  if (object instanceof PDFDict) return object.entries().some(([key, value]) => ACTIVE.has(key.decodeText()) || namesIn(value, depth + 1));
  if (object instanceof PDFArray) return object.asArray().some((item) => namesIn(item, depth + 1));
  return false;
}

/**
 * True when the PDF can run a script, start a program or carries other files.
 * Compressed parts are read too. A file the reader cannot take apart is
 * searched as plain text, which a virus scanner should back up.
 */
export async function hasActiveContent(bytes: Uint8Array): Promise<boolean> {
  const asText = () => {
    const text = Buffer.from(bytes).toString("latin1").replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return [...text.matchAll(/\/([A-Za-z]+)/g)].some((m) => ACTIVE.has(m[1]));
  };
  try {
    const document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    const found = document.context.enumerateIndirectObjects().some(([, object]) => namesIn(object));
    // In an encrypted file the contents cannot be read, but the names that matter here are not encrypted.
    return found || (document.context.enumerateIndirectObjects().length === 0 && asText());
  } catch {
    return asText();
  }
}
