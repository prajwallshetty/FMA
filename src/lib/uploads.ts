import "server-only";
import { randomUUID } from "node:crypto";
import { sha256 } from "@/lib/auth/crypto";
import { DomainError } from "@/lib/errors";
import { getStorage, sniffFile } from "@/lib/integrations/storage";
import { enforceRateLimit } from "@/lib/rate-limit";

// Vercel caps request bodies at about 4.5 MB.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const DOCUMENT_TYPES = ["application/pdf", ...IMAGE_TYPES];

export async function storeUpload(file: FormDataEntryValue | null, prefix: string, allowed: string[], userId: string, field = "file") {
  if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a file to upload.", { [field]: "Choose a file to upload." });
  if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("That file is larger than 4 MB.", { [field]: "Files must be 4 MB or smaller." });
  await enforceRateLimit(`upload:${userId}`, 60, 3600);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = sniffFile(bytes);
  if (!detected || !allowed.includes(detected.type)) {
    throw new DomainError("That file type is not allowed.", { [field]: `Allowed: ${allowed.map((t) => t.split("/")[1]).join(", ")}.` });
  }
  const storageKey = `${prefix}/${randomUUID()}.${detected.ext}`;
  await getStorage().put(storageKey, bytes, detected.type);
  return {
    storageKey,
    mimeType: detected.type,
    fileName: file.name.slice(0, 200),
    sizeBytes: file.size,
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
