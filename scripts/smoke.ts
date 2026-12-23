// Read-only check of a deployed site, for staging and right after a release.
//   npm run smoke -- https://staging.example.com
// It signs in to nothing and changes nothing.
const base = process.argv[2]?.replace(/\/$/, "");
if (!base) { console.error("Usage: npm run smoke -- https://your-site"); process.exit(1); }

const get = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: "manual", ...init });
const need = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };

const checks: [string, () => Promise<void>][] = [
  ["The app and its database answer", async () => {
    const r = await get("/api/health");
    need(r.status === 200 && (await r.json()).status === "ok", `/api/health answered ${r.status}`);
  }],
  ["The site uses HTTPS", async () => need(/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(base), "The address does not start with https://")],
  ["The sign-in page and public form load", async () => {
    for (const path of ["/login", "/apply"]) { const r = await get(path); need(r.status === 200, `${path} answered ${r.status}`); }
  }],
  ["Security headers are set", async () => {
    const { headers } = await get("/login");
    for (const name of ["content-security-policy", "x-content-type-options", "referrer-policy"]) need(headers.has(name), `${name} is missing`);
    if (base.startsWith("https:")) need(headers.has("strict-transport-security"), "strict-transport-security is missing");
  }],
  ["Back-office pages ask for a sign-in", async () => {
    for (const path of ["/admin/dashboard", "/manager/students"]) {
      const r = await get(path);
      need([302, 303, 307, 308].includes(r.status) && (r.headers.get("location") ?? "").includes("/login"), `${path} answered ${r.status}`);
    }
  }],
  ["Exports, reports and jobs refuse strangers", async () => {
    for (const path of ["/api/students/export", "/api/reports/revenue?format=csv", "/api/cron/daily", "/api/cron/reminders"]) {
      const r = await get(path);
      need(r.status !== 200 && r.status < 500, `${path} answered ${r.status}`);
    }
    const r = await get("/api/verification", { method: "POST", body: "{}" });
    need([401, 403, 404, 503].includes(r.status), `/api/verification answered ${r.status}`);
  }],
  ["An invented student link shows nothing", async () => {
    const r = await get("/student/not-a-real-link");
    need(r.status < 500 && !/Rent|Agreement to sign/.test(await r.text()), "The page showed portal content");
  }],
  ["Webhooks refuse unsigned messages", async () => {
    const r = await get("/api/webhooks/stripe", { method: "POST", body: "{}" });
    need(r.status >= 400, `/api/webhooks/stripe answered ${r.status}`);
  }],
];

async function main() {
  let failed = 0;
  for (const [name, check] of checks) {
    try { await check(); console.log(`ok      ${name}`); }
    catch (error) { failed++; console.log(`FAILED  ${name}: ${error instanceof Error ? error.message : error}`); }
  }
  console.log(failed ? `\n${failed} of ${checks.length} checks failed.` : `\nAll ${checks.length} checks passed.`);
  process.exit(failed ? 1 : 0);
}
void main();
