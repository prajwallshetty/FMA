// Runs every automated check and writes .data/verification/report.json.
//   VERIFY_PG=postgresql://sams:sams@localhost:5432 VERIFY_SHARDS=3 npm run verify
// VERIFY_PG is a LOCAL PostgreSQL server where this may create and empty the
// databases sams_verify_t1.. and sams_verify_e2e1... Nothing else is touched.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

const server = process.env.VERIFY_PG ?? "";
if (!/^postgres(ql)?:\/\/[^/]*@(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)) throw new Error("VERIFY_PG must be a local server without a database name, for example postgresql://sams:sams@localhost:5432");
const shards = Math.max(1, Number(process.env.VERIFY_SHARDS ?? 1));
const folder = path.resolve(".data/verification/raw");
const numbers = Array.from({ length: shards }, (_, i) => i + 1);
let failed = false;

function run(name: string, command: string[], env: Record<string, string> = {}, record = false) {
  return new Promise<void>((resolve) => {
    const at = Date.now();
    let output = "";
    const child = spawn(command[0], command.slice(1), { env: { ...process.env, ...env } });
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (error) => (output += error.message));
    child.on("close", (code) => {
      const ok = code === 0;
      if (!ok) failed = true;
      if (record) appendFileSync(path.join(folder, "checks.jsonl"), JSON.stringify({ name, ok, ms: Date.now() - at, at: Date.now(), error: ok ? undefined : output.slice(-3000) }) + "\n");
      console.log(`${ok ? "ok    " : "FAILED"} ${name} (${Math.round((Date.now() - at) / 1000)} s)${ok ? "" : `\n${output.slice(-3000)}`}`);
      resolve();
    });
  });
}

async function databases(names: string[]) {
  const client = new Client({ connectionString: `${server}/postgres` });
  await client.connect();
  for (const name of names) if (!(await client.query("select 1 from pg_database where datname = $1", [name])).rowCount) await client.query(`create database "${name}"`);
  await client.end();
}

const browser = (name: string, i: number, args: string[], env: Record<string, string> = {}) =>
  run(name, ["npx", "playwright", "test", "--trace", "off", `--output=test-results/verify-${i}`, ...args], {
    E2E_PORT: String(3200 + i), E2E_SANDBOX: `.data/verify-e2e${i}`, E2E_DATABASE_URL: `${server}/sams_verify_e2e${i}`, E2E_REPORT: path.join(folder, `playwright-${i}.json`), ...env,
  });

async function main() {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await databases([...numbers.map((i) => `sams_verify_t${i}`), ...numbers.map((i) => `sams_verify_e2e${i}`), "sams_verify_e2e9"]);

  await Promise.all([
    run("type check", ["npm", "run", "typecheck"], {}, true),
    run("lint", ["npm", "run", "lint"], {}, true),
    run("secret scan", ["npm", "run", "check:secrets"], {}, true),
    run("npm audit (production dependencies)", ["npm", "audit", "--omit=dev", "--audit-level=moderate"], {}, true),
  ]);
  await run("production build", ["npm", "run", "build"], {}, true);
  await Promise.all(numbers.map((i) =>
    run(`unit and integration tests ${i}/${shards}`, ["npx", "vitest", "run", `--shard=${i}/${shards}`, "--reporter=json", `--outputFile=${path.join(folder, `vitest-${i}.json`)}`], { TEST_DATABASE_URL: `${server}/sams_verify_t${i}`, SANDBOX_DIR: `.data/verify-t${i}` }),
  ));
  await Promise.all(numbers.map((i) => browser(`browser tests ${i}/${shards}`, i, ["--fully-parallel", `--shard=${i}/${shards}`])));
  // On its own, so that nothing else slows down what it measures.
  await browser("performance tests", 9, ["performance"], { E2E_PERF: "1" });
  await run("report", ["npx", "tsx", "scripts/verify/collect.ts", folder, ".data/verification/report.json", "--build"]);
  console.log(failed ? "\nSomething failed. The report still lists every result." : "\nEverything passed.");
  process.exit(failed ? 1 : 0);
}

void main();
