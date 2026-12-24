// Turns the test runners' own output into one report for Settings > System
// verification. It copies results. It never decides that something passed.
//   npx tsx scripts/verify/collect.ts <folder> <report.json> [--build]
// The folder holds vitest*.json, playwright*.json and checks.jsonl. --build says
// that a full run, with the production build, produced it.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Report } from "../../src/modules/verification/report";

type Test = Report["tests"][number];
type VitestReport = { startTime: number; testResults: { name: string; endTime: number; message?: string; assertionResults: { title: string; status: string; duration?: number; failureMessages?: string[] }[] }[] };
type PwSuite = { file?: string; suites?: PwSuite[]; specs?: { title: string; file: string; tests: { status: string; results: { status: string; duration: number; error?: { message?: string } }[] }[] }[] };
type PwReport = { stats: { startTime: string; duration: number }; suites: PwSuite[]; errors?: { message?: string }[] };

// Terminal colours, and control characters a database will not store.
const clean = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, 3900);
const stem = (file: string) => path.basename(file).replace(/\.ts$/, "");

function fromVitest(report: VitestReport): Test[] {
  return report.testResults.flatMap((file) =>
    file.assertionResults.map((t) => ({
      key: `${stem(file.name)}::${t.title}`,
      status: t.status === "passed" ? ("passed" as const) : t.status === "failed" ? ("failed" as const) : ("skipped" as const),
      ms: t.duration ?? 0,
      ...(t.status === "failed" ? { error: clean((t.failureMessages ?? []).join("\n")) } : {}),
    })),
  );
}

function fromPlaywright(suite: PwSuite): Test[] {
  const own = (suite.specs ?? []).flatMap((spec) =>
    spec.tests.map((t) => {
      const last = t.results.at(-1);
      // "flaky" passed only on a second try. That is not a pass here.
      const status = t.status === "expected" && last?.status === "passed" ? ("passed" as const) : t.status === "skipped" || !last ? ("skipped" as const) : ("failed" as const);
      return { key: `${stem(spec.file)}::${spec.title}`, status, ms: t.results.reduce((sum, r) => sum + r.duration, 0), ...(status === "failed" ? { error: clean(last?.error?.message ?? t.status) } : {}) };
    }),
  );
  return [...own, ...(suite.suites ?? []).flatMap(fromPlaywright)];
}

export function collect(folder: string, full: boolean): Report {
  const read = <T>(name: string) => JSON.parse(readFileSync(path.join(folder, name), "utf8")) as T;
  const names = readdirSync(folder).sort();
  const tests: Test[] = [];
  const times: number[] = [];
  for (const name of names.filter((n) => /^vitest.*\.json$/.test(n))) {
    const report = read<VitestReport>(name);
    times.push(report.startTime, ...report.testResults.map((f) => f.endTime));
    tests.push(...fromVitest(report));
  }
  for (const name of names.filter((n) => /^playwright.*\.json$/.test(n))) {
    const report = read<PwReport>(name);
    const start = Date.parse(report.stats.startTime);
    times.push(start, start + report.stats.duration);
    tests.push(...report.suites.flatMap(fromPlaywright));
  }
  const checksFile = path.join(folder, "checks.jsonl");
  if (existsSync(checksFile)) {
    for (const line of readFileSync(checksFile, "utf8").split("\n").filter(Boolean)) {
      const c = JSON.parse(line) as { name: string; ok: boolean; ms: number; at: number; error?: string };
      times.push(c.at);
      tests.push({ key: `check::${c.name}`, status: c.ok ? "passed" : "failed", ms: c.ms, ...(c.ok ? {} : { error: clean(c.error ?? "Failed") }) });
    }
  }
  if (tests.length === 0) throw new Error(`No results found in ${folder}`);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  return {
    commit: git("rev-parse", "HEAD"),
    dirty: git("status", "--porcelain") !== "",
    environment: process.env.VERIFY_ENVIRONMENT ?? (process.env.CI ? "CI, isolated test database" : "Local, isolated test database"),
    startedAt: new Date(Math.min(...times)),
    finishedAt: new Date(Math.max(...times)),
    buildOk: full ? (tests.find((t) => t.key === "check::production build")?.status === "passed") : null,
    tests,
  };
}

if (process.argv[1]?.endsWith("collect.ts")) {
  const [folder, output] = process.argv.slice(2);
  if (!folder || !output) { console.error("Usage: collect.ts <folder> <report.json> [--build]"); process.exit(1); }
  const report = collect(folder, process.argv.includes("--build"));
  writeFileSync(output, JSON.stringify(report, null, 1));
  const count = (s: string) => report.tests.filter((t) => t.status === s).length;
  console.log(`${output}: ${count("passed")} passed, ${count("failed")} failed, ${count("skipped")} skipped`);
}
