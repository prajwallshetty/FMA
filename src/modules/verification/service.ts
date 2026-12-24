import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { DomainError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { Actor } from "@/lib/permissions/actor";
import { DOCUMENT_TYPES, storeUpload } from "@/lib/uploads";
import { CASES, caseById, MODULES, type Case } from "./catalogue";
import { environmentName, runCheck, runningCommit } from "./checks";
import { outcomes, reportSchema } from "./report";
import { RoleName, type VerificationStatus } from "@/generated/prisma/enums";
import type { VerificationResult } from "@/generated/prisma/client";

export type RetestStatus = "Not needed" | "Retest needed" | "Fixed on retest" | "Failed again";
export type CaseState = Case & { status: VerificationStatus; latest: VerificationResult | null; retest: RetestStatus };

function assertAdmin(actor: Actor) {
  if (actor.role !== RoleName.ADMIN) throw new ForbiddenError();
}

/** Results newest first. A test that failed before says so, even once it passes. */
export function retestStatus(history: { status: VerificationStatus }[]): RetestStatus {
  const [latest, ...earlier] = history.filter((r) => r.status === "PASS" || r.status === "FAIL");
  if (!latest) return "Not needed";
  if (latest.status === "FAIL") return earlier[0]?.status === "FAIL" ? "Failed again" : "Retest needed";
  return earlier.some((r) => r.status === "FAIL") ? "Fixed on retest" : "Not needed";
}

export async function verificationOverview(actor: Actor) {
  assertAdmin(actor);
  const [results, lastBuild, lastCheck, lastTests] = await Promise.all([
    db.verificationResult.findMany({ where: { testId: { in: CASES.map((c) => c.id) } }, orderBy: [{ executedAt: "desc" }, { createdAt: "desc" }], take: 5000 }),
    db.verificationRun.findFirst({ where: { buildOk: true }, orderBy: { finishedAt: "desc" } }),
    db.verificationRun.findFirst({ where: { method: "DEPLOYMENT_CHECK" }, orderBy: { finishedAt: "desc" } }),
    db.verificationRun.findFirst({ where: { method: "AUTOMATED", buildOk: { not: null } }, orderBy: { finishedAt: "desc" } }),
  ]);
  const byCase = Map.groupBy(results, (r) => r.testId);
  // A case nobody has recorded a result for is not tested. There is no other default.
  const cases: CaseState[] = CASES.map((item) => {
    const history = byCase.get(item.id) ?? [];
    return { ...item, latest: history[0] ?? null, status: history[0]?.status ?? "NOT_TESTED", retest: retestStatus(history) };
  });
  const count = (status: VerificationStatus) => cases.filter((c) => c.status === status).length;
  return {
    cases,
    modules: MODULES.map(([key, name]) => ({ key, name, cases: cases.filter((c) => c.module === key) })),
    totals: { total: cases.length, pass: count("PASS"), fail: count("FAIL"), blocked: count("BLOCKED"), notTested: count("NOT_TESTED"), inProgress: count("IN_PROGRESS") },
    critical: cases.filter((c) => c.critical && c.status === "FAIL"),
    lastExecution: results[0]?.executedAt ?? null,
    lastBuild,
    lastCheck,
    lastTests,
    running: runningCommit(),
    environment: environmentName(),
  };
}

export async function verificationCase(actor: Actor, id: string) {
  assertAdmin(actor);
  const item = caseById(id);
  if (!item) throw new NotFoundError();
  const history = await db.verificationResult.findMany({ where: { testId: id }, include: { run: true }, orderBy: [{ executedAt: "desc" }, { createdAt: "desc" }], take: 50 });
  return { ...item, history, status: history[0]?.status ?? ("NOT_TESTED" as const), retest: retestStatus(history) };
}

/** Runs every live check against this deployment and records what it found. */
export async function runDeploymentChecks(actor: Actor) {
  assertAdmin(actor);
  const startedAt = new Date();
  const cases = CASES.filter((c) => c.check);
  const found = await Promise.all(cases.map(async (item) => ({ item, ...(await runCheck(item.check!)) })));
  const finishedAt = new Date();
  const environment = environmentName();
  const commit = runningCommit();
  const summary = Object.fromEntries(["PASS", "FAIL", "BLOCKED", "NOT_TESTED"].map((s) => [s, found.filter((f) => f.status === s).length]));
  await db.verificationRun.create({
    data: {
      method: "DEPLOYMENT_CHECK", environment, commit, startedAt, finishedAt, summary, recordedBy: actor.email,
      results: {
        create: found.map(({ item, status, actual }) => ({
          testId: item.id, status, method: "DEPLOYMENT_CHECK" as const, environment, commit, actual, failure: status === "FAIL" ? actual : null, evidence: "Live check of this deployment", recordedBy: actor.email, executedAt: finishedAt,
        })),
      },
    },
  });
  await audit(actor, { action: "verification.checks_run", entityType: "VerificationRun", metadata: summary });
  return summary;
}

/** Stores what a test report proves. Called by the import script and the protected endpoint, never from a form. */
export async function importReport(raw: unknown, recordedBy: string) {
  const report = reportSchema.parse(raw);
  const { recorded, incomplete } = outcomes(report, CASES);
  const summary = {
    tests: report.tests.length,
    passed: report.tests.filter((t) => t.status === "passed").length,
    failed: report.tests.filter((t) => t.status === "failed").length,
    skipped: report.tests.filter((t) => t.status === "skipped").length,
    cases: recorded.length,
    incomplete,
  };
  const run = await db.verificationRun.create({
    data: {
      method: "AUTOMATED", environment: report.environment, commit: report.commit, dirty: report.dirty, buildOk: report.buildOk, startedAt: report.startedAt, finishedAt: report.finishedAt, summary, recordedBy,
      results: {
        create: recorded.map((r) => ({
          ...r, method: "AUTOMATED" as const, environment: report.environment, commit: report.commit, evidence: `Test report of ${report.finishedAt.toISOString().slice(0, 16).replace("T", " ")} UTC, version ${report.commit.slice(0, 7)}${report.dirty ? " with uncommitted changes" : ""}`, recordedBy, executedAt: report.finishedAt,
        })),
      },
    },
  });
  return { runId: run.id, ...summary };
}

export type ManualResult = { testId: string; status: VerificationStatus; actual: string; environment: string; failure?: string; evidence?: string; linkedBug?: string };

/** An admin's own check. Always stored and shown as manual, with their name. */
export async function recordManualResult(actor: Actor, input: ManualResult, file: FormDataEntryValue | null) {
  assertAdmin(actor);
  if (!caseById(input.testId)) throw new NotFoundError();
  if (input.status === "FAIL" && !input.failure) throw new DomainError("Describe what went wrong.", { failure: "Describe what went wrong." });
  const hasFile = file instanceof File && file.size > 0;
  if (input.status === "PASS" && !input.evidence && !hasFile) throw new DomainError("A pass needs evidence.", { evidence: "Add a note, a link or a file that shows it." });
  const stored = hasFile ? await storeUpload(file, `verification/${input.testId}`, DOCUMENT_TYPES, actor.userId, "file") : null;
  const result = await db.verificationResult.create({
    data: { ...input, failure: input.status === "FAIL" ? input.failure : null, method: "MANUAL", commit: runningCommit(), evidenceKey: stored?.storageKey, recordedBy: `${actor.name} (${actor.email})`, executedAt: new Date() },
  });
  await audit(actor, { action: "verification.manual_result", entityType: "VerificationResult", entityId: result.id, metadata: { testId: input.testId, status: input.status } });
}

export async function evidenceKey(actor: Actor, id: string) {
  assertAdmin(actor);
  return (await db.verificationResult.findUnique({ where: { id }, select: { evidenceKey: true } }))?.evidenceKey ?? undefined;
}
