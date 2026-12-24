// Restores a backup into an EMPTY database and checks that every table and file
// matches what was backed up. It never overwrites: a database that already has
// tables is refused, so a restore can not destroy live data by mistake.
//   BACKUP_TARGET        where backups are kept
//   BACKUP_ENCRYPTION_KEY the key the backup was made with
//   RESTORE_DATABASE_URL an empty database
//   RESTORE_FILES_TO     s3://bucket or a folder for the files (optional)
//   npx tsx scripts/backup/restore.ts [stamp] [--report file.json]    default: the newest backup
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect, digest, fingerprint, need, openBackupStore, openStore, pgEnv, pgTool, type Manifest } from "./lib";

async function main() {
  const started = Date.now();
  const target = openBackupStore(need("BACKUP_TARGET"));
  const url = need("RESTORE_DATABASE_URL");
  if (url === process.env.DATABASE_URL) throw new Error("RESTORE_DATABASE_URL is the live database. Restore into an empty one.");
  const args = process.argv.slice(2);
  const reportFile = args.includes("--report") ? args[args.indexOf("--report") + 1] : null;
  const wanted = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--report");

  const stamps = (await target.list("db")).filter((f) => f.key.endsWith(".json")).map((f) => path.basename(f.key, ".json")).sort();
  const stamp = wanted ?? stamps.at(-1);
  if (!stamp || !stamps.includes(stamp)) throw new Error(wanted ? `No backup ${wanted}` : "No finished backup found");
  const manifest = JSON.parse(new TextDecoder().decode(await target.get(`db/${stamp}.json`))) as Manifest;
  const dump = await target.get(`db/${stamp}.dump`);
  if (digest(dump) !== manifest.dump.sha256) throw new Error("The backup file is damaged: its checksum does not match.");

  const client = await connect(url);
  const { rows: [{ n }] } = await client.query("select count(*)::int n from pg_tables where schemaname = 'public'");
  if (n > 0) { await client.end(); throw new Error(`The restore database already has ${n} tables. Use an empty database.`); }

  const work = await mkdtemp(path.join(tmpdir(), "fma-restore-"));
  const problems: string[] = [];
  let restoredFiles = 0;
  try {
    const file = path.join(work, "db.dump");
    await writeFile(file, dump);
    const run = spawnSync(pgTool("pg_restore"), ["--no-owner", "--no-privileges", "--exit-on-error", `--dbname=${new URL(url).pathname.slice(1)}`, file], { env: pgEnv(url), encoding: "utf8" });
    if (run.status !== 0) throw new Error(`pg_restore failed: ${run.error?.message ?? run.stderr}`);

    const now = await fingerprint(client);
    for (const name of new Set([...Object.keys(manifest.tables), ...Object.keys(now)])) {
      const before = manifest.tables[name], after = now[name];
      if (!before || !after || before.rows !== after.rows || before.md5 !== after.md5) problems.push(`table ${name}: ${before?.rows ?? "none"} rows backed up, ${after?.rows ?? "none"} restored, or different content`);
    }

    // Every stored document has its checksum in the database, so files are checked against that.
    const sums = new Map((await client.query<{ k: string; s: string }>('select "storageKey" k, "sha256" s from "DocumentVersion"')).rows.map((r) => [r.k, r.s]));
    const destination = process.env.RESTORE_FILES_TO ? openStore(process.env.RESTORE_FILES_TO) : null;
    for (const { key, bytes } of manifest.files) {
      let reason = "not in the backup";
      const content = await target.get(`files/${key}`).catch((error: Error) => { if (error.message.includes("decrypted")) reason = "content changed"; return null; });
      if (!content) problems.push(`file ${key}: ${reason}`);
      else if (content.length !== bytes || (sums.has(key) && digest(content) !== sums.get(key))) problems.push(`file ${key}: content changed`);
      else { await destination?.put(key, content); restoredFiles++; }
    }
  } finally {
    await client.end();
    await rm(work, { recursive: true, force: true });
  }

  const report = {
    ok: problems.length === 0,
    stamp,
    backupCreatedAt: manifest.createdAt,
    finishedAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    tables: Object.keys(manifest.tables).length,
    rows: Object.values(manifest.tables).reduce((sum, t) => sum + t.rows, 0),
    files: restoredFiles,
    missingAtBackup: manifest.missing.length,
    problems,
  };
  if (reportFile) await writeFile(reportFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
