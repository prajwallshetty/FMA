import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { sha256 } from "@/lib/auth/crypto";
import { DomainError } from "@/lib/errors";
import { getStorage, sniffFile } from "@/lib/integrations/storage";
import { enforceRateLimit } from "@/lib/rate-limit";

// Vercel caps request bodies at about 4.5 MB.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const DOCUMENT_TYPES = ["application/pdf", ...IMAGE_TYPES];

/**
 * Turns a photo upright, brings it down to a sensible size and drops what the
 * camera wrote into it, above all the place it was taken. Documents that were
 * photographed keep more detail so that small print stays readable.
 */
async function cleanImage(bytes: Uint8Array, maxSide: number, field: string): Promise<Uint8Array> {
  try {
    // Animated files keep their first picture. The pixel limit stops a small file that unpacks to gigabytes.
    const { data } = await sharp(bytes, { limitInputPixels: 60_000_000, failOn: "error" })
      .rotate()
      .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    return new Uint8Array(data);
  } catch {
    throw new DomainError("That picture cannot be read.", { [field]: "This file is damaged or too large. Try another photo." });
  }
}

export async function storeUpload(file: FormDataEntryValue | null, prefix: string, allowed: string[], userId: string, field = "file") {
  if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a file to upload.", { [field]: "Choose a file to upload." });
  if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("That file is larger than 4 MB.", { [field]: "Files must be 4 MB or smaller." });
  await enforceRateLimit(`upload:${userId}`, 60, 3600);
  const original = new Uint8Array(await file.arrayBuffer());
  const detected = sniffFile(original);
  if (!detected || !allowed.includes(detected.type)) {
    throw new DomainError("That file type is not allowed.", { [field]: `Allowed: ${allowed.map((t) => t.split("/")[1]).join(", ")}.` });
  }
  const bytes = detected.type.startsWith("image/") ? await cleanImage(original, allowed.includes("application/pdf") ? 3000 : 2000, field) : original;
  const storageKey = `${prefix}/${randomUUID()}.${detected.ext}`;
  await getStorage().put(storageKey, bytes, detected.type);
  return {
    storageKey,
    mimeType: detected.type,
    fileName: file.name.slice(0, 200),
    sizeBytes: bytes.length,
    sha256: sha256(bytes),
  };
}

const MAX_PHOTOS = 8;

/** Stores every image in the form's "photos" field and returns their keys. */
export async function storePhotos(form: FormData, prefix: string, userId: string) {
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_PHOTOS) throw new DomainError(`Add at most ${MAX_PHOTOS} photos at a time.`, { photos: `At most ${MAX_PHOTOS} photos.` });
  const keys: string[] = [];
  for (const file of files) keys.push((await storeUpload(file, prefix, IMAGE_TYPES, userId, "photos")).storageKey);
  return keys;
}
