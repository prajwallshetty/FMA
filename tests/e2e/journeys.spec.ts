import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { E2E_HTTPS, E2E_SANDBOX } from "./constants";
import { PNG, signIn, signOut, toast, trackProblems } from "./helpers";

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

test("landlord onboarding: record, property, room, photo, private link, then revoke it", async ({ page }) => {
  const problems = trackProblems(page);
  const id = unique();
  const [landlord, property] = [`Vera Vogt ${id}`, `Lindenhof ${id}`];
  await signIn(page, "admin@example.com");
  await page.goto("/admin/landlords/new");
  await page.getByLabel("Contact name").fill(landlord);
  await page.getByLabel("Email").fill(`landlord-${id}@example.com`);
  await page.getByLabel("IBAN / Account number").fill("DE89370400440532013000");
  await page.getByRole("button", { name: "Create landlord" }).click();
  await page.waitForURL(/\/admin\/landlords\/(?!new)[^/]+$/);
  const landlordUrl = page.url();

  await page.goto("/admin/properties/new");
  await page.getByLabel("Property name").fill(property);
  await page.getByLabel(/^Type/).selectOption({ index: 1 });
  await page.getByLabel(/^Landlord/).selectOption({ label: landlord });
  await page.getByLabel(/^Address\b(?! line)/).fill("Lindenallee 4");
  await page.getByLabel("City").fill("Berlin");
  await page.getByLabel("Postcode").fill("10115");
  await page.getByRole("button", { name: "Create property" }).click();
  await page.waitForURL(/\/admin\/properties\/(?!new)[^/]+$/);

  const addRoom = page.locator("form").filter({ has: page.getByRole("button", { name: "Add room" }) });
  await addRoom.getByLabel("Room number").fill("A1");
  await addRoom.getByLabel(/^Type/).selectOption({ index: 1 });
  await addRoom.getByLabel("Number of beds").fill("2");
  await addRoom.getByLabel("Monthly rent").fill("640.00");
  await addRoom.getByRole("button", { name: "Add room" }).click();
  await toast(page, "Room added.");
  const photo = page.locator("form").filter({ has: page.getByRole("button", { name: "Upload photo" }) });
  await photo.getByLabel("Image").setInputFiles({ name: "front.png", mimeType: "image/png", buffer: PNG });
  await photo.getByRole("button", { name: "Upload photo" }).click();
  await toast(page, "Image added.");

  await page.goto(landlordUrl);
  await page.getByRole("button", { name: /Generate & email|Resend link by email/ }).click();
  const portal = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  await signOut(page);
  await page.goto(portal);
  await expect(page.getByText(property).first()).toBeVisible();
  await expect(page.getByText("Spree Campus House")).toHaveCount(0);

  await signIn(page, "admin@example.com");
  await page.goto(landlordUrl);
  await page.getByRole("button", { name: /^Revoke/ }).first().click();
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: /Revoke/ });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await toast(page, /revoked/i);
  await signOut(page);
  await page.goto(portal);
  await expect(page.getByText(property)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("rent: too much is refused, a part payment leaves the rest, and there is a receipt", async ({ page }) => {
  await signIn(page, "admin@example.com");
  const record = page.locator("form").filter({ has: page.getByRole("button", { name: "Record", exact: true }) }).filter({ visible: true }).first();
  await page.goto("/admin/rent");
  await page.getByText("Record payment").filter({ visible: true }).first().click();
  const invoice = await record.locator("input[name=invoiceId]").inputValue();
  const due = Number((await record.getByLabel("Amount").inputValue()).replace(",", ""));
  expect(due).toBeGreaterThan(100);

  await record.getByLabel("Amount").fill((due + 1).toFixed(2));
  await record.getByRole("button", { name: "Record", exact: true }).click();
  await expect(record.getByText(/more than|exceeds|outstanding/i).first()).toBeVisible();

  await record.getByLabel("Amount").fill("100.00");
  await record.getByLabel("Reference").fill("E2E part one");
  await record.getByRole("button", { name: "Record", exact: true }).click();
  await toast(page, "Payment recorded.");

  await page.goto("/admin/rent");
  const same = page.locator("form").filter({ has: page.locator(`input[name=invoiceId][value="${invoice}"]`) });
  await expect(same.first().getByLabel("Amount")).toHaveValue((due - 100).toFixed(2));
  await page.goto("/admin/payments");
  const receipts = await page.locator('a[href*="/receipt"]').evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute("href")!))]);
  const pdf = await page.request.get(receipts[0]);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
});

test("WhatsApp: a message in test mode is recorded as not sent", async ({ page }) => {
  const body = `Hello {name}, the heating is checked tomorrow. ${unique()}`;
  await signIn(page, "admin@example.com");
  await page.goto("/admin/messages/send");
  await page.getByLabel("Search students").fill("Sofia Rossi");
  await page.getByLabel(/^Sofia Rossi/).check();
  await page.getByLabel(/^Message/).fill(body);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await toast(page, /^Queued for 1 student/);

  await page.goto(`/admin/messages?q=${encodeURIComponent(body.slice(-10))}`);
  await expect(page.getByText("Hello Sofia", { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("WhatsApp is in test mode.")).toBeVisible();
  await expect(page.getByText(/Not sent \(test mode\)|Skipped/).filter({ visible: true }).first()).toBeVisible();
  // "Delivered" is also a filter option, so only look at the message itself.
  const message = page.locator("main li, main tr").filter({ hasText: "Hello Sofia" }).filter({ visible: true });
  await expect(message.first()).toBeVisible();
  await expect(message.getByText("Delivered", { exact: true })).toHaveCount(0);
});

test("check-in search finds a stay and says when there is no match", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/check-in-out?tab=checkout");
  await page.getByLabel("Search stays").fill("Sofia Rossi");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("link", { name: "Check out Sofia Rossi" }).first()).toBeVisible();
  await page.getByLabel("Search stays").fill("nobody by this name");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("No match").first()).toBeVisible();
});

test("system verification: starts untested, takes reports and manual results, and is for admins only", async ({ page, request }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/settings/verification/SIG-01");
  await expect(page.getByText("No result has been recorded for this test.")).toBeVisible();

  const report = { commit: "abcdef1234567", dirty: false, environment: "E2E", startedAt: new Date(), finishedAt: new Date(), buildOk: null, tests: [{ key: "stay.test::made up", status: "passed", ms: 1 }] };
  expect((await request.post("/api/verification", { data: report })).status()).toBe(401);
  expect((await request.post("/api/verification", { data: report, headers: { authorization: "Bearer wrong-token-wrong-token-wrong-token" } })).status()).toBe(401);
  expect((await request.post("/api/verification", { data: { tests: "all passed" }, headers: { authorization: "Bearer e2e-verification-token-e2e-verification" } })).status()).toBe(400);
  expect((await request.post("/api/verification", { data: report, headers: { authorization: "Bearer e2e-verification-token-e2e-verification" } })).status()).toBe(200);
  await page.reload();
  await expect(page.getByText("No result has been recorded for this test.")).toBeVisible();

  await page.goto("/admin/settings/verification/MOB-05");
  await page.getByLabel(/^Status/).selectOption("PASS");
  await page.getByLabel(/^Actual result/).fill("Signed on two phones.");
  await page.getByRole("button", { name: "Save result" }).click();
  await expect(page.getByText(/evidence/i).first()).toBeVisible();
  await page.getByLabel("Evidence file").setInputFiles({ name: "phone.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Save result" }).click();
  await toast(page, "Result saved as manually verified.");
  await expect(page.getByText(/Manually verified/i).first()).toBeVisible();
  const evidence = await page.locator('a[href^="/api/photos/verification/"]').first().getAttribute("href");
  expect((await page.request.get(evidence!)).status()).toBe(200);

  await page.goto("/admin/settings/verification");
  await page.getByRole("button", { name: "Run deployment checks" }).click();
  await expect(page.getByText(/^Blocked$/).first()).toBeVisible();
  await signOut(page);

  await signIn(page, "manager@example.com");
  expect((await page.request.get(evidence!)).status()).not.toBe(200);
  for (const path of ["/manager/settings/verification", "/manager/settings/verification/SIG-01"]) {
    await page.goto(path);
    await expect(page.getByText(/not found|does not exist/i).first()).toBeVisible();
    await expect(page.getByText("Test cases")).toHaveCount(0);
  }
});

test("personal data: an admin downloads it, and a manager cannot", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/students");
  const student = (await page.getByRole("link", { name: "Sofia Rossi" }).first().getAttribute("href"))!.split("/").at(-1);
  await page.goto(`/admin/students/${student}/edit`);
  await expect(page.getByText(/Data cannot be erased yet/)).toBeVisible();
  const file = await page.request.get(`/api/privacy/student/${student}`);
  expect(file.status()).toBe(200);
  expect(JSON.stringify(await file.json())).toContain("student@example.com");
  await signOut(page);
  await signIn(page, "manager@example.com");
  expect([401, 403, 404]).toContain((await page.request.get(`/api/privacy/student/${student}`)).status());
});

test("the deployment check passes against this build", async ({ baseURL }) => {
  expect(execFileSync("npx", ["tsx", "scripts/smoke.ts", baseURL!], { encoding: "utf8", env: { ...process.env, ...(E2E_HTTPS ? { NODE_EXTRA_CA_CERTS: `${E2E_SANDBOX}-cert/cert.pem` } : {}) } })).toContain("All 8 checks passed.");
});
