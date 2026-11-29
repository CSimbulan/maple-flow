import { expect, test } from "@playwright/test";

// Email-and-password accounts on dev:memory: emails aren't sent, and the dev-only
// /api/dev/last-email endpoint hands back the last one so the test can follow its link.

test("sign up, confirm the email, sign out and sign in with the password", async ({
  page,
  request,
}) => {
  const email = `e2e-${Date.now()}@example.test`;
  const password = "correct horse battery";

  await page.goto("/signup");
  await page.getByLabel("Name").fill("E2E Person");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create Account" }).click();

  // Signed in straight away, with the banner asking to confirm.
  await expect(page).toHaveURL(/\/(home|w\/)/);
  await expect(page.getByText(`Confirm your email: we sent a link to ${email}.`)).toBeVisible();

  const res = await request.get(`/api/dev/last-email?to=${encodeURIComponent(email)}`);
  expect(res.ok()).toBe(true);
  const { text } = (await res.json()) as { text: string };
  const link = /https?:\/\/\S+\/verify-email\?token=[\w%-]+/.exec(text)?.[0];
  expect(link).toBeTruthy();

  await page.goto(link!);
  await expect(page.getByRole("heading", { name: "Email Confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "Go to Maple Flow" }).click();
  await expect(page).toHaveURL(/\/(home|w\/)/);
  await expect(page.getByText("Confirm your email")).toHaveCount(0);

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign Out" }).click();
  await expect(page).toHaveURL(/\/signin/);

  // A wrong password is refused; the right one signs in.
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page.getByText("Wrong email or password.")).toBeVisible();
  // The email stays filled in for the next try.
  await expect(page.getByRole("textbox", { name: "Email", exact: true })).toHaveValue(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(/\/(home|w\/)/);
});
