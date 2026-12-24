import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import pg from "pg";

export type Fingerprint = { rows: number; md5: string };
export type Manifest = {
  stamp: string;
  createdAt: string;
  dump: { sha256: string; bytes: number };
  tables: Record<string, Fingerprint>;
  files: { key: string; bytes: number }[];
  /** Files the database refers to that were not in storage when the backup ran. */
  missing: string[];
};

export const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function need(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Encrypted objects are: this marker, a 12-byte nonce, the ciphertext, a 16-byte tag.
const MARKER = Buffer.from("FMAENC1");
const OVERHEAD = MARKER.length + 12 + 16;

/** The 32-byte key from BACKUP_ENCRYPTION_KEY, or null when none is set. */
export function encryptionKey(value = process.env.BACKUP_ENCRYPTION_KEY) {
  if (!value) return null;
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error("BACKUP_ENCRYPTION_KEY must be 64 hex characters: openssl rand -hex 32");
  return Buffer.from(value, "hex");
}

// The name is part of what is authenticated, so one file cannot be passed off as another.
export function seal(key: Buffer, name: string, bytes: Uint8Array) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(name));
  return Buffer.concat([MARKER, nonce, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(key: Buffer, name: string, sealed: Uint8Array) {
  const data = Buffer.from(sealed);
  if (data.length < OVERHEAD || !data.subarray(0, MARKER.length).equals(MARKER)) throw new Error(`${name} is not an encrypted backup file`);
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(MARKER.length, MARKER.length + 12)).setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(data.length - 16));
  try {
    return Buffer.concat([decipher.update(data.subarray(MARKER.length + 12, data.length - 16)), decipher.final()]);
  } catch {
    throw new Error(`${name} cannot be decrypted: wrong key, or the file was changed`);
  }
}

/**
 * The backup store. Everything in it is encrypted when a key is set, and a key
 * is required for a bucket: copies of passports and contracts never leave this
 * machine readable.
 */
export function openBackupStore(location: string): Store {
  const store = openStore(location);
  const key = encryptionKey();
  if (!key) {
    if (location.startsWith("s3://")) throw new Error("BACKUP_ENCRYPTION_KEY is required for a backup in a bucket");
    return store;
  }
  return {
    label: store.label,
    list: async (prefix) => (await store.list(prefix)).map((f) => ({ key: f.key, bytes: f.bytes - OVERHEAD })),
    get: async (name) => unseal(key, name, await store.get(name)),
    put: (name, bytes) => store.put(name, seal(key, name, bytes)),
    remove: (name) => store.remove(name),
  };
}

/** A folder on this machine, or s3://bucket/prefix. */
export interface Store {
  label: string;
  list(prefix: string): Promise<{ key: string; bytes: number }[]>;
  get(key: string): Promise<Uint8Array>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
}

export function openStore(location: string): Store {
  if (!location.startsWith("s3://")) {
    const root = path.resolve(location);
    const at = (key: string) => {
      const target = path.resolve(root, key);
      if (!target.startsWith(root + path.sep)) throw new Error(`Invalid key ${key}`);
      return target;
    };
    return {
      label: root,
      async list(prefix) {
        const names = await readdir(path.join(root, prefix), { recursive: true, withFileTypes: true }).catch(() => []);
        const found = names.filter((n) => n.isFile()).map((n) => path.join(n.parentPath, n.name));
        return Promise.all(found.map(async (file) => ({ key: path.relative(root, file).split(path.sep).join("/"), bytes: (await stat(file)).size })));
      },
      get: (key) => readFile(at(key)),
      async put(key, bytes) {
        await mkdir(path.dirname(at(key)), { recursive: true });
        await writeFile(at(key), bytes);
      },
      remove: (key) => rm(at(key), { force: true }),
    };
  }
  const [, bucket, rest = ""] = /^s3:\/\/([^/]+)\/?(.*)$/.exec(location)!;
  const base = rest.replace(/\/+$/, "");
  const full = (key: string) => (base ? `${base}/${key}` : key);
  const client = new S3Client({});
  return {
    label: location,
    async list(prefix) {
      const found: { key: string; bytes: number }[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: full(prefix), ContinuationToken: token }));
        for (const o of page.Contents ?? []) found.push({ key: base ? o.Key!.slice(base.length + 1) : o.Key!, bytes: o.Size ?? 0 });
        token = page.NextContinuationToken;
      } while (token);
      return found;
    },
    async get(key) {
      return (await client.send(new GetObjectCommand({ Bucket: bucket, Key: full(key) }))).Body!.transformToByteArray();
    },
    async put(key, bytes) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: full(key), Body: bytes, ServerSideEncryption: "AES256" }));
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: full(key) }));
    },
  };
}

export async function connect(url: string) {
  const client = new pg.Client({ connectionString: url.replace(/sslmode=require\b/, "sslmode=verify-full"), enableChannelBinding: /channel_binding=require/.test(url) });
  await client.connect();
  // Same text output everywhere, so fingerprints can be compared.
  await client.query("SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET extra_float_digits = 1; SET search_path = public");
  return client;
}

/** Row count and content fingerprint of every table. */
export async function fingerprint(client: pg.Client) {
  const { rows } = await client.query<{ t: string }>("select tablename t from pg_tables where schemaname = 'public' order by 1");
  const tables: Record<string, Fingerprint> = {};
  for (const { t } of rows) {
    const name = `"${t.replace(/"/g, '""')}"`;
    const { rows: [row] } = await client.query(`select count(*)::int as rows, coalesce(md5(string_agg(h, '' order by h)), '') as md5 from (select md5(r::text) h from ${name} r) x`);
    tables[t] = { rows: row.rows, md5: row.md5 };
  }
  return tables;
}

/** Every column that holds a storage key, so a new kind of upload is never forgotten. */
export async function referencedFiles(client: pg.Client) {
  const { rows } = await client.query<{ t: string; c: string }>(
    "select table_name t, column_name c from information_schema.columns where table_schema = 'public' and column_name ~ '(storageKey|photoKey|ImageKey|evidenceKey)$' order by 1, 2",
  );
  const keys = new Set<string>();
  for (const { t, c } of rows) {
    const found = await client.query<{ k: string }>(`select distinct "${c}" k from "${t}" where "${c}" is not null and "${c}" <> ''`);
    for (const { k } of found.rows) keys.add(k);
  }
  return [...keys].sort();
}

export const pgTool = (name: string) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);

/** Connection settings for pg_dump and pg_restore, kept out of the process list. */
export function pgEnv(url: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  const set = {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: u.searchParams.get("sslmode") ?? undefined,
    PGCHANNELBINDING: u.searchParams.get("channel_binding") ?? undefined,
  };
  return { ...process.env, ...set };
}
