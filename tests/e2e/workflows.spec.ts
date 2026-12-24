import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_DATABASE } from "./constants";
import { lastOtpCode, lastToken, PASSWORD, PNG, signIn, signOut, toast, trackProblems } from "./helpers";

const iso = (months: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};

test("public /apply -> manager approve & allocate -> internal OTP e-sign -> manual payment, check-in & check-out", async ({ page }) => {
  const problems = trackProblems(page);
  const studentEmail = `journey-${Date.now()}@example.com`;
  const studentName = `E2E Journey ${Date.now()}`;
  let portalPath = "";
  let contractUrl = "";

  await test.step("student submits public application without account creation", async () => {
    await page.goto("/apply");
    await page.getByLabel("Full name").fill(studentName);
    await page.getByLabel("Email").fill(studentEmail);
    await page.getByLabel("Phone number").fill("+49 151 9998877");
    await page.getByLabel("Date of birth").fill("2002-04-15");
    await page.getByLabel("Nationality").fill("German");
    await page.getByLabel("University / college").fill("TU Berlin");
    await page.getByLabel("Course").fill("Computer Science");
    await page.getByLabel("Current address").fill("Musterstrasse 10, Berlin");
    await page.getByLabel("Emergency contact name").fill("Parent Contact");
    await page.getByLabel("Emergency contact phone").fill("+49 151 1112233");
    await page.getByLabel("Preferred accommodation").selectOption({ label: "Spree Campus House (Berlin)" });
    await page.getByLabel("Preferred location").fill("Berlin");
    await page.getByLabel("Move-in date").fill(iso(0));
    await page.getByLabel("Expected duration").fill("12 months");
    await page.getByRole("button", { name: "Send application" }).click();
    await expect(page.getByRole("heading", { name: "Application received" })).toBeVisible();
  });

  await test.step("manager approves, allocates bed, sends agreement, and issues student portal link", async () => {
    await signIn(page, "manager@example.com", PASSWORD);
    await page.goto("/manager/applications");
    await page.getByRole("link", { name: studentName }).click();
    await page.waitForURL(/\/manager\/applications\/.+/);
    await page.getByRole("button", { name: "Start review" }).click();
    await toast(page, "Application updated.");
    await page.getByRole("button", { name: "Approve" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();

    await page.getByRole("link", { name: "Allocate room" }).last().click();
    await page.getByLabel("End date").fill(iso(6));
    await page.getByRole("button", { name: "Find available beds" }).click();
    await page.getByLabel(/^Bed/).selectOption({ index: 1 });
    await page.getByLabel("Security Deposit").fill("500.00");
    await page.getByRole("button", { name: "Allocate and create agreement" }).click();
    await expect(page).toHaveURL(/\/manager\/allocations\/.+/);

    await page.getByRole("link", { name: "Open contract & e-sign" }).click();
    await page.getByRole("button", { name: "Send for signature" }).click();
    await toast(page, "Sent for signature.");
    contractUrl = new URL(page.url()).pathname.replace("/manager/", "/admin/");

    await page.goto("/manager/students");
    await page.getByRole("link", { name: studentName }).click();
    await page.getByRole("button", { name: /Generate & email|Resend link by email/ }).click();
    await toast(page, "Secure link generated and sent.");
    const linkValue = await page.getByLabel("Generated secure link").inputValue();
    portalPath = new URL(linkValue).pathname;
    expect(portalPath).toMatch(/^\/student\/[\w-]+$/);
    await signOut(page);
  });

  await test.step("student opens unique portal, verifies via 6-digit OTP, signs agreement & downloads certified PDF", async () => {
    await page.goto(portalPath);
    await expect(page.getByRole("heading", { name: `Hello, ${studentName.split(" ")[0]}` })).toBeVisible();
    await page.getByRole("link", { name: /needs your signature/ }).click();
    const [pdf] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("link", { name: "Open the agreement PDF" }).click()]);
    await pdf.close();
    await page.getByRole("button", { name: "Email me a code" }).click();
    await toast(page, "Code sent to your email.");
    // Sign by hand on the pad as well as by name.
    const pad = (await page.locator("canvas").boundingBox())!;
    await page.mouse.move(pad.x + 30, pad.y + 80);
    await page.mouse.down();
    await page.mouse.move(pad.x + 120, pad.y + 30, { steps: 5 });
    await page.mouse.move(pad.x + 200, pad.y + 90, { steps: 5 });
    await page.mouse.up();
    await page.getByLabel("6-digit code").fill(lastOtpCode(studentEmail));
    await page.getByLabel("I have read this agreement and I agree to its terms.").check();
    await page.getByRole("button", { name: "Sign agreement" }).click();
    await toast(page, "Your signature is recorded. We will tell you when everyone has signed.");
    await expect(page.getByRole("button", { name: "Sign agreement" })).toHaveCount(0);
    await expect(page.getByText("Partly signed").first()).toBeVisible();
  });

  await test.step("the property's landlord countersigns from their own link, which completes the agreement", async () => {
    await signIn(page, "admin@example.com", PASSWORD);
    await page.goto(contractUrl);
    await expect(page.getByText("Opened by a signer")).toBeVisible();
    await page.getByText("Send a new signing link").click();
    await page.getByRole("button", { name: "Generate link", exact: true }).click();
    const landlordPath = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
    expect(landlordPath).toMatch(/^\/landlord\//);
    await signOut(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${landlordPath}?tab=agreements`);
    const card = page.locator("section").filter({ has: page.getByRole("button", { name: "Sign agreement" }) }).filter({ hasText: studentName }).first();
    await card.getByRole("button", { name: "Email me a code" }).click();
    await toast(page, "Code sent to your email.");
    await card.getByLabel("6-digit code").fill(lastOtpCode("landlord@example.com"));
    await card.getByLabel("I have read this agreement and I agree to its terms.").check();
    await card.getByRole("button", { name: "Sign agreement" }).click();
    await toast(page, "Agreement signed by everyone. The final PDF is ready to download.");
    await page.setViewportSize({ width: 1280, height: 800 });

    await signIn(page, "admin@example.com", PASSWORD);
    await page.goto(contractUrl);
    await expect(page.getByText("Unchanged since signing")).toBeVisible();
    await expect(page.getByText("Signed by everyone")).toBeVisible();
    await signOut(page);

    await page.goto(`${portalPath}?tab=agreements`);
    const pdfHref = await page.getByRole("link", { name: "Download signed PDF" }).getAttribute("href");
    const response = await page.request.get(pdfHref!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  await test.step("manager records manual payment, performs check-in -> student acknowledges -> check-out settles deposit", async () => {
    await signIn(page, "manager@example.com", PASSWORD);
    await page.goto(`/manager/rent?q=${encodeURIComponent(studentName)}`);
    await page.getByText("Record payment").filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await toast(page, "Payment recorded.");

    await page.goto("/manager/check-in-out");
    await page.getByRole("link", { name: `Check in ${studentName}` }).click();
    await page.getByLabel("Room condition").fill("Spotless room ready for move-in.");
    await page.getByLabel("Room photos").setInputFiles([1, 2].map((n) => ({ name: `room-${n}.png`, mimeType: "image/png", buffer: PNG })));
    await page.getByRole("button", { name: "Add item" }).click();
    await page.getByLabel("Item 5", { exact: true }).fill("Kettle");
    await page.getByRole("switch", { name: "I have checked the signed agreement" }).click();
    await page.getByRole("switch", { name: /Deposit of .* received/ }).click();
    await page.getByRole("button", { name: "Complete check-in" }).click();
    await toast(page, "Check-in completed.");
    await signOut(page);

    await page.goto(portalPath);
    const receiptTab = page.getByRole("tab", { name: "Rent" });
    await receiptTab.click();
    const receiptHref = await page.getByRole("link", { name: /PDF/ }).first().getAttribute("href");
    const res = await page.request.get(receiptHref!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");

    await page.getByRole("tab", { name: "Home" }).click();
    await page.getByLabel("Optional note").fill("All inventory received.");
    await page.getByRole("button", { name: "Confirm room and inventory" }).click();
    await toast(page, "Check-in inventory acknowledged.");

    await signIn(page, "manager@example.com", PASSWORD);
    await page.goto("/manager/check-in-out");
    await page.getByRole("tab", { name: /Check-out/ }).click();
    await page.getByRole("link", { name: `Check out ${studentName}` }).click();
    await expect(page.getByLabel("Item 5", { exact: true })).toHaveValue("Kettle");
    await page.getByLabel("Condition of item 5").selectOption("Damaged");
    await page.getByLabel("Room inspection").fill("Clean inspection on checkout.");
    await page.getByRole("switch", { name: "The room was left clean" }).click();
    await page.getByLabel("Damage found").fill("Kettle broken");
    await page.getByLabel(/^Cost of the damage/).fill("25.00");
    await page.getByLabel(/^Keep from the deposit/).fill("25.00");
    await page.getByRole("button", { name: "Complete check-out" }).click();
    await toast(page, "Check-out completed. The deposit is settled and the room is updated.");
    await page.getByRole("tab", { name: "History" }).click();
    const settled = page.getByRole("listitem").filter({ hasText: studentName }).filter({ hasText: "Kettle broken" });
    await expect(settled).toContainText("Kept €25.00");
  });

  expect(problems).toEqual([]);
});

test("cleaning: manager assigns to student, student completes with photo on mobile, manager verifies", async ({ page }) => {
  const title = `E2E clean ${Date.now()}`;
  await signIn(page, "manager@example.com");
  await page.goto("/manager/cleaning/new");
  const singlePanel = page.locator("section").filter({ hasText: "Single Cleaning Task" });
  await singlePanel.getByLabel("Title").fill(title);
  await singlePanel.getByLabel("Property").selectOption({ label: "Spree Campus House" });
  await singlePanel.getByLabel("Assign to Student").selectOption({ label: "Sofia Rossi (student@example.com)" });
  await singlePanel.getByLabel("Scheduled for").fill("2030-01-15T09:00");
  await singlePanel.getByLabel("Checklist").fill("Floor cleaned\nBins emptied");
  await singlePanel.getByRole("button", { name: "Create cleaning task" }).click();
  await expect(page).toHaveURL(/\/manager\/cleaning\/(?!new)[^/]+$/);
  const taskUrl = page.url();

  await page.goto("/manager/students");
  await page.getByRole("link", { name: "Sofia Rossi" }).click();
  await page.getByRole("button", { name: /Generate & email|Resend link by email/ }).click();
  const portalUrl = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  await signOut(page);

  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(portalUrl);
  await page.getByRole("tab", { name: /Cleaning/ }).click();
  const card = page.locator("section").filter({ hasText: title }).first();
  await card.getByRole("button", { name: "Mark done" }).first().click();
  await expect(card.getByRole("button", { name: "Done ✓" }).first()).toBeVisible();
  await card.getByRole("button", { name: "Mark done" }).first().click();
  await card.getByLabel("Photo").setInputFiles({ name: "after.png", mimeType: "image/png", buffer: PNG });
  await card.getByRole("button", { name: "Add photo" }).click();
  await toast(page, "Cleaning photo added.");
  await card.getByRole("button", { name: "Mark as done" }).click();
  await toast(page, "Cleaning marked as completed. Waiting for manager verification.");

  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "manager@example.com");
  await page.goto(taskUrl);
  await page.getByLabel("Verification / issue notes").fill("Spotless inspection!");
  await page.getByRole("button", { name: "Save verification" }).click();
  await toast(page, "Cleaning verified.");
  await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();
});

test("maintenance: student reports on portal, staff assigns & resolves, internal note stays hidden", async ({ page }) => {
  const title = `E2E leak ${Date.now()}`;
  await signIn(page, "admin@example.com");
  await page.goto("/admin/students");
  await page.getByRole("link", { name: "Sofia Rossi" }).click();
  await page.getByRole("button", { name: /Generate & email|Resend link by email/ }).click();
  const portalUrl = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  await signOut(page);

  await page.goto(portalUrl);
  await page.getByRole("tab", { name: /Maintenance/ }).click();
  await page.getByLabel("Issue category").selectOption("PLUMBING");
  await page.getByLabel("Summary").fill(title);
  await page.getByLabel("Description").fill("Water under the sink");
  await page.getByLabel("Photo (optional)").setInputFiles({ name: "leak.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Send request" }).click();
  await toast(page, "Maintenance request submitted.");

  await signIn(page, "manager@example.com");
  await page.goto("/manager/maintenance");
  await page.getByRole("link", { name: title }).click();
  await page.getByLabel(/^Name/).fill("Karl Bauer");
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await toast(page, "Responsibility assigned.");
  await page.getByRole("button", { name: "In Progress" }).click();
  await toast(page, "Status updated.");
  await page.getByLabel("Note").fill("Internal: tenant away Friday");
  await page.getByRole("button", { name: "Add note" }).click();
  await toast(page, "Note added.");
  await page.getByLabel("Image").setInputFiles({ name: "fixed.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Upload resolution photo" }).click();
  await toast(page, "Photo added.");
  await page.getByRole("button", { name: "Resolved" }).click();
  await expect(page.getByText("Status changed to Resolved")).toBeVisible();
  await signOut(page);

  await page.goto(portalUrl);
  await page.getByRole("tab", { name: /Maintenance/ }).click();
  await expect(page.getByText("Status changed to Resolved").first()).toBeVisible();
  await expect(page.getByText("tenant away Friday")).toHaveCount(0);
});

test("landlord portal link isolates properties and admin manages managers/settings/reports", async ({ page }) => {
  await signIn(page, "admin@example.com");

  await page.goto("/admin/landlords");
  await page.getByRole("link", { name: "Helga Brandt" }).click();
  await page.getByRole("button", { name: /Generate & email|Resend link by email|Generate link|Regenerate link/ }).first().click();
  const landlordUrl = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;

  await page.goto("/admin/managers");
  await expect(page.getByRole("row", { name: /Jonas Weber/ })).toBeVisible();

  await page.goto("/admin/settings/users");
  const email = `mgr-${Date.now()}@example.com`;
  await page.getByLabel(/^Name/).fill("New Manager");
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Role/).first().selectOption("MANAGER");
  await page.getByRole("button", { name: "Create and invite" }).click();
  await toast(page, "Invitation sent.");
  const firstLink = lastToken(email);
  expect(firstLink).toMatch(/^\/invite\?token=/);

  await page.goto("/admin/settings/invitations");
  const row = page.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: "Resend" }).click();
  await toast(page, "Invitation resent.");
  await row.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(row.getByText("Revoked")).toBeVisible();

  await page.goto("/admin/settings");
  await page.getByLabel("Organization name").fill("Find Me Accommodation");
  await page.getByRole("button", { name: "Save settings" }).click();
  await toast(page, "Settings saved.");

  await page.goto("/admin/reports?report=revenue");
  const csv = await page.request.get("/api/reports/revenue?format=csv");
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const pdf = await page.request.get("/api/reports/occupancy?format=pdf");
  expect(pdf.headers()["content-type"]).toContain("application/pdf");

  await page.goto("/admin/settings/audit");
  await expect(page.getByText("settings.updated").filter({ visible: true }).first()).toBeVisible();
  await signOut(page);

  await page.goto(landlordUrl);
  await expect(page.getByRole("heading", { name: "Brandt Immobilien GmbH" })).toBeVisible();
  await expect(page.getByText("Spree Campus House").first()).toBeVisible();
  await expect(page.getByText("Isar Residence")).toHaveCount(0);
});

test("inspection: manager plans it, the student sees it, a problem becomes a repair and shows in the operations centre", async ({ page, browser }) => {
  const problems = trackProblems(page);
  await signIn(page, "manager@example.com");
  await page.goto("/manager/operations");
  await page.getByRole("table").getByRole("link", { name: /Spree Campus House/ }).click();
  await page.getByRole("link", { name: "Plan an inspection" }).click();
  await expect(page.getByLabel(/^Property/)).toHaveValue(/^c/);
  // The checklist follows the kind of inspection.
  await page.getByLabel(/^Kind of inspection/).selectOption({ label: "Safety" });
  await expect(page.getByLabel("Checklist")).toHaveValue(/Smoke detector/);
  await page.getByLabel("Checklist").fill("Smoke detector\nEscape route");
  const at = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel(/^Date and time/).fill(`${at}T10:15`);
  await page.getByLabel("Message to the residents").fill("Please clear the hallway.");
  await page.getByRole("button", { name: "Plan inspection" }).click();
  await page.waitForURL(/\/inspections\/c/);
  const inspection = page.url();

  // A resident finds it in their list and in their calendar.
  const resident = page.getByRole("link", { name: "Sofia Rossi" });
  await resident.click();
  await page.getByRole("button", { name: /Generate & email|Resend link by email|Generate link|Regenerate link/ }).first().click();
  const portal = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await phone.goto(portal);
  await phone.getByRole("tab", { name: /To do/ }).click();
  await expect(phone.getByText("Inspection of the building").filter({ visible: true }).first()).toBeVisible();
  // The to-do entry itself: the same message is also in the news on the tab being left.
  await expect(phone.getByText("Safety. Please clear the hallway.")).toBeVisible();
  await phone.getByRole("link", { name: "Next month" }).click();
  await expect(phone).toHaveURL(/month=\d{4}-\d{2}/);
  await expect(phone.getByRole("tab", { name: /To do/ })).toHaveAttribute("aria-selected", "true");
  // Tabs keep working after switching by hand and by link.
  await phone.getByRole("tab", { name: "Home" }).click();
  await phone.getByRole("link", { name: "Everything and calendar" }).click();
  await expect(phone.getByRole("tab", { name: /To do/ })).toHaveAttribute("aria-selected", "true");

  await page.goto(inspection);
  await page.getByRole("group", { name: "Smoke detector" }).getByLabel("In order").check();
  await page.getByRole("group", { name: "Escape route" }).getByLabel("Problem").check();
  await page.getByLabel("What is wrong?").filter({ visible: true }).fill("Blocked by a shelf");
  await page.getByLabel("Photos").setInputFiles({ name: "hall.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Save inspection" }).click();
  await expect(page.getByText("Escape route: Blocked by a shelf")).toBeVisible();
  await expect(page.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await page.getByLabel(/^Title/).fill("Clear the escape route");
  await page.getByLabel(/^Category/).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Start repair" }).click();
  await page.waitForURL(/\/maintenance\/c/);
  await page.goto("/manager/operations");
  await page.getByRole("table").getByRole("link", { name: /Spree Campus House/ }).click();
  await expect(page.getByRole("link", { name: /Clear the escape route/ })).toBeVisible();
  expect(problems, problems.join("\n")).toEqual([]);
});

test("automation: admin builds a rule, previews it, switches it on and sees the result in the history", async ({ page }) => {
  const problems = trackProblems(page);
  await signIn(page, "admin@example.com");
  await page.goto("/admin/settings/automations/new");
  await page.getByRole("link", { name: /^Problem reported/ }).click();
  const name = `Heating first ${Date.now()}`;
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole("button", { name: "Add condition" }).click();
  await page.getByLabel(/^Only if/).selectOption({ label: "Category" });
  await page.getByLabel(/^Value/).selectOption({ label: "Heating" });
  await page.getByLabel(/^Tell/).selectOption({ label: "The property's managers" });
  await page.getByLabel(/^Subject/).fill("Heating problem at {property}");
  await page.getByLabel(/^Message/).fill("{nonsense}");
  await page.getByRole("button", { name: "Save automation" }).click();
  await expect(page.getByText(/Unknown placeholder/)).toBeVisible();
  await page.getByLabel(/^Message/).fill("{problem} needs a look.");
  await page.getByRole("button", { name: "Save automation" }).click();
  await page.waitForURL(/automations\/c/);
  await expect(page.getByText(/It would send/)).toBeVisible();
  await page.getByRole("switch").first().click();
  await toast(page, "Automation switched on.");

  await page.goto("/admin/maintenance/new");
  await page.getByLabel(/^Property/).selectOption({ label: "Spree Campus House" });
  await page.getByLabel(/^Category/).selectOption({ label: "Heating" });
  await page.getByLabel(/^(Title|Summary)/).fill("Radiator is cold");
  await page.getByLabel(/^Description/).fill("Since this morning");
  await page.locator("main form button[type=submit]").first().click();
  await page.waitForURL(/\/maintenance\/c/);
  await page.goto("/admin/settings/automations/history");
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("Radiator is cold");
  await expect(row).toContainText("Done");
  await expect(row).toContainText(/Email: (\d+ )?Sent/);
  await page.goto("/admin/notifications");
  await expect(page.getByText("Heating problem at Spree Campus House").first()).toBeVisible();
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a photo straight from a phone is made smaller before it is sent", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/maintenance/new");
  // Noise does not compress, so this is as heavy as a real photo: far above the 4 MB limit.
  const heavy = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000;
    canvas.height = 3000;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(4000, 3000);
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.random() * 60 + ((i / 16000) % 190);
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95));
    const reader = new FileReader();
    return new Promise<string>((resolve) => { reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.readAsDataURL(blob); });
  });
  const buffer = Buffer.from(heavy, "base64");
  expect(buffer.length).toBeGreaterThan(5 * 1024 * 1024);
  const input = page.getByLabel("Photograph");
  await input.setInputFiles({ name: "IMG_0001.jpeg", mimeType: "image/jpeg", buffer });
  await expect.poll(() => input.evaluate((el: HTMLInputElement) => el.files![0].size)).toBeLessThan(4 * 1024 * 1024);
  expect(await input.evaluate((el: HTMLInputElement) => el.files![0].name)).toBe("IMG_0001.jpg");
  await expect.poll(() => input.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(true);
});

test("legal texts appear for the public once an admin has filled them in", async ({ page, browser, baseURL }) => {
  const visitor = await (await browser.newContext({ baseURL })).newPage();
  expect((await visitor.goto("/privacy"))!.status()).toBe(404);
  await visitor.goto("/apply");
  await expect(visitor.getByRole("link", { name: /privacy notice/i })).toHaveCount(0);

  await signIn(page, "admin@example.com");
  await page.goto("/admin/settings");
  await page.getByLabel("Privacy notice").fill("We keep your application for six months.\n<script>alert(1)</script>");
  await page.getByLabel("Imprint").fill("Example GmbH, Berlin");
  await page.getByRole("button", { name: "Save texts" }).click();
  await toast(page, "Legal texts saved.");

  await visitor.goto("/apply");
  await expect(visitor.getByRole("link", { name: /privacy notice/i }).first()).toBeVisible();
  expect((await visitor.goto("/privacy"))!.status()).toBe(200);
  await expect(visitor.getByText("<script>alert(1)</script>")).toBeVisible(); // shown as text, never run
  await visitor.goto("/imprint");
  await expect(visitor.getByText("Example GmbH, Berlin")).toBeVisible();
  await visitor.context().close();

  await page.getByLabel("Privacy notice").fill("");
  await page.getByLabel("Imprint").fill("");
  await page.getByRole("button", { name: "Save texts" }).click();
  await expect.poll(async () => (await page.request.get("/privacy")).status()).toBe(404);
});

test("a page that fails says so, and Try again recovers once the problem is gone", async ({ page, browser, baseURL }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/students");
  await page.getByRole("link", { name: "Sofia Rossi" }).first().click();
  await page.waitForURL(/\/students\/c/);
  await page.getByRole("button", { name: /enerate link/ }).first().click();
  const link = new URL(await page.getByLabel("Generated secure link").inputValue()).pathname;
  const portal = await (await browser.newContext({ baseURL })).newPage();

  const database = new Client({ connectionString: E2E_DATABASE });
  await database.connect();
  await database.query('alter table "Invoice" rename to "InvoiceBroken"');
  try {
    for (const [who, path] of [[page, "/admin/rent"], [portal, link]] as const) {
      await who.goto(path);
      await expect(who.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
      // Nothing about the database reaches the visitor.
      await expect(who.locator("body")).not.toContainText(/Invoice|prisma|relation/i);
    }
  } finally {
    await database.query('alter table "InvoiceBroken" rename to "Invoice"');
    await database.end();
  }
  for (const [who, heading] of [[page, "Rent"], [portal, "Sofia Rossi"]] as const) {
    await who.getByRole("button", { name: "Try again" }).click();
    await expect(who.getByRole("heading", { name: "Something went wrong" })).toHaveCount(0);
    await expect(who.getByRole("heading", { level: 1 })).toContainText(new RegExp(heading.split(" ")[0]));
  }
  await portal.context().close();
});
