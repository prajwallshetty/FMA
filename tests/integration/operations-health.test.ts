import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, afterEach, vi } from "vitest";
import { configChecks } from "@/lib/config-check";
import { db } from "@/lib/database/client";
import { onRequestError } from "@/instrumentation";
import { CASES } from "@/modules/verification/catalogue";
import { backupProblem, operationsOverview, probeStorage, systemHealth, watchOperations } from "@/modules/monitoring/service";
import { makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

const BACKUP = CASES.find((c) => c.check === "backup")!.id;
const reported = (status: "PASS" | "FAIL", hoursAgo: number) =>
  db.verificationResult.create({ data: { testId: BACKUP, status, method: "AUTOMATED", environment: "Production backup", actual: status, recordedBy: "CI", executedAt: new Date(Date.now() - hoursAgo * 3_600_000) } });

describe("operations", () => {
  it("treats silence, an old success and a later failure as backup problems", async () => {
    expect(await backupProblem()).toBe("no successful backup has ever been reported");
    await reported("PASS", 50);
    expect(await backupProblem()).toBe("the last successful backup was 50 hours ago");
    await reported("PASS", 3);
    expect(await backupProblem()).toBeNull();
    await reported("FAIL", 1);
    expect(await backupProblem()).toBe("the last backup run failed");
  });

  it("requires backups and complete settings of the live system only, and tells admins once a day", async () => {
    expect((await systemHealth()).map((c) => c.name)).not.toContain("backup");
    vi.stubEnv("APP_ENV", "production");
    const checks = await systemHealth();
    expect(checks.find((c) => c.name === "backup")).toMatchObject({ ok: false });
    expect(checks.find((c) => c.name === "configuration")!.ok).toBe(false);
    expect(await watchOperations()).toEqual({ problems: ["backup"] });
    await watchOperations();
    expect(await db.notification.count({ where: { userId: w.admin.userId, type: "system.alert", channel: "IN_APP" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: w.managerA.userId, type: "system.alert" } })).toBe(0);
  });

  it("proves storage by writing, reading and removing a file", async () => {
    expect(await probeStorage()).toMatchObject({ ok: true, adapter: "local" });
  });

  it("records server errors without the address, message or input", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await onRequestError(
      Object.assign(new TypeError("student-a@test.local has no room"), { digest: "123" }),
      { path: "/student/secret-token", method: "GET", headers: {} },
      { routerKind: "App Router", routePath: "/student/[token]", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined },
    );
    const [row] = await db.errorEvent.findMany();
    expect(row).toMatchObject({ route: "/student/[token]", method: "GET", name: "TypeError", digest: "123" });
    expect(JSON.stringify(row)).not.toMatch(/secret-token|student-a/);
  });

  it("shows the overview to administrators only, with no addresses, message text or secrets", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_supersecret");
    await db.notification.create({ data: { userId: w.admin.userId, type: "test", title: "Private title", body: "student-a@test.local owes rent", channel: "EMAIL", status: "FAILED", lastError: "550 student-a@test.local", dedupeKey: randomUUID() } });
    await expect(operationsOverview(w.managerA)).rejects.toThrow();
    const overview = await operationsOverview(w.admin);
    expect(overview.notifications).toHaveLength(1);
    expect(JSON.stringify(overview)).not.toMatch(/re_supersecret|student-a@|Private title/);
  });

  it("finds settings that would fail silently, and never repeats a value", () => {
    const bad = configChecks({ APP_URL: "http://site.test", APP_SECRET: "hunter2", ALLOW_SANDBOX: "true", VERCEL: "1", STRIPE_SECRET_KEY: "sk_live_abc" });
    expect(bad.filter((c) => !c.ok && c.level === "error").map((c) => c.name)).toEqual(
      expect.arrayContaining(["Database", "Public address", "Application secret", "Scheduled jobs", "Test mode off", "File storage", "Email", "Stripe reports"]),
    );
    expect(JSON.stringify(bad)).not.toMatch(/sk_live_abc|hunter2/);
    const good = configChecks({
      DATABASE_URL: "postgres://x", APP_URL: "https://site.test", APP_SECRET: "x".repeat(32), CRON_SECRET: "y".repeat(32),
      S3_BUCKET: "b", AWS_REGION: "eu-central-1", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "s", EMAIL_FROM: "a@b.test", RESEND_API_KEY: "r",
    });
    expect(good.filter((c) => !c.ok && c.level === "error")).toEqual([]);
  });
});
