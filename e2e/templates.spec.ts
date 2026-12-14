import { expect, test, type Page } from "@playwright/test";

/** Sign in as a new user with the dev login and open their General project; returns its URL. */
async function openGeneralProject(page: Page): Promise<string> {
  await page.goto("/signin");
  await page.getByLabel("Dev Email").fill(`e2e-${Date.now()}@example.test`);
  await page.getByRole("button", { name: "Sign In (Dev)" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page
    .getByRole("main")
    .getByRole("link", { name: /Personal/ })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /General/ })
    .click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f]{24}\/p\/[0-9a-f]{24}$/);
  return page.url();
}

/** Create a board with Create New Board, picking `template` from the Template select. */
async function createBoard(page: Page, title: string, template: string, copy?: string) {
  await page.getByText("Create New Board").click();
  const dialog = page.getByRole("dialog", { name: "Create Board" });
  await dialog.getByLabel("Board Title").fill(title);
  await dialog.getByRole("combobox", { name: "Template" }).click();
  await page.getByRole("option", { name: template, exact: true }).click();
  if (copy) {
    await dialog.getByRole("combobox", { name: "Board" }).click();
    await page.getByRole("option", { name: copy, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
}

test("create boards from a built-in template, a saved template and a copy", async ({ page }) => {
  const projectUrl = await openGeneralProject(page);

  // A built-in template, previewed before it's made.
  await page.getByText("Create New Board").click();
  const dialog = page.getByRole("dialog", { name: "Create Board" });
  await dialog.getByRole("combobox", { name: "Template" }).click();
  await page.getByRole("option", { name: "Bug Tracker", exact: true }).click();
  await expect(
    dialog.getByRole("img", {
      name: "Lists: Reported, Confirmed, Fixing, Testing, Fixed (done)",
    }),
  ).toBeVisible();
  await expect(dialog.getByText("Needs Info")).toBeVisible();
  await dialog.getByLabel("Board Title").fill("Bugs");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
  for (const list of ["Reported", "Confirmed", "Fixing", "Testing", "Fixed"]) {
    await expect(page.getByLabel(`List ${list}`, { exact: true })).toBeVisible();
  }

  // Save it as a workspace template.
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Make Template" }).click();
  const name = page.getByLabel("Template Name");
  await expect(name).toHaveValue("Bugs");
  await name.fill("Our Bugs");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved template “Our Bugs”")).toBeVisible();

  // Start another board from the saved template, and one by copying the first.
  await page.goto(projectUrl);
  await createBoard(page, "More Bugs", "Our Bugs");
  await expect(page.getByLabel("List Fixed", { exact: true })).toBeVisible();

  await page.goto(projectUrl);
  await createBoard(page, "Copied", "Copy Existing Board", "Bugs");
  await expect(page.getByLabel("List Reported", { exact: true })).toBeVisible();
  // Lists and tags only: no cards came along.
  await expect(page.getByTestId("card")).toHaveCount(0);
});

test("create a workspace from a template and manage its saved templates", async ({ page }) => {
  await openGeneralProject(page);

  await page.getByRole("button", { name: "Workspace: Personal" }).click();
  await page.getByRole("menuitem", { name: "Create Workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Workspace" });
  await dialog.getByLabel("Workspace Name").fill("Studio");
  await dialog.getByRole("combobox", { name: "Template" }).click();
  await page.getByRole("option", { name: "Software Team", exact: true }).click();
  await expect(dialog.getByText("Roadmap", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f]{24}$/);
  const workspaceUrl = page.url();
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /Product/ })).toBeVisible();
  await expect(main.getByRole("link", { name: /Support/ })).toBeVisible();

  // Save the Bugs board as a template, then rename and delete it in the workspace settings.
  await main.getByRole("link", { name: /Support/ }).click();
  await page.getByRole("link", { name: "Bugs" }).first().click();
  await expect(page.getByLabel("List Reported", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Make Template" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved template “Bugs”")).toBeVisible();

  await page.goto(`${workspaceUrl}/settings`);
  const templates = page.getByRole("region", { name: "Board Templates" });
  await expect(templates.getByText("Bugs")).toBeVisible();
  await templates.getByRole("button", { name: "Rename Bugs" }).click();
  await page.getByLabel("Template Name").fill("Support Bugs");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(templates.getByText("Support Bugs")).toBeVisible();
  await templates.getByRole("button", { name: "Delete Support Bugs" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(templates.getByText("No templates saved yet.")).toBeVisible();
});
