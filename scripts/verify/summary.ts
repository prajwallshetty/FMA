// Writes docs/TEST_RESULTS.md from .data/verification/report.json.
import { readFileSync, writeFileSync } from "node:fs";
import { CASES, MODULES } from "../../src/modules/verification/catalogue";
import { outcomes, reportSchema } from "../../src/modules/verification/report";

const report = reportSchema.parse(JSON.parse(readFileSync(process.argv[2] ?? ".data/verification/report.json", "utf8")));
const results = new Map(outcomes(report, CASES).recorded.map((r) => [r.testId, r]));
const count = (status: string) => report.tests.filter((t) => t.status === status).length;
const label = (id: string) => { const status = results.get(id)?.status; return status === "PASS" ? "Passed" : status === "FAIL" ? "**Failed**" : "Not tested"; };
const passed = CASES.filter((c) => results.get(c.id)?.status === "PASS").length;
const failed = CASES.filter((c) => results.get(c.id)?.status === "FAIL").length;
const open = CASES.filter((c) => !results.has(c.id));
const minutes = Math.round((report.finishedAt.getTime() - report.startedAt.getTime()) / 60_000);

const lines = [
  "# Automated test results",
  "",
  "<!-- Written by `npm run verify:summary`. Do not edit by hand. -->",
  "",
  `Commit \`${report.commit.slice(0, 7)}\`${report.dirty ? " **with uncommitted changes**" : ""}, ${report.finishedAt.toISOString().slice(0, 16).replace("T", " ")} UTC, ${minutes} minutes, on: ${report.environment}.`,
  "",
  "| | |",
  "| --- | --- |",
  `| Automated tests | ${count("passed")} passed, ${count("failed")} failed, ${count("skipped")} skipped |`,
  `| Production build | ${report.buildOk ? "Succeeded" : report.buildOk === false ? "**Failed**" : "Not run"} |`,
  `| Test cases | ${passed} of ${CASES.length} passed, ${failed} failed, ${open.length} not tested |`,
  "",
  "A test case passes only if every automated test behind it ran and passed. The cases not tested need a person, a live account or a deployed site.",
  "",
  ...(count("failed") ? ["## Failures", "", ...report.tests.filter((t) => t.status === "failed").map((t) => `- \`${t.key}\`: ${(t.error ?? "").split("\n")[0]}`), ""] : []),
  "## Not tested",
  "",
  ...open.map((c) => `- **${c.id}** ${c.name}${c.critical ? " (critical)" : ""}`),
  "",
  "## All cases",
  "",
  "| ID | Test case | Workflow | Tests | Result |",
  "| --- | --- | --- | --- | --- |",
  ...MODULES.flatMap(([key, name]) => [`| | **${name}** | | | |`, ...CASES.filter((c) => c.module === key).map((c) => `| ${c.id} | ${c.name} | ${c.workflow ? `TEST ${c.workflow}` : ""} | ${c.tests.length || ""} | ${label(c.id)} |`)]),
  "",
];
writeFileSync("docs/TEST_RESULTS.md", lines.join("\n"));
console.log(`docs/TEST_RESULTS.md: ${passed} passed, ${failed} failed, ${open.length} not tested`);
