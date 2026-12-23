import { z } from "zod";
import type { Case } from "./catalogue";

// The report written by scripts/verify/collect.ts from the test runners' own output.
export const reportSchema = z.object({
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  dirty: z.boolean(),
  environment: z.string().min(1).max(120),
  startedAt: z.coerce.date(),
  finishedAt: z.coerce.date(),
  buildOk: z.boolean().nullable(),
  tests: z.array(z.object({ key: z.string().min(1).max(400), status: z.enum(["passed", "failed", "skipped"]), ms: z.number().min(0), error: z.string().max(4000).optional() })).max(5000),
});
export type Report = z.infer<typeof reportSchema>;

export type CaseOutcome = { testId: string; status: "PASS" | "FAIL"; actual: string; failure: string | null };

const title = (key: string) => key.split("::").slice(1).join("::");

/**
 * What a report proves about each case. A case passes only when every one of its
 * tests ran and passed. If some did not run, nothing is recorded, so an
 * incomplete run can never turn a case green.
 */
export function outcomes(report: Report, cases: Case[]) {
  const byKey = new Map<string, Report["tests"]>();
  for (const t of report.tests) byKey.set(t.key, [...(byKey.get(t.key) ?? []), t]);
  const recorded: CaseOutcome[] = [];
  const incomplete: string[] = [];
  for (const item of cases) {
    if (item.tests.length === 0) continue;
    const runs = item.tests.map((key) => ({ key, runs: byKey.get(key) ?? [] }));
    const all = runs.flatMap((r) => r.runs);
    const failed = all.filter((t) => t.status === "failed");
    if (failed.length > 0) {
      recorded.push({ testId: item.id, status: "FAIL", actual: `${failed.length} of ${item.tests.length} automated tests failed: ${failed.map((t) => title(t.key)).join("; ")}`, failure: failed.map((t) => `${title(t.key)}\n${t.error ?? "No error text in the report."}`).join("\n\n").slice(0, 4000) });
    } else if (runs.every((r) => r.runs.length > 0 && r.runs.every((t) => t.status === "passed"))) {
      const seconds = (all.reduce((sum, t) => sum + t.ms, 0) / 1000).toFixed(1);
      recorded.push({ testId: item.id, status: "PASS", actual: `${item.tests.length === 1 ? "The automated test" : `All ${item.tests.length} automated tests`} passed in ${seconds} s: ${item.tests.map(title).join("; ")}`, failure: null });
    } else if (all.length > 0) incomplete.push(item.id);
  }
  return { recorded, incomplete };
}
