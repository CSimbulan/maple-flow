import { expect, test } from "@playwright/test";

// Send Feedback from the account menu: the form notes the page it was opened from (and starts
// its Area there), sends the report, and Go Back returns to that page. What the email says is
// covered in test/feedback.test.ts.

test("send feedback from the account menu", async ({ page }) => {
  await page.goto("/signin");
  await page.getByLabel("Dev Email").fill(`feedback-${Date.now()}@example.test`);
  await page.getByRole("button", { name: "Sign In (Dev)" }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Send Feedback" }).click();
  await expect(page).toHaveURL(/\/feedback\?from=%2Fhome$/);
  await expect(page.getByRole("heading", { name: "Send Feedback" })).toBeVisible();
  await expect(page.getByText("the page you came from (/home)")).toBeVisible();
  // The Area starts on the page they came from.
  await expect(page.getByRole("combobox", { name: "Area" })).toHaveText("Home");

  // Steps to Reproduce is only for bug reports.
  const steps = page.getByRole("textbox", { name: "Steps to Reproduce" });
  await expect(steps).toBeVisible();
  await page.getByRole("radio", { name: "Idea" }).check();
  await expect(steps).toBeHidden();
  await page.getByRole("radio", { name: "Bug Report" }).check();

  await page.getByRole("textbox", { name: "Subject" }).fill("Cards jump back");
  await page.getByRole("textbox", { name: "Message" }).fill("After a drag, a card jumps back.");
  await steps.fill("1. Drag a card\n2. Drop it");
  await expect(page.getByRole("checkbox", { name: /You can reply to me at/ })).toBeChecked();
  // Device details are on by default and can be left out.
  const device = page.getByRole("checkbox", { name: "Include my browser, device and window size" });
  await expect(device).toBeChecked();
  await device.uncheck();
  await page.getByRole("button", { name: "Send Feedback" }).click();
  await expect(page.getByText("Thanks! Your feedback was sent.")).toBeVisible();

  await page.getByRole("link", { name: "Go Back" }).click();
  await expect(page).toHaveURL(/\/home$/);
});
