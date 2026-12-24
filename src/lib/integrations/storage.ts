import "server-only";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { hmacHex, safeEqual } from "@/lib/auth/crypto";
import { appSecret, hasEnv, requireEnv } from "@/lib/env";
import { sandboxDir } from "./sandbox";

export const SIGNED_URL_SECONDS = 300;

export interface StorageProvider {
  key: "s3" | "local";
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
  signedUrl(key: string, options: { fileName: string; contentType: string; inline?: boolean }): Promise<string>;
}

const disposition = (fileName: string, inline?: boolean) =>
  `${inline ? "inline" : "attachment"}; filename="${fileName.replace(/[^\w.\- ]/g, "_")}"`;

let s3Client: S3Client | undefined;
const client = () =>
  (s3Client ??= new S3Client({
    region: requireEnv("AWS_REGION"),
    credentials: { accessKeyId: requireEnv("AWS_ACCESS_KEY_ID"), secretAccessKey: requireEnv("AWS_SECRET_ACCESS_KEY") },
  }));

const s3: StorageProvider = {
  key: "s3",
  async put(key, bytes, contentType) {
    await client().send(
      new PutObjectCommand({ Bucket: requireEnv("S3_BUCKET"), Key: key, Body: bytes, ContentType: contentType, ServerSideEncryption: "AES256" }),
    );
  },
  async get(key) {
    const object = await client().send(new GetObjectCommand({ Bucket: requireEnv("S3_BUCKET"), Key: key }));
    return object.Body!.transformToByteArray();
  },
  async delete(key) {
    await client().send(new DeleteObjectCommand({ Bucket: requireEnv("S3_BUCKET"), Key: key }));
  },
  signedUrl(key, { fileName, contentType, inline }) {
    return getSignedUrl(
      client(),
      new GetObjectCommand({
        Bucket: requireEnv("S3_BUCKET"),
        Key: key,
        ResponseContentDisposition: disposition(fileName, inline),
        ResponseContentType: contentType,
      }),
      { expiresIn: SIGNED_URL_SECONDS },
    );
  },
};

const localRoot = () => path.join(sandboxDir(), "uploads");

function localPath(key: string) {
  const resolved = path.resolve(/*turbopackIgnore: true*/ localRoot(), key);
  if (!resolved.startsWith(path.resolve(/*turbopackIgnore: true*/ localRoot()) + path.sep)) throw new Error("Invalid storage key");
  return resolved;
}

export function signLocal(payload: string) {
  return hmacHex(appSecret(), `file:${payload}`);
}

export function verifyLocal(params: URLSearchParams) {
  const key = params.get("key") ?? "";
  const exp = params.get("exp") ?? "";
  const name = params.get("name") ?? "";
  const type = params.get("type") ?? "";
  const inline = params.get("inline") ?? "";
  if (Number(exp) < Date.now() / 1000) return null;
  if (!safeEqual(params.get("sig") ?? "", signLocal([key, exp, name, type, inline].join("|")))) return null;
  return { key, name, type, inline: inline === "1", header: disposition(name, inline === "1") };
}

const local: StorageProvider = {
  key: "local",
  async put(key, bytes) {
    const target = localPath(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  },
  async get(key) {
    return readFile(localPath(key));
  },
  async delete(key) {
    await rm(localPath(key), { force: true });
  },
  async signedUrl(key, { fileName, contentType, inline }) {
    const exp = String(Math.floor(Date.now() / 1000) + SIGNED_URL_SECONDS);
    const flag = inline ? "1" : "0";
    const sig = signLocal([key, exp, fileName, contentType, flag].join("|"));
    const query = new URLSearchParams({ key, exp, name: fileName, type: contentType, inline: flag, sig });
    return `/api/files/local?${query}`;
  },
};

export const getStorage = (): StorageProvider =>
  hasEnv("AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "S3_BUCKET") ? s3 : local;

const SIGNATURES: { type: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  { type: "application/pdf", ext: "pdf", test: (b) => String.fromCharCode(...b.slice(0, 5)) === "%PDF-" },
  { type: "image/png", ext: "png", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: "image/webp",
    ext: "webp",
    test: (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
  },
];

// Type is decided from file content, not the client's name or Content-Type.
export function sniffFile(bytes: Uint8Array) {
  return SIGNATURES.find((s) => s.test(bytes));
}
