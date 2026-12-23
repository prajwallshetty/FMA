import { expect, test } from "@playwright/test";
import { signIn, trackProblems } from "./helpers";

const ROLES = [
  {
    email: "admin@example.com",
    home: "/admin/dashboard",
    heading: "Dashboard",
    role: "Admin",
    sees: ["Applications", "Rooms & Beds", "Check-in / Check-out", "Managers & Permissions", "Settings"],
    hidden: [],
  },
  {
    email: "manager@example.com",
    home: "/manager/dashboard",
    heading: "Dashboard",
    role: "Manager",
    sees: ["Applications", "Students", "Rooms & Beds", "Check-in / Check-out"],
    hidden: ["Managers & Permissions", "Settings"],
  },
];

for (const r of ROLES) {
  test(`${r.role} signs in, gets the right home and navigation, with no CSP or console errors`, async ({ page }) => {
    const problems = trackProblems(page);
    await signIn(page, r.email);
    await expect(page).toHaveURL(new RegExp(`${r.home}$`));
    await expect(page.getByRole("heading", { level: 1, name: r.heading })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const label of r.sees) await expect(nav.getByRole("link", { name: label })).toBeVisible();
    for (const label of r.hidden) await expect(nav.getByRole("link", { name: label, exact: true })).toHaveCount(0);
    expect(problems).toEqual([]);
  });
}

const PAGES: Record<string, string[]> = {
  "admin@example.com": [
    "students",
    "students/new",
    "applications",
    "properties",
    "properties/new",
    "rooms",
    "landlords",
    "landlords/new",
    "allocations",
    "allocations/new",
    "contracts",
    "rent",
    "payments",
    "cleaning",
    "cleaning/new",
    "maintenance",
    "maintenance/new",
    "documents",
    "check-in-out",
    "operations",
    "inspections",
    "inspections/new",
    "settings/automations",
    "settings/automations/new",
    "settings/automations/history",
    "reports",
    "notifications",
    "managers",
    "settings",
    "settings/users",
    "settings/invitations",
    "settings/roles",
    "settings/integrations",
    "settings/audit",
    "search?q=Berlin",
  ].map((p) => `/admin/${p}`),
  "manager@example.com": [
    "dashboard",
    "students",
    "applications",
    "properties",
    "rooms",
    "landlords",
    "allocations",
    "rent",
    "cleaning",
    "maintenance",
    "documents",
    "check-in-out",
    "operations",
    "inspections",
    "inspections/new",
    "reports",
    "notifications",
  ].map((p) => `/manager/${p}`),
};

for (const [email, paths] of Object.entries(PAGES)) {
  test(`every back-office page loads cleanly for ${email}`, async ({ page }) => {
    const problems = trackProblems(page);
    await signIn(page, email);
    for (const path of paths) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
      await expect(page.getByText("Something went wrong"), path).toHaveCount(0);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("public /apply form loads cleanly without authentication", async ({ page }) => {
  const problems = trackProblems(page);
  const res = await page.goto("/apply");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: /Apply for Student Accommodation/i })).toBeVisible();
  expect(problems).toEqual([]);
});

test("managers see only assigned properties under their area URLs", async ({ page }) => {
  await signIn(page, "manager@example.com");
  await page.goto("/manager/properties");
  await page.getByRole("link", { name: "Spree Campus House" }).click();
  await expect(page).toHaveURL(/\/manager\/properties\/.+/);
  await expect(page.getByRole("heading", { name: "Rooms and beds" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Isar Residence" })).toHaveCount(0);
});

test("the header menus navigate", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.getByRole("button", { name: "New" }).click();
  await page.getByRole("menuitem", { name: "Add property" }).click();
  await expect(page).toHaveURL(/\/admin\/properties\/new$/);
  await page.getByRole("button", { name: /Admin$/ }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
});

test("the mobile menu opens and navigates without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, "admin@example.com");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "Students" }).click();
  await expect(page).toHaveURL(/\/admin\/students/);
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // The open tab is scrolled into view, also when it is the last one.
  await page.goto("/admin/settings/audit");
  await expect(page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Audit log" })).toBeInViewport({ ratio: 1 });
});

test("the dashboard marks arrivals and departures that are late", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.waitForURL("**/admin/dashboard");
  // Demo residents whose stay began months ago and who were never checked in.
  const arrival = page.getByRole("listitem").filter({ hasText: "Omar Haddad" }).filter({ hasText: "1 Jun" });
  await expect(page.getByText("Check-ins due")).toBeVisible();
  await expect(arrival.getByText("Late", { exact: true })).toBeVisible();
});
