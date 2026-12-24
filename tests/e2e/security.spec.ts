import { expect, test } from "@playwright/test";
import { PASSWORD, signIn } from "./helpers";

test("anonymous visitors are sent to sign in", async ({ page }) => {
  for (const path of ["/admin/dashboard", "/manager/students", "/account"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("redirects never name the server's internal address", async ({ page, request }) => {
  // The address people use, as a hosting provider's proxy passes it on.
  const outside = { host: "rooms.example.com", "x-forwarded-host": "rooms.example.com" };
  for (const path of ["/admin/dashboard", "/bo/rent"]) {
    const location = (await request.get(path, { maxRedirects: 0, headers: outside })).headers().location;
    expect(location, path).toMatch(/^(\/login$|https?:\/\/rooms\.example\.com\/login$)/);
  }
  await signIn(page, "admin@example.com");
  const list = await (await page.request.get("/admin/payments")).text();
  const receipt = list.match(/\/api\/payments\/\w+\/receipt/)![0];
  for (const path of [receipt, "/bo/rent"]) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(302);
    expect(response.headers().location, path).toMatch(/^\/(api\/files|admin\/rent)/);
  }
});

test("managers cannot reach admin routes or nonexistent staff/cleaner portals", async ({ page }) => {
  await signIn(page, "manager@example.com");
  for (const path of ["/admin/dashboard", "/admin/settings/users", "/admin/managers"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/manager\/dashboard$/);
  }
  await page.goto("/manager/settings");
  await expect(page.getByText("Page not found")).toBeVisible();
});

test("unknown back-office areas and removed legacy portals return 404", async ({ page }) => {
  await signIn(page, "admin@example.com");
  for (const path of ["/nonsense/students", "/staff/dashboard", "/cleaner/tasks", "/register", "/verify-email"]) {
    await page.goto(path);
    await expect(page.getByText("Page not found")).toBeVisible();
  }
});

test("one password sign-in is enough for admins and managers", async ({ page }) => {
  for (const [email, home] of [["admin@example.com", /\/admin\/dashboard$/], ["manager@example.com", /\/manager\/dashboard$/]] as const) {
    await page.context().clearCookies();
    await signIn(page, email);
    await expect(page).toHaveURL(home);
    await expect(page.getByText("Access code")).toHaveCount(0);
    expect((await page.request.get("/api/reports/occupancy")).status()).toBe(200);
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

test("login does not advertise public registration and never puts credentials in the URL", async ({ browser, page, baseURL }) => {
  await page.goto("/login");
  await expect(page.getByRole("link", { name: /create account/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /student application form/i })).toBeVisible();

  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const jsOff = await context.newPage();
  for (const path of ["/login", "/forgot-password"]) {
    await jsOff.goto(path);
    await jsOff.getByLabel(/^Email/).fill("admin@example.com");
    const password = jsOff.getByLabel(/^Password/);
    if (await password.count()) await password.fill(PASSWORD);
    await jsOff.getByLabel(/^Email/).press("Enter");
    await jsOff.waitForLoadState("load");
    expect(new URL(jsOff.url()).search, path).toBe("");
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

test("invalid or forged student and landlord portal tokens refuse access", async ({ page, request }) => {
  for (const path of ["/student/invalid-token-123", "/landlord/invalid-token-123"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Link unavailable" })).toBeVisible();
  }
  expect((await request.get("/api/portal/student/invalid-token-123/documents/anything/download")).status()).toBe(401);
  expect((await request.get("/api/portal/landlord/invalid-token-123/documents/anything/download")).status()).toBe(401);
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
