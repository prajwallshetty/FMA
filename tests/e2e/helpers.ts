import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { E2E_SANDBOX } from "./constants";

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

export function trackProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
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
