import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import { lastOtpCode, PASSWORD, signIn, signOut, toast, trackProblems } from "./helpers";

async function studentLink(page: Page, name: string) {
  await page.goto("/admin/students");
  await page.getByRole("link", { name }).first().click();
  await page.getByRole("button", { name: /Generate & email|Resend link by email|Generate link|Regenerate link/ }).first().click();
  return new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
}

async function cardPayments(page: Page, on: boolean) {
  await page.goto("/admin/settings");
  await page.getByRole("switch", { name: "Students can pay by card" }).setChecked(on);
  await page.getByRole("button", { name: "Save settings" }).click();
  await toast(page, "Settings saved.");
}

test("a student pays part of their rent by card on a phone, in test mode", async ({ page }) => {
  const problems = trackProblems(page);
  await signIn(page, "admin@example.com", PASSWORD);
  await cardPayments(page, true);
  const portal = await studentLink(page, "Sofia Rossi");
  await signOut(page);

  await page.setViewportSize(devices["iPhone 13"].viewport);
  await page.goto(`${portal}?tab=rent`);
  const item = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Pay by card" }) }).first();
  await item.getByLabel(/^Amount/).fill("12.34");
  await item.getByRole("button", { name: "Pay by card" }).click();

  await expect(page.getByText("Test mode. No money moves.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "€12.34" })).toBeVisible();
  await page.getByRole("button", { name: "Pay (test)" }).click();
  // Back on the private page, which the provider was never told.
  await page.waitForURL((url) => url.pathname === portal);
  await expect(page.getByText("€12.34").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  // The address a real provider sends the browser back to.
  await page.goto("/pay/return?checkout=cancelled");
  expect(new URL(page.url()).pathname).toBe(portal);

  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "admin@example.com", PASSWORD);
  await cardPayments(page, false);
  expect(problems).toEqual([]);
});

test("a student declines an agreement and staff see why", async ({ page }) => {
  const problems = trackProblems(page);
  await signIn(page, "admin@example.com", PASSWORD);
  await page.goto("/admin/documents");
  await page.getByLabel(/^Agreement \/ Document Type/).selectOption("OTHER");
  await page.getByLabel(/^Title/).fill("Quiet hours to decline");
  await page.getByLabel(/Student/).first().selectOption({ label: "Sofia Rossi" });
  await page.getByRole("button", { name: "Generate Agreement PDF" }).click();
  await page.waitForURL(/\/contracts\/c/);
  const contract = page.url();
  await page.getByRole("button", { name: "Send for signature" }).click();
  await toast(page, "Sent for signature.");
  const portal = await studentLink(page, "Sofia Rossi");
  await signOut(page);

  await page.goto(`${portal}?tab=agreements`);
  const card = page.locator("section").filter({ hasText: "Quiet hours to decline" }).filter({ has: page.getByRole("button", { name: "Sign agreement" }) });
  await card.getByRole("button", { name: "Email me a code" }).click();
  await toast(page, "Code sent to your email.");
  await card.getByText("I do not want to sign this agreement").click();
  await card.getByLabel("Code to decline").fill(lastOtpCode("student@example.com"));
  await card.getByLabel("Reason (optional)").fill("The hours are wrong.");
  await card.getByLabel("I will not sign this agreement.").check();
  await card.getByRole("button", { name: "Decline agreement" }).click();
  await expect(page.getByText(/^Declined \d/).first()).toBeVisible();

  await signIn(page, "admin@example.com", PASSWORD);
  await page.goto(contract);
  await expect(page.getByText("The hours are wrong.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reissue" })).toBeVisible();
  // The administrator now has something in the notification list, which must be readable by everyone.
  await page.goto("/admin/notifications");
  await expect(page.getByText("Agreement declined").first()).toBeVisible();
  // Buttons fade in once the page can respond to them; measure contrast after that.
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCSS("opacity", "1");
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
  expect(problems).toEqual([]);
});

test("administrators see system health; managers cannot", async ({ page }) => {
  const problems = trackProblems(page);
  await signIn(page, "admin@example.com", PASSWORD);
  await page.goto("/admin/settings/health");
  await expect(page.getByRole("heading", { name: "System health" })).toBeVisible();
  for (const panel of ["Service health", "Backups", "Failed jobs", "Failed webhooks", "Recent server errors", "Configuration"]) {
    await expect(page.getByRole("heading", { name: panel })).toBeVisible();
  }
  await page.setViewportSize(devices["iPhone 13"].viewport);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(problems).toEqual([]);
});

// What matters is that nothing of an admin page reaches a manager, whatever the screen says.
test("no admin settings page sends its data to a manager", async ({ page }) => {
  await signIn(page, "manager@example.com", PASSWORD);
  const secrets: [string, string][] = [
    ["settings", "Company address"],
    ["settings/integrations", "Sandbox adapters simulate the provider"],
    ["settings/health", "Recent server errors"],
    ["settings/users", "Create and invite"],
    ["settings/roles", "Permissions"],
  ];
  for (const [path, mark] of secrets) {
    const response = await page.request.get(`/manager/${path}`);
    expect(await response.text(), path).not.toContain(mark);
  }
});
