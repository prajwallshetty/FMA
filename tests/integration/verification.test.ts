import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { ForbiddenError } from "@/lib/errors";
import { CASES, MODULES } from "@/modules/verification/catalogue";
import { outcomes, type Report } from "@/modules/verification/report";
import { importReport, recordManualResult, retestStatus, runDeploymentChecks, verificationCase, verificationOverview } from "@/modules/verification/service";
import { makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  await db.$executeRawUnsafe('TRUNCATE "VerificationRun", "VerificationResult" CASCADE');
  w = await makeWorld();
});

const target = CASES.find((c) => c.tests.length > 1)!;
const report = (tests: Report["tests"], at = "2026-01-01T10:00:00Z"): Report => ({ commit: "abcdef1234567", dirty: false, environment: "Test", startedAt: new Date(at), finishedAt: new Date(at), buildOk: true, tests });
const all = (status: "passed" | "failed" | "skipped") => target.tests.map((key) => ({ key, status, ms: 10, ...(status === "failed" ? { error: "it broke" } : {}) }));

describe("the test catalogue", () => {
  it("covers all 29 modules with unique IDs, and every case can be proved", () => {
    expect(MODULES).toHaveLength(29);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const [key] of MODULES) expect(CASES.some((c) => c.module === key), key).toBe(true);
    for (const workflow of ["01", "02", "03", "04", "05", "06", "07", "08", "09"]) expect(CASES.some((c) => c.workflow === workflow), workflow).toBe(true);
  });

  it("only points at tests that exist", () => {
    // Titles written as templates are listed with the values they take.
    const sources = new Map(["tests/unit", "tests/integration", "tests/e2e"].flatMap((dir) => readdirSync(dir).filter((f) => /\.(test|spec)\.ts$/.test(f)).map((f) => [f.replace(/\.ts$/, ""), readFileSync(`${dir}/${f}`, "utf8")] as const)));
    const templates = [/^a new (ADMIN|MANAGER) session/, /^(Admin|Manager) signs in/, /loads cleanly for (admin|manager)@example\.com$/, /^every screen size: admin (residents|portfolio|operations|messaging|settings)$/];
    const missing = CASES.flatMap((c) => c.tests).filter((key) => {
      const [file, title] = [key.split("::")[0], key.split("::").slice(1).join("::")];
      if (file === "check") return !["production build", "type check", "lint", "secret scan", "npm audit (production dependencies)", "production restore drill"].includes(title);
      const source = sources.get(file);
      return !source || !(source.includes(title.replace(/"/g, '\\"')) || source.includes(title) || templates.some((t) => t.test(title)));
    });
    expect(missing).toEqual([]);
  });
});

describe("results", () => {
  it("everything is not tested until a result is recorded", async () => {
    const v = await verificationOverview(w.admin);
    expect(v.totals).toEqual({ total: CASES.length, pass: 0, fail: 0, blocked: 0, notTested: CASES.length, inProgress: 0 });
    expect([v.lastExecution, v.lastBuild, v.lastCheck, v.lastTests]).toEqual([null, null, null, null]);
  });

  it("passes a case only when all of its tests ran and passed", () => {
    expect(outcomes(report(all("passed")), [target]).recorded).toMatchObject([{ testId: target.id, status: "PASS" }]);
    expect(outcomes(report(all("passed").slice(1)), [target])).toEqual({ recorded: [], incomplete: [target.id] });
    expect(outcomes(report(all("skipped")), [target])).toEqual({ recorded: [], incomplete: [target.id] });
    expect(outcomes(report([...all("passed").slice(1), ...all("failed").slice(0, 1)]), [target]).recorded).toMatchObject([{ status: "FAIL", failure: expect.stringContaining("it broke") }]);
  });

  it("shows a failure, then that the retest passed, and keeps both", async () => {
    await importReport(report(all("failed")), "test");
    let v = await verificationOverview(w.admin);
    expect(v.totals.fail).toBe(1);
    expect(v.critical.map((c) => c.id)).toEqual(target.critical ? [target.id] : []);
    expect((await verificationCase(w.admin, target.id)).retest).toBe("Retest needed");
    await importReport(report(all("passed"), "2026-01-02T10:00:00Z"), "test");
    v = await verificationOverview(w.admin);
    expect(v.totals).toMatchObject({ pass: 1, fail: 0 });
    const item = await verificationCase(w.admin, target.id);
    expect(item).toMatchObject({ status: "PASS", retest: "Fixed on retest" });
    expect(item.history).toHaveLength(2);
    expect(retestStatus([{ status: "FAIL" }, { status: "FAIL" }])).toBe("Failed again");
  });

  it("labels manual results with the person's name, and a pass needs evidence", async () => {
    const input = { testId: "MOB-05", status: "PASS" as const, actual: "Signed on a phone", environment: "Staging" };
    await expect(recordManualResult(w.admin, input, null)).rejects.toThrow(/evidence/);
    await recordManualResult(w.admin, { ...input, evidence: "Photo in the shared folder" }, null);
    const [latest] = (await verificationCase(w.admin, "MOB-05")).history;
    expect(latest).toMatchObject({ method: "MANUAL", recordedBy: `${w.admin.name} (${w.admin.email})` });
    await expect(recordManualResult(w.admin, { ...input, status: "FAIL" }, null)).rejects.toThrow(/went wrong/);
  });

  it("only admins can see it or record anything", async () => {
    await expect(verificationOverview(w.managerA)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(runDeploymentChecks(w.managerA)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(recordManualResult(w.managerA, { testId: "MOB-05", status: "PASS", actual: "x", environment: "x", evidence: "x" }, null)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("live checks report what is missing as blocked, never as passed", async () => {
    await runDeploymentChecks(w.admin);
    const status = async (id: string) => (await verificationCase(w.admin, id)).status;
    expect(await status("DEP-02")).toBe("PASS"); // the database answers
    expect(await status("DEP-03")).toBe("PASS"); // migrations are applied
    expect(await status("WA-06")).toBe("BLOCKED"); // no WhatsApp credentials
    expect(await status("PAY-05")).toBe("BLOCKED"); // no Stripe credentials
    expect(await status("DEP-07")).toBe("NOT_TESTED"); // the jobs never ran
    expect((await verificationOverview(w.admin)).lastCheck).not.toBeNull();
  });

  it("refuses a report that is not one", async () => {
    await expect(importReport({ tests: [{ key: "x", status: "PASS" }] }, "test")).rejects.toThrow();
    expect(await db.verificationResult.count()).toBe(0);
  });
});
