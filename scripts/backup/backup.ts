// Backs up the database and every uploaded file. Reads only; the source is never changed.
//   DATABASE_URL      the direct (not pooled) connection string
//   FILES_SOURCE      s3://bucket, or the uploads folder (default .data/uploads)
//   BACKUP_TARGET     s3://other-bucket/prefix, or a folder
//   BACKUP_ENCRYPTION_KEY  64 hex characters; required when the target is a bucket
//   BACKUP_KEEP_DAYS  how long backups are kept (default 35). The newest 7 are always kept.
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect, digest, encryptionKey, fingerprint, need, openBackupStore, openStore, pgEnv, pgTool, referencedFiles, type Manifest } from "./lib";

async function main() {
  const url = need("DATABASE_URL");
  const target = openBackupStore(need("BACKUP_TARGET"));
  const source = openStore(process.env.FILES_SOURCE ?? ".data/uploads");
  const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 35);
  if (!(keepDays >= 1)) throw new Error("BACKUP_KEEP_DAYS must be 1 or more");
  const createdAt = new Date();
  const stamp = createdAt.toISOString().replace(/[-:]|\.\d+/g, "");

  // The dump and the fingerprints come from one snapshot, so they describe the
  // same moment even while people keep using the system.
  const work = await mkdtemp(path.join(tmpdir(), "fma-backup-"));
  const client = await connect(url);
  try {
    await client.query("begin isolation level repeatable read read only");
    const { rows: [{ id }] } = await client.query("select pg_export_snapshot() id");
    const file = path.join(work, "db.dump");
    const dumped = spawnSync(pgTool("pg_dump"), ["--format=custom", "--no-owner", "--no-privileges", `--snapshot=${id}`, `--file=${file}`], { env: pgEnv(url), encoding: "utf8" });
    if (dumped.status !== 0) throw new Error(`pg_dump failed: ${dumped.error?.message ?? dumped.stderr}`);
    const tables = await fingerprint(client);
    const wanted = await referencedFiles(client);
    await client.query("commit");

    // Uploads never change once stored, so only new files are copied.
    const have = new Map((await target.list("files")).map((f) => [f.key.slice("files/".length), f.bytes]));
    const files: Manifest["files"] = [];
    const missing: string[] = [];
    let copied = 0;
    for (const key of wanted) {
      if (!have.has(key)) {
        const bytes = await source.get(key).catch(() => null);
        if (!bytes) { missing.push(key); continue; }
        await target.put(`files/${key}`, bytes);
        have.set(key, bytes.length);
        copied++;
      }
      files.push({ key, bytes: have.get(key)! });
    }

    const dump = await readFile(file);
    await target.put(`db/${stamp}.dump`, dump);
    const manifest: Manifest = { stamp, createdAt: createdAt.toISOString(), dump: { sha256: digest(dump), bytes: dump.length }, tables, files, missing };
    // Written last: a backup without a manifest is one that did not finish.
    await target.put(`db/${stamp}.json`, new TextEncoder().encode(JSON.stringify(manifest)));

    const removed = await prune(target, createdAt, keepDays);
    const total = Object.values(tables).reduce((sum, t) => sum + t.rows, 0);
    console.log(JSON.stringify({ stamp, target: target.label, tables: Object.keys(tables).length, rows: total, dumpBytes: dump.length, encrypted: Boolean(encryptionKey()), files: files.length, copied, missing: missing.length, removed }));
    if (missing.length) console.error(`Warning: ${missing.length} files the database refers to are not in storage:\n${missing.slice(0, 20).join("\n")}`);
  } finally {
    await client.end();
    await rm(work, { recursive: true, force: true });
  }
}

async function prune(target: ReturnType<typeof openStore>, now: Date, keepDays: number) {
  const manifests = (await target.list("db")).filter((f) => f.key.endsWith(".json")).map((f) => f.key).sort().reverse();
  const cutoff = new Date(now.getTime() - keepDays * 86_400_000).toISOString().replace(/[-:]|\.\d+/g, "");
  const old = manifests.slice(7).filter((key) => path.basename(key, ".json") < cutoff);
  if (old.length === 0) return 0;
  // A file goes only when no remaining backup needs it.
  const kept = new Set<string>();
  for (const key of manifests.filter((k) => !old.includes(k))) {
    for (const f of (JSON.parse(new TextDecoder().decode(await target.get(key))) as Manifest).files) kept.add(f.key);
  }
  for (const key of old) {
    await target.remove(key.replace(/json$/, "dump"));
    await target.remove(key);
  }
  for (const f of await target.list("files")) if (!kept.has(f.key.slice("files/".length))) await target.remove(f.key);
  return old.length;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
