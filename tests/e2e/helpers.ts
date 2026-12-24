import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { E2E_BROWSER, E2E_SANDBOX } from "./constants";

export const PASSWORD = "DemoPassword123!";

let client = 0;

export async function signIn(page: Page, email: string, password = PASSWORD) {
  // The suite signs in more often than the per-IP limit allows one real client.
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.0.${Math.floor(++client / 250)}.${client % 250}` });
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

export async function signOut(page: Page) {
  await page.context().clearCookies();
}

// Next loads the pages behind visible links in advance. When a test moves on, those
// loads are cancelled. Chromium says nothing, but Safari's and Firefox's engines report
// it, in these words. A page that really fails is caught by what the tests look for.
const CANCELLED = /_rsc=\S+ due to access control checks|TypeError: Load failed|NetworkError when attempting to fetch resource|TypeError: Error in input stream/;
const wasCancelled = (text: string) => E2E_BROWSER !== "chromium" && CANCELLED.test(text);

export function trackProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error" || /favicon|Failed to load resource/.test(m.text()) || wasCancelled(m.text())) return;
    const problem = `${m.text()} (on ${page.url()})`;
    problems.push(problem);
    // Firefox calls every error "JSHandle@object", so ask for its text.
    if (!m.text().includes("JSHandle@")) return;
    void Promise.all(m.args().map((a) => a.evaluate((v) => String(v)))).then((parts) => {
      const text = parts.join(" ");
      problems.splice(problems.indexOf(problem), 1, ...(wasCancelled(text) ? [] : [`${problem} ${text}`]));
    }, () => {});
  });
  page.on("pageerror", (e) => {
    if (!wasCancelled(`${e.name}: ${e.message}`) && !wasCancelled(e.message)) problems.push(e.message);
  });
  return problems;
}

export function lastToken(to: string) {
  const lines = readFileSync(`${E2E_SANDBOX}/sandbox-mail.log`, "utf8").trim().split("\n").reverse();
  for (const line of lines) {
    const entry = JSON.parse(line);
    if (entry.to === to && /(\/invite\?token=|\/student\/|\/landlord\/)/.test(entry.text ?? "")) {
      const match =
        entry.text.match(/\/invite\?token=[\w-]+/) ??
        entry.text.match(/\/student\/[\w-]+/) ??
        entry.text.match(/\/landlord\/[\w-]+/);
      if (match) return match[0] as string;
    }
  }
  throw new Error(`No access/invite token mail for ${to}`);
}

export function lastOtpCode(to: string) {
  const lines = readFileSync(`${E2E_SANDBOX}/sandbox-mail.log`, "utf8").trim().split("\n").reverse();
  for (const line of lines) {
    const entry = JSON.parse(line);
    if (entry.to === to) {
      const match = (entry.text ?? "").match(/\b(\d{6})\b/);
      if (match) return match[1] as string;
    }
  }
  throw new Error(`No OTP mail for ${to}`);
}

export const toast = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

// A 1x1 PNG, for upload fields.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
