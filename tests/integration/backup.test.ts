import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "@/lib/auth/crypto";
import { db } from "@/lib/database/client";
import { getStorage } from "@/lib/integrations/storage";
import { sandboxDir } from "@/lib/integrations/sandbox";
import { makeWorld, resetDatabase } from "../helpers";

// Runs the real scripts with the real PostgreSQL tools, against this run's own
// database and a second, empty one beside it.
const source = process.env.DATABASE_URL!;
const restoreName = `${new URL(source).pathname.slice(1)}_restore`;
const restoreUrl = Object.assign(new URL(source), { pathname: `/${restoreName}` }).toString();
const root = mkdtempSync(path.join(tmpdir(), "fma-drill-"));
const env = { ...process.env, BACKUP_TARGET: path.join(root, "backups"), FILES_SOURCE: path.join(sandboxDir(), "uploads"), RESTORE_FILES_TO: path.join(root, "restored") };

const tools = spawnSync(process.env.PG_BIN ? path.join(process.env.PG_BIN, "pg_dump") : "pg_dump", ["--version"], { encoding: "utf8" });

const backup = (extra = {}) => execFileSync("npx", ["tsx", "scripts/backup/backup.ts"], { env: { ...env, ...extra }, encoding: "utf8" });
const restore = (extra = {}) => spawnSync("npx", ["tsx", "scripts/backup/restore.ts"], { env: { ...env, RESTORE_DATABASE_URL: restoreUrl, ...extra }, encoding: "utf8" });

async function admin(...statements: string[]) {
  const client = new pg.Client({ connectionString: source });
  await client.connect();
  for (const text of statements) await client.query(text);
  await client.end();
}
const emptyRestoreDatabase = () => admin(`drop database if exists "${restoreName}"`, `create database "${restoreName}"`);

describe.skipIf(tools.status !== 0)("backup and restore", () => {
  let key: string;
  beforeAll(resetDatabase);
  beforeEach(async () => {
    rmSync(env.BACKUP_TARGET, { recursive: true, force: true });
    await resetDatabase();
    const w = await makeWorld();
    key = `students/${w.studentA.id}/passport.pdf`;
    const bytes = new TextEncoder().encode("%PDF-1.7 the student's passport");
    await getStorage().put(key, bytes, "application/pdf");
    await db.document.create({
      data: { title: "Passport", category: "STUDENT_ID", studentId: w.studentA.id, versions: { create: { version: 1, storageKey: key, fileName: "p.pdf", mimeType: "application/pdf", sizeBytes: bytes.length, sha256: sha256(bytes) } } },
    });
    await emptyRestoreDatabase();
  });
  afterAll(async () => {
    await admin(`drop database if exists "${restoreName}"`);
    rmSync(root, { recursive: true, force: true });
  });

  it("restores every table and every file exactly as they were", async () => {
    backup();
    const result = restore();
    expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout);
    expect(report).toMatchObject({ ok: true, files: 1, missingAtBackup: 0, problems: [] });
    expect(report.rows).toBeGreaterThan(20);
    const client = new pg.Client({ connectionString: restoreUrl });
    await client.connect();
    const { rows } = await client.query('select count(*)::int n from "Student"');
    await client.end();
    expect(rows[0].n).toBe(await db.student.count());
    expect(readFileSync(path.join(env.RESTORE_FILES_TO, key), "utf8")).toContain("the student's passport");
  }, 60_000);

  it("refuses to restore over a database that has data, or onto the live one", async () => {
    backup();
    expect(restore().status).toBe(0);
    const again = restore();
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("Use an empty database");
    expect(restore({ RESTORE_DATABASE_URL: source }).stderr).toContain("live database");
  }, 60_000);

  it("reports a damaged dump and a changed file instead of restoring quietly", async () => {
    backup();
    writeFileSync(path.join(env.BACKUP_TARGET, "files", key), "%PDF-1.7 the student's PASSPORT");
    const changed = restore();
    expect(changed.status).toBe(1);
    expect(JSON.parse(changed.stdout).problems).toEqual([`file ${key}: content changed`]);
    const dump = readdirSync(path.join(env.BACKUP_TARGET, "db")).find((f) => f.endsWith(".dump"))!;
    appendFileSync(path.join(env.BACKUP_TARGET, "db", dump), "x");
    expect(restore().stderr).toContain("damaged");
  }, 60_000);

  const KEY = "0123456789abcdef".repeat(4);
  const stored = () => readdirSync(env.BACKUP_TARGET, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));

  it("encrypts everything it stores, and restores it with the same key", async () => {
    expect(JSON.parse(backup({ BACKUP_ENCRYPTION_KEY: KEY }))).toMatchObject({ encrypted: true, files: 1 });
    for (const file of stored()) {
      const content = readFileSync(file);
      expect(content.subarray(0, 7).toString()).toBe("FMAENC1");
      expect(content.toString("latin1")).not.toMatch(/passport|Student|PGDMP|%PDF/);
    }
    // A second run copies nothing again and still records the true file size.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(JSON.parse(backup({ BACKUP_ENCRYPTION_KEY: KEY }))).toMatchObject({ copied: 0, files: 1 });
    const result = restore({ BACKUP_ENCRYPTION_KEY: KEY });
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, files: 1, problems: [] });
    expect(readFileSync(path.join(env.RESTORE_FILES_TO, key), "utf8")).toContain("the student's passport");
  }, 60_000);

  it("cannot be read with another key, or after anyone has changed it", async () => {
    backup({ BACKUP_ENCRYPTION_KEY: KEY });
    expect(restore({ BACKUP_ENCRYPTION_KEY: "f".repeat(64) }).stderr).toContain("wrong key");
    expect(restore().status).toBe(1);
    const file = path.join(env.BACKUP_TARGET, "files", key);
    const bytes = readFileSync(file);
    bytes[25] ^= 1;
    writeFileSync(file, bytes);
    const changed = restore({ BACKUP_ENCRYPTION_KEY: KEY });
    expect(changed.status).toBe(1);
    expect(JSON.parse(changed.stdout).problems).toEqual([`file ${key}: content changed`]);
  }, 60_000);

  it("refuses to put a readable copy into a bucket, and refuses a weak key", () => {
    expect(() => backup({ BACKUP_TARGET: "s3://somewhere/backups", BACKUP_ENCRYPTION_KEY: "" })).toThrow(/BACKUP_ENCRYPTION_KEY is required/);
    expect(() => backup({ BACKUP_ENCRYPTION_KEY: "secret" })).toThrow(/64 hex characters/);
  }, 60_000);

  it("removes backups past the retention period, but never the newest seven", async () => {
    backup();
    const folder = path.join(env.BACKUP_TARGET, "db");
    const manifest = readFileSync(path.join(folder, readdirSync(folder).find((f) => f.endsWith(".json"))!), "utf8");
    for (let day = 1; day <= 9; day++) {
      writeFileSync(path.join(folder, `2020010${day}T000000Z.json`), manifest.replace(/"files":\[.*?\]/, day === 1 ? '"files":[{"key":"old/only-here.pdf","bytes":3}]' : '"files":[]'));
      writeFileSync(path.join(folder, `2020010${day}T000000Z.dump`), "x");
    }
    await getStorage().put("old/only-here.pdf", new Uint8Array([1, 2, 3]), "application/pdf");
    writeFileSync(path.join(env.BACKUP_TARGET, "files", "orphan.pdf"), "old");
    // Eleven backups exist: two from now, nine from 2020. The newest seven stay.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(JSON.parse(backup())).toMatchObject({ removed: 4 });
    const left = readdirSync(folder).filter((f) => f.endsWith(".json"));
    expect(left).toHaveLength(7);
    expect(left).not.toContain("20200104T000000Z.json");
    expect(readdirSync(path.join(env.BACKUP_TARGET, "files"))).toEqual(["students"]);
    expect(restore().status).toBe(0);
  }, 60_000);
});

// The guard in the nightly workflow, run exactly as GitHub would run it.
describe("the nightly backup workflow", () => {
  const workflow = readFileSync(".github/workflows/backup.yml", "utf8");
  const guard = workflow.split("- name: Check the backup secrets\n        run: |\n")[1].split(/\n {6}- /)[0];
  const secrets = { DATABASE_URL: "x", FILES_SOURCE: "x", BACKUP_TARGET: "x", BACKUP_ENCRYPTION_KEY: "x", AWS_ACCESS_KEY_ID: "x", AWS_SECRET_ACCESS_KEY: "x", AWS_REGION: "x" };
  const run = (given: Record<string, string>) => spawnSync("bash", ["-e", "-c", guard], { env: { PATH: process.env.PATH!, ...given } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });

  it("fails, and says which secret is missing, instead of passing without a backup", () => {
    expect(run(secrets).status).toBe(0);
    for (const name of Object.keys(secrets)) expect(run({ ...secrets, [name]: "" }).status, name).toBe(1);
    expect(run({}).stdout).toContain("NO BACKUP WAS MADE");
    // No step is allowed to skip quietly.
    expect(workflow).not.toMatch(/^\s+(- )?if:|continue-on-error/m);
  });
});
