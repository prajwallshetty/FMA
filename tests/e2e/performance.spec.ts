import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { signIn } from "./helpers";

// Server time at a realistic size, and Lighthouse scores for a phone.
const BUDGET_MS = 800;
const LIGHTHOUSE = "lighthouse@13.9.1";

test.beforeAll(async () => {
  const url = process.env.E2E_DATABASE_URL;
  if (!url || !/localhost|127\.0\.0\.1/.test(url)) throw new Error("E2E_DATABASE_URL must be a local database");
  const client = new Client({ connectionString: url });
  await client.connect();
  if (!(await client.query(`select 1 from "Property" where "id" = 'vp1'`)).rowCount) await client.query(readFileSync("tests/e2e/volume.sql", "utf8"));
  await client.end();
});

async function serverTimes(page: Page, paths: string[]) {
  const slow: string[] = [];
  for (const path of paths) {
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      const response = await page.request.get(path);
      await response.body();
      expect(response.status(), path).toBe(200);
      if (i > 0) times.push(performance.now() - start);
    }
    const median = Math.round(times.sort((a, b) => a - b)[1]);
    console.log(`TIMING ${path} ${median} ms`);
    if (median > BUDGET_MS) slow.push(`${path} took ${median} ms`);
  }
  expect(slow).toEqual([]);
}

const PAGES = ["dashboard", "students", "students?q=resident%201999", "students/vs7", "students/vs7/activity", "applications", "allocations", "properties", "properties/vp1", "rooms", "landlords", "rent", "documents", "cleaning", "maintenance", "check-in-out", "notifications", "reports", "operations", "inspections", "search?q=resident"];

test("admin pages answer within budget with 2,000 residents", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await serverTimes(page, [...PAGES.map((p) => `/admin/${p}`), "/admin/settings/audit"]);
});

test("reports and exports answer within budget with 24,000 invoices", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await serverTimes(page, [...["revenue", "outstanding", "overdue", "occupancy", "property-performance", "landlord-summary", "property-financials", "retention", "upcoming-vacancies", "cleaning-properties", "maintenance-frequency"].map((key) => `/admin/reports?report=${key}`), "/api/students/export"]);
});

test("manager pages answer within budget with 1,000 residents in scope", async ({ page }) => {
  await signIn(page, "manager@example.com");
  await serverTimes(page, PAGES.map((p) => `/manager/${p}`));
});

/** Many people at once: each opens a page, reads for a moment and opens the next. */
test("many people working at the same time get answers without errors", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  const PEOPLE = 60;
  const cookies = [];
  for (const email of ["admin@example.com", "manager@example.com"]) {
    const context = await browser.newContext({ baseURL });
    const person = await context.newPage();
    await signIn(person, email);
    cookies.push(`sams_session=${(await context.cookies()).find((c) => c.name === "sams_session")!.value}`);
    await context.close();
  }
  await signIn(page, "admin@example.com");
  await page.goto("/admin/students/vs7");
  await page.getByRole("button", { name: /enerate link/ }).first().click();
  const portal = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  const kinds = [
    { name: "manager", headers: { cookie: cookies[1] }, paths: ["dashboard", "students", "rent", "cleaning", "maintenance", "operations", "students/vs7", "properties/vp1"].map((p) => `/manager/${p}`) },
    { name: "admin", headers: { cookie: cookies[0] }, paths: ["dashboard", "students?q=resident%2019", "rent", "operations", "reports?report=occupancy", "search?q=resident"].map((p) => `/admin/${p}`) },
    // Most people using the system at once will be students.
    ...["a", "b", "c", "d"].map(() => ({ name: "student", headers: { cookie: "" }, paths: [portal, `${portal}?tab=todo`] })),
  ];
  const run = async (name: string, seconds: number, thinkMs: number) => {
    const times: number[] = [];
    const wrong: string[] = [];
    const end = Date.now() + seconds * 1000;
    await Promise.all(Array.from({ length: PEOPLE }, async (_, i) => {
      const kind = kinds[i % kinds.length];
      await new Promise((r) => setTimeout(r, (i / PEOPLE) * thinkMs));
      for (let step = i; Date.now() < end; step++) {
        const path = kind.paths[step % kind.paths.length];
        const start = performance.now();
        const response = await fetch(`${baseURL}${path}`, { headers: { ...kind.headers, "x-forwarded-for": `10.9.0.${i + 1}` }, redirect: "manual" });
        const body = await response.text();
        times.push(performance.now() - start);
        if (response.status !== 200 || !body.includes("</html>")) wrong.push(`${kind.name} ${path.startsWith("/student") ? "portal" : path}: ${response.status}`);
        await new Promise((r) => setTimeout(r, thinkMs));
      }
    }));
    times.sort((a, b) => a - b);
    const at = (share: number) => Math.round(times[Math.floor(times.length * share)]);
    console.log(`LOAD ${name}: ${PEOPLE} people, a page every ${thinkMs / 1000} s each, ${times.length} pages in ${seconds} s (${(times.length / seconds).toFixed(1)} a second), median ${at(0.5)} ms, 95% within ${at(0.95)} ms, slowest ${Math.round(times.at(-1)!)} ms, ${wrong.length} errors`);
    expect(wrong, name).toEqual([]);
    return at(0.95);
  };
  console.log(`LOAD machine: ${cpus().length} x ${cpus()[0].model}, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}. One server process; the database and this test share the machine.`);
  expect(await run("reading", 30, 5000), "95% of pages while people read").toBeLessThan(1500);
  // More than one process can do. Answers get slower, but none may fail.
  await run("clicking without a pause", 15, 1000);
});

test("Lighthouse on a phone: performance, accessibility and best practices", async ({ page, baseURL }) => {
  test.setTimeout(400_000);
  await signIn(page, "admin@example.com");
  const cookie = (await page.context().cookies()).find((c) => c.name === "sams_session")!;
  const dir = mkdtempSync(path.join(tmpdir(), "fma-lh-"));
  const low: string[] = [];
  for (const [name, url, headers] of [["login", "/login", {}], ["apply", "/apply", {}], ["dashboard", "/admin/dashboard", { Cookie: `sams_session=${cookie.value}` }], ["students", "/admin/students", { Cookie: `sams_session=${cookie.value}` }]] as const) {
    // The connection and processor are really slowed down (slow 4G, 4x slower).
    // Lighthouse's default only calculates that from a fast load. It assumes that
    // content shown after a skeleton waited for every script, which jumps between
    // 0.8 and 3.6 seconds for the same page.
    // One run swings by 15 points on a shared machine, so this is the median of three.
    const runs = [1, 2, 3].map((i) => {
      const out = path.join(dir, `${name}-${i}.json`);
      execFileSync("npx", ["--yes", LIGHTHOUSE, `${baseURL}${url}`, "--quiet", "--throttling-method=devtools", "--output=json", `--output-path=${out}`, "--only-categories=performance,accessibility,best-practices", `--extra-headers=${JSON.stringify(headers)}`, "--chrome-flags=--headless=new --no-sandbox"], {
        env: { ...process.env, ...(process.env.CHROMIUM_PATH ? { CHROME_PATH: process.env.CHROMIUM_PATH } : {}) },
        stdio: "pipe",
      });
      const report = JSON.parse(readFileSync(out, "utf8"));
      expect(new URL(report.finalDisplayedUrl).pathname, "measured the page itself, not the sign-in screen").toBe(url);
      return report;
    });
    const score = (key: string) => runs.map((r) => Math.round(r.categories[key].score * 100)).sort((x, y) => x - y)[1];
    const scores = { performance: score("performance"), accessibility: score("accessibility"), "best-practices": score("best-practices") };
    const failing = new Set(runs.flatMap((r) => Object.values(r.audits as Record<string, { id: string; score: number | null; scoreDisplayMode: string }>).filter((x) => x.scoreDisplayMode === "binary" && x.score === 0).map((x) => x.id)));
    console.log(`LIGHTHOUSE ${url} ${JSON.stringify(scores)} runs ${runs.map((r) => Math.round(r.categories.performance.score * 100)).join("/")} LCP ${runs.map((r) => r.audits["largest-contentful-paint"].displayValue).join("/")} TBT ${runs.map((r) => r.audits["total-blocking-time"].displayValue).join("/")} failing: ${[...failing].join(", ") || "none"}`);
    if (scores.performance < 80 || scores.accessibility < 95 || scores["best-practices"] < 90) low.push(`${url} ${JSON.stringify(scores)}`);
  }
  expect(low).toEqual([]);
});
