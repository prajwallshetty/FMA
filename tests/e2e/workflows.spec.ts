import { expect, test } from "@playwright/test";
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
    await page.getByRole("button", { name: "Submit Application" }).click();
    await expect(page.getByRole("heading", { name: "Application Submitted" })).toBeVisible();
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
    await page.getByRole("button", { name: "Allocate and create agreement" }).click();
    await expect(page).toHaveURL(/\/manager\/allocations\/.+/);

    await page.getByRole("link", { name: "Open contract & e-sign" }).click();
    await page.getByRole("button", { name: "Send for signature" }).click();
    await toast(page, "Sent for signature.");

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
    await expect(page.getByText(`Personal Student Portal · ${studentName}`)).toBeVisible();
    await page.getByRole("tab", { name: /Agreements & Sign/ }).click();
    await page.getByRole("button", { name: "Send 6-digit verification code" }).click();
    await toast(page, "Verification code sent to your email.");
    const code = lastOtpCode(studentEmail);
    await page.getByLabel("6-digit verification code").fill(code);
    await page.getByLabel("I have read and agree to the terms of this agreement.").check();
    await page.getByRole("button", { name: "Verify & Sign Agreement" }).click();
    await toast(page, "Agreement signed and cryptographically recorded.");
    await expect(page.getByText("Signed", { exact: true }).first()).toBeVisible();

    const pdfHref = await page.getByRole("link", { name: /Download PDF/ }).getAttribute("href");
    const response = await page.request.get(pdfHref!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
  });

  await test.step("manager records manual payment, performs check-in -> student acknowledges -> check-out settles deposit", async () => {
    await signIn(page, "manager@example.com", PASSWORD);
    await page.goto(`/manager/rent?q=${encodeURIComponent(studentName)}`);
    await page.getByText("Record payment").filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await toast(page, "Payment recorded.");

    await page.goto("/manager/check-in-out");
    const checkInSelect = page.getByLabel("Student & Room Allocation");
    const checkInValue = await checkInSelect.locator("option", { hasText: studentName }).first().getAttribute("value");
    await checkInSelect.selectOption(checkInValue!);
    await page.getByRole("textbox", { name: /Room Condition/i }).fill("Spotless room ready for move-in.");
    await page.getByRole("button", { name: "Complete Check-in" }).click();
    await toast(page, "Check-in completed.");
    await signOut(page);

    await page.goto(portalPath);
    const receiptTab = page.getByRole("tab", { name: "Rent & Payments" });
    await receiptTab.click();
    const receiptHref = await page.getByRole("link", { name: /PDF/ }).first().getAttribute("href");
    const res = await page.request.get(receiptHref!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");

    await page.getByRole("tab", { name: "Accommodation & Check-in" }).click();
    await page.getByLabel("Optional note").fill("All inventory received.");
    await page.getByRole("button", { name: "Acknowledge Check-in & Inventory" }).click();
    await toast(page, "Check-in inventory acknowledged.");

    await signIn(page, "manager@example.com", PASSWORD);
    await page.goto("/manager/check-in-out");
    await page.getByRole("tab", { name: /Check-out/ }).click();
    const checkOutSelect = page.getByLabel("Active Stay");
    const checkOutValue = await checkOutSelect.locator("option", { hasText: studentName }).first().getAttribute("value");
    await checkOutSelect.selectOption(checkOutValue!);
    await page.getByLabel("Room Inspection Summary").fill("Clean inspection on checkout.");
    await page.getByRole("button", { name: "Complete Check-out & Settle Deposit" }).click();
    await toast(page, "Check-out & deposit settlement completed. Room availability updated.");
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
  await card.getByRole("button", { name: "Upload Photo" }).click();
  await toast(page, "Cleaning photo added.");
  await card.getByRole("button", { name: "Mark Cleaning Completed" }).click();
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
  await page.getByRole("button", { name: "Submit Request" }).click();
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
  await expect(page.getByText("Landlord Portal · Brandt Immobilien GmbH")).toBeVisible();
  await expect(page.getByText("Spree Campus House").first()).toBeVisible();
  await expect(page.getByText("Isar Residence")).toHaveCount(0);
});
