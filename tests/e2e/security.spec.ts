import { expect, test } from "@playwright/test";
import { PASSWORD, signIn } from "./helpers";

test("anonymous visitors are sent to sign in", async ({ page }) => {
  for (const path of ["/admin/dashboard", "/staff/students", "/landlord/dashboard", "/student/payments", "/cleaner/tasks"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("a role cannot enter another role's area", async ({ page }) => {
  await signIn(page, "student@example.com");
  for (const path of ["/admin/dashboard", "/admin/settings/users", "/staff/students", "/landlord/dashboard", "/cleaner/tasks"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/student\/dashboard$/);
  }
});

test("staff cannot reach admin settings", async ({ page }) => {
  await signIn(page, "staff@example.com");
  await page.goto("/admin/settings/users");
  await expect(page).toHaveURL(/\/staff\/dashboard$/);
  await page.goto("/staff/settings");
  await expect(page.getByText("Page not found")).toBeVisible();
});

test("unknown back-office areas return 404", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/nonsense/students");
  await expect(page.getByText("Page not found")).toBeVisible();
});

test("one password sign-in is enough for admins and managers", async ({ page, request }) => {
  for (const [email, home] of [["admin@example.com", /\/admin\/dashboard$/], ["staff@example.com", /\/staff\/dashboard$/]] as const) {
    await page.context().clearCookies();
    await signIn(page, email);
    await expect(page).toHaveURL(home);
    await expect(page.getByText("Access code")).toHaveCount(0);
    expect((await request.get("/api/reports/occupancy")).status()).toBe(200);
    // A signed-in visitor is not shown the sign-in form again.
    await page.goto("/login");
    await expect(page).toHaveURL(home);
    await page.goto("/");
    await expect(page).toHaveURL(home);
  }
});

test("the retired /admin-access screen no longer exists and sign-out ends the session", async ({ page, request }) => {
  await signIn(page, "admin@example.com");
  const cookie = (await page.context().cookies()).find((c) => c.name === "sams_session")!;
  await page.goto("/admin-access");
  await expect(page.getByText("Page not found")).toBeVisible();
  await page.goto("/admin/dashboard");
  await page.getByRole("button", { name: /Admin$/ }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await page.waitForURL(/\/login$/);
  expect((await request.get("/api/reports/occupancy", { headers: { cookie: `sams_session=${cookie.value}` } })).status()).toBe(401);
});

test("public registration and email verification no longer exist", async ({ page }) => {
  for (const path of ["/register", "/verify-email"]) {
    await page.goto(path);
    await expect(page.getByText("Page not found")).toBeVisible();
  }
  await page.goto("/login");
  await expect(page.getByRole("link", { name: /create account/i })).toHaveCount(0);
});

test("credentials never reach the URL, even before scripts have loaded", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: "http://localhost:3100", javaScriptEnabled: false });
  const page = await context.newPage();
  for (const path of ["/login", "/forgot-password"]) {
    await page.goto(path);
    await page.getByLabel(/^Email/).fill("admin@example.com");
    const password = page.getByLabel(/^Password/);
    if (await password.count()) await password.fill(PASSWORD);
    await page.getByLabel(/^Email/).press("Enter");
    await page.waitForLoadState("load");
    expect(new URL(page.url()).search, path).toBe("");
  }
  await context.close();
});

test("wrong credentials show one generic message", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Incorrect email or password.")).toBeVisible();
});

test("a landlord cannot open another landlord's property", async ({ page }) => {
  await signIn(page, "landlord2@example.com");
  await page.goto("/landlord/properties");
  await page.getByRole("link", { name: "Isar Residence" }).click();
  await page.waitForURL(/\/landlord\/properties\/.+/);
  const own = page.url();
  await page.context().clearCookies();
  await signIn(page, "landlord@example.com");
  await page.goto(own);
  await expect(page.getByText("Page not found")).toBeVisible();
  await expect(page.getByText("Isar Residence")).toHaveCount(0);
  await page.goto("/landlord/properties");
  await expect(page.getByRole("link", { name: "Isar Residence" })).toHaveCount(0);
});

test("signing out from the account menu ends the session on the server", async ({ page, request }) => {
  await signIn(page, "admin@example.com");
  const cookie = (await page.context().cookies()).find((c) => c.name === "sams_session")!;
  await page.getByRole("button", { name: /Admin$/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  const replayed = await request.get("/api/reports/occupancy", { headers: { cookie: `sams_session=${cookie.value}` } });
  expect(replayed.status()).toBe(401);
});

test("security headers are present, cookies are protected", async ({ page }) => {
  const response = await page.goto("/login");
  const h = response!.headers();
  expect(h["content-security-policy"]).toContain("script-src 'self' 'nonce-");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-powered-by"]).toBeUndefined();
  await signIn(page, "admin@example.com");
  const cookie = (await page.context().cookies()).find((c) => c.name === "sams_session")!;
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe("Lax");
  expect(cookie.secure).toBe(true);
});

test("public endpoints reject unauthorized callers", async ({ request }) => {
  expect((await request.get("/api/health")).status()).toBe(200);
  expect((await request.get("/api/cron/daily")).status()).toBe(401);
  expect((await request.get("/api/cron/daily", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  expect((await request.post("/api/webhooks/stripe", { data: { eventId: "x", outcome: "succeeded" } })).status()).toBe(400);
  expect((await request.post("/api/webhooks/docusign", { data: {} })).status()).toBe(400);
  expect((await request.post("/api/webhooks/cleaning", { data: {} })).status()).toBe(400);
  expect((await request.get("/api/documents/anything/download")).status()).toBe(401);
  expect((await request.get("/api/reports/revenue")).status()).toBe(401);
  expect((await request.get("/api/photos/property/x")).status()).toBe(401);
  expect((await request.get("/api/files/local?key=a&exp=9999999999&name=a&type=text/plain&inline=0&sig=00")).status()).toBe(404);
});

test("the cron endpoint runs with the secret and is idempotent", async ({ request }) => {
  const headers = { authorization: "Bearer e2e-cron-secret" };
  const first = await (await request.get("/api/cron/daily", { headers })).json();
  expect(first.results.every((r: { failed?: boolean }) => !r.failed)).toBe(true);
  const second = await (await request.get("/api/cron/daily", { headers })).json();
  expect(second.results.every((r: { skipped?: boolean }) => r.skipped)).toBe(true);
});
