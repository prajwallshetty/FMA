import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import { signIn, toast } from "./helpers";

// Every page at every supported width, plus an accessibility scan on a phone and
// a desktop. Findings are collected first so one run lists all of them.
// SHOTS=<dir> also saves screenshots, for looking at the result.
const WIDTHS = [360, 390, 430, 768, 1280, 1920];
const SHOTS = process.env.SHOTS;

test.use({ hasTouch: true, reducedMotion: "reduce" } as never);

/** What sticks out of the page, ignoring anything inside its own scroll container. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width) return null;
    const scrolls = (el: Element | null): boolean =>
      !!el && el !== document.body && (/(auto|scroll|hidden|clip)/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
    const out = [...document.body.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > width + 1 && !scrolls(el.parentElement));
    const el = out.at(-1);
    return `${document.documentElement.scrollWidth - width}px wider: <${el?.tagName.toLowerCase()} class="${(el?.getAttribute("class") ?? "").slice(0, 80)}"> ${(el?.textContent ?? "").slice(0, 40)}`;
  });

async function audit(page: Page, paths: string[]) {
  const findings: string[] = [];
  for (const path of paths) {
    await page.setViewportSize({ width: 1280, height: 900 });
    const response = await page.goto(path);
    if (response?.status() !== 200) findings.push(`${path}: HTTP ${response?.status()}`);
    await page.waitForLoadState("networkidle");
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      const wide = await overflow(page);
      if (wide) findings.push(`${path} @${width}: ${wide}`);
      if (width === 390 || width === 1280) {
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of violations) findings.push(`${path} @${width}: axe ${v.id} (${v.impact}) ×${v.nodes.length}: ${v.nodes[0].target} ${v.nodes[0].any[0]?.message ?? ""}`.slice(0, 330));
        if (SHOTS) {
          mkdirSync(SHOTS, { recursive: true });
          await page.screenshot({ path: `${SHOTS}/${path.replace(/\W+/g, "_").slice(0, 60)}-${width}.png`, fullPage: true });
        }
      }
    }
  }
  report(findings);
}

/** One line per distinct cause with where it occurs, so a long list never hides one. */
function report(findings: string[]) {
  const causes = new Map<string, string[]>();
  for (const finding of findings) {
    const [, where, what] = finding.match(/^(.*?): ([^]*)$/)!;
    const cause = what.startsWith("axe") ? what.replace(/ ×\d+/, "").replace(/: [^]*?(?=Element|$)/, " ").replace(/\(foreground color: (\S+), background color: (\S+),[^]*/, "$1 on $2") : what;
    causes.set(cause, [...(causes.get(cause) ?? []), where]);
  }
  expect(findings.length, [...causes].map(([cause, at]) => `FINDING ${cause} | ${at.length}x: ${at.slice(0, 4).join(", ")}`).join("\n")).toBe(0);
}

/** The first record of each list, so detail pages are covered with real content. */
async function details(page: Page, lists: string[]) {
  const found: string[] = [];
  for (const list of lists) {
    await page.goto(list);
    await page.waitForLoadState("networkidle");
    const base = list.split("?")[0];
    const href = await page.evaluate((b) => [...document.querySelectorAll("main a[href]")].map((a) => a.getAttribute("href")!).find((h) => h.startsWith(`${b}/`) && /\/c[a-z0-9]{20,}$/.test(h)), base);
    if (href) found.push(href);
    else throw new Error(`No record to open on ${list}`);
  }
  return found;
}

const ADMIN = {
  "residents": ["dashboard", "students", "students/new", "applications", "check-in-out", "allocations", "allocations/new"],
  "portfolio": ["properties", "properties?view=table", "properties/new", "rooms", "landlords", "landlords/new", "contracts", "documents"],
  "operations": ["operations", "inspections", "inspections/new", "rent", "payments", "cleaning", "cleaning/new", "maintenance", "maintenance/new", "reports", "notifications", "search?q=Berlin"],
  "messaging": ["messages", "messages/send", "messages/templates", "messages/upcoming", "managers"],
  "settings": ["settings", "settings/users", "settings/invitations", "settings/roles", "settings/reminders", "settings/automations", "settings/automations/new", "settings/automations/new?trigger=rent.overdue", "settings/automations/history", "settings/whatsapp", "settings/integrations", "settings/verification", "settings/verification/SIG-01", "settings/audit"],
};

for (const [group, pages] of Object.entries(ADMIN)) {
  test(`every screen size: admin ${group}`, async ({ page }) => {
    await signIn(page, "admin@example.com");
    await audit(page, pages.map((p) => `/admin/${p}`));
  });
}

test("every screen size: record pages", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await audit(page, await details(page, ["students", "applications", "properties", "landlords", "contracts", "cleaning", "maintenance", "inspections?status=SCHEDULED", "settings/automations"].map((p) => `/admin/${p}`)));
  await page.goto("/admin/operations");
  await audit(page, [(await page.getByRole("table").getByRole("link").first().getAttribute("href"))!]);
});

test("every screen size: student sections and inspections", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/students");
  const student = (await page.getByRole("link", { name: "Sofia Rossi" }).first().getAttribute("href"))!;
  await page.goto("/admin/check-in-out?tab=checkout");
  const checkOut = (await page.getByRole("link", { name: /^Check out/ }).first().getAttribute("href"))!;
  await audit(page, [...["accommodation", "financials", "documents", "cleaning", "maintenance", "communication", "activity", "edit"].map((s) => `${student}/${s}`), checkOut, "/admin/check-in-out?tab=history"]);
});

test("every screen size: manager", async ({ page }) => {
  await signIn(page, "manager@example.com");
  await audit(page, ["dashboard", "students", "rent", "cleaning", "messages"].map((p) => `/manager/${p}`));
});

test("every screen size: manager lists", async ({ page }) => {
  await signIn(page, "manager@example.com");
  await audit(page, ["applications", "check-in-out", "allocations", "properties", "rooms", "landlords", "documents", "maintenance", "reports", "notifications"].map((p) => `/manager/${p}`));
});

test("every screen size: public pages and portals", async ({ page, browser }) => {
  await signIn(page, "admin@example.com");
  // One agreement waiting for each, so the signing forms are covered.
  for (const [type, label, name] of [["OTHER", /^Student/, "Sofia Rossi"], ["LANDLORD_AGREEMENT", /^Landlord/, "Brandt Immobilien GmbH"]] as const) {
    await page.goto("/admin/documents");
    await page.getByLabel(/^Agreement \/ Document Type/).selectOption(type);
    await page.getByLabel(/^Title/).fill(`House rules for ${name}`);
    await page.getByLabel(label).selectOption({ label: name });
    await page.getByRole("button", { name: "Generate Agreement PDF" }).click();
    await page.waitForURL(/\/contracts\/c/);
    await page.getByRole("button", { name: "Send for signature" }).click();
    await toast(page, "Sent for signature.");
  }
  const portals: string[] = [];
  for (const [list, name] of [["students", "Sofia Rossi"], ["landlords", "Helga Brandt"]]) {
    await page.goto(`/admin/${list}`);
    await page.getByRole("link", { name }).first().click();
    await page.getByRole("button", { name: /Generate & email|Resend link by email|Generate link|Regenerate link/ }).first().click();
    portals.push(new URL(await page.getByLabel("Generated secure link").inputValue()).pathname);
  }
  const visitor = await (await browser.newContext({ ...devices["iPhone 13"], reducedMotion: "reduce" })).newPage();
  await audit(visitor, ["/login", "/forgot-password", "/apply", "/student/not-a-real-link", ...portals]);

  // Each portal tab has its own content.
  const findings: string[] = [];
  for (const portal of portals) {
    await visitor.setViewportSize({ width: 360, height: 780 });
    await visitor.goto(portal);
    for (const tab of await visitor.getByRole("tab").all()) {
      await tab.click();
      const label = (await tab.textContent()) ?? "";
      const wide = await overflow(visitor);
      if (wide) findings.push(`${label}: ${wide}`);
      const { violations } = await new AxeBuilder({ page: visitor }).withTags(["wcag2a", "wcag2aa"]).analyze();
      for (const v of violations) findings.push(`${label}: axe ${v.id} ×${v.nodes.length}: ${v.nodes[0].target}`);
      if (SHOTS) await visitor.screenshot({ path: `${SHOTS}/portal_${portal.split("/")[1]}_${label.replace(/\W+/g, "_")}-360.png`, fullPage: true });
    }
  }
  report(findings);
});
