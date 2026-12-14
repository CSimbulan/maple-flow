import { expect, test, type Locator, type Page } from "@playwright/test";

/** Drag `from` onto `to`; `atY` is where on the target to drop, 0 = top edge, 0.5 = middle. */
async function drag(page: Page, from: Locator, to: Locator, atY = 0.5) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  // dnd-kit starts dragging after the pointer moves a few pixels; move in steps like a person.
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * atY, { steps: 15 });
  // Let dnd-kit settle the sort before dropping.
  await page.waitForTimeout(150);
  await page.mouse.up();
}

const cardsIn = (page: Page, list: string) =>
  page.getByLabel(`List ${list}`, { exact: true }).getByTestId("card");

/** Sign in as a new user with the dev login and create a board in their General project. */
async function newBoard(page: Page, title: string) {
  await page.goto("/signin");
  await page.getByLabel("Dev Email").fill(`e2e-${Date.now()}@example.test`);
  await page.getByRole("button", { name: "Sign In (Dev)" }).click();
  // New users land on their home page and get a "Personal" workspace with a "General" project.
  await expect(page).toHaveURL(/\/home$/);
  await page
    .getByRole("main")
    .getByRole("link", { name: /Personal/ })
    .click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f]{24}$/);
  await page
    .getByRole("main")
    .getByRole("link", { name: /General/ })
    .click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f]{24}\/p\/[0-9a-f]{24}$/);

  await page.getByText("Create New Board").click();
  await page.getByLabel("Board Title").fill(title);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
}

/** Add a card to `list` with the Add Card button. */
async function addCard(page: Page, list: string, title: string) {
  const column = page.getByLabel(`List ${list}`, { exact: true });
  await column.getByRole("button", { name: "Add Card" }).click();
  await page.getByLabel("Card title").fill(title);
  await page.keyboard.press("Enter");
  await expect(column.getByLabel(`Card ${title}`, { exact: true })).toBeVisible();
}

test("create a board, add cards, and drag them between lists", async ({ page }) => {
  await newBoard(page, "E2E board");

  const todo = page.getByLabel("List To do", { exact: true });
  // "Add Card" opens the card dialog; Enter in the title field adds the card and closes it.
  for (const title of ["First", "Second", "Third"]) {
    await todo.getByRole("button", { name: "Add Card" }).click();
    await page.getByLabel("Card title").fill(title);
    await page.keyboard.press("Enter");
    await expect(todo.getByLabel(`Card ${title}`, { exact: true })).toBeVisible();
  }
  await expect(cardsIn(page, "To do")).toHaveText(["First", "Second", "Third"]);

  // Across lists: Second into the empty Doing list.
  // Cards drag only by their grip.
  await drag(
    page,
    page.getByLabel("Drag card Second", { exact: true }),
    page.getByLabel("List Doing", { exact: true }),
  );
  await expect(cardsIn(page, "Doing")).toHaveText(["Second"]);
  await expect(cardsIn(page, "To do")).toHaveText(["First", "Third"]);

  // Within a list: Third above First.
  await drag(
    page,
    page.getByLabel("Drag card Third", { exact: true }),
    page.getByLabel("Card First", { exact: true }),
    0.15,
  );
  await expect(cardsIn(page, "To do")).toHaveText(["Third", "First"]);

  // The order is saved on the server.
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(cardsIn(page, "To do")).toHaveText(["Third", "First"]);
  await expect(cardsIn(page, "Doing")).toHaveText(["Second"]);

  // Search Cards: the match is listed with its list; Show on Board highlights it.
  await page.getByRole("textbox", { name: "Search Cards" }).fill("sec");
  await page.keyboard.press("Enter");
  const results = page.getByRole("dialog", { name: "Search Cards" });
  await expect(results.getByRole("status")).toHaveText("1 card");
  await expect(results.getByLabel("Card Second in Doing", { exact: true })).toBeVisible();
  await results.getByRole("button", { name: "Show Second on Board" }).click();
  await expect(results).toBeHidden();
  await expect(page.getByLabel("Card Second", { exact: true })).toHaveClass(/mf-card-highlight/);
});

test("weekly refresh moves unfinished cards to a new board", async ({ page }) => {
  await newBoard(page, "Weekly board");
  await addCard(page, "To do", "Carry me");
  await addCard(page, "Done", "Finished");
  const firstWeek = page.url();

  // Turn it on, then start next week early.
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Weekly Refresh/ }).click();
  await page.getByLabel("New Board Every Week").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog", { name: "Weekly Refresh" })).toBeHidden();
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Weekly Refresh/ }).click();
  await page.getByRole("button", { name: "Start Next Week Now" }).click();
  await page.getByRole("button", { name: "Start Next Week", exact: true }).click();

  // The new week has the unfinished card; Done starts empty.
  await expect(page).not.toHaveURL(firstWeek);
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
  await expect(cardsIn(page, "To do")).toHaveText(["Carry me"]);
  await expect(cardsIn(page, "Done")).toHaveCount(0);

  // The old week is under Past Weeks on the project page, with the finished card.
  await page.getByRole("navigation", { name: "Board location" }).getByRole("link").last().click();
  const pastWeeks = page.getByRole("region", { name: /Past Weeks/ });
  await pastWeeks.getByRole("button", { name: "Show" }).click();
  await pastWeeks.getByRole("link", { name: /Weekly board/ }).click();
  await expect(page).toHaveURL(firstWeek);
  await expect(page.getByText("This is a past week.")).toBeVisible();
  await expect(cardsIn(page, "Done")).toHaveText(["Finished"]);
  await expect(cardsIn(page, "To do")).toHaveCount(0);
});

test("move cards to another board", async ({ page }) => {
  // Two boards in the same project: Target first, then Source.
  await newBoard(page, "Target");
  const target = page.url();
  await page.getByRole("navigation", { name: "Board location" }).getByRole("link").last().click();
  await page.getByText("Create New Board").click();
  await page.getByLabel("Board Title").fill("Source");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
  await addCard(page, "To do", "Solo");
  await addCard(page, "Doing", "Pair one");
  await addCard(page, "Doing", "Pair two");

  // One card, from its dialog: the list of the same name is picked for it.
  await page.getByLabel("Card Solo", { exact: true }).getByText("Solo").click();
  await page.getByRole("button", { name: "Move" }).click();
  const move = page.getByRole("dialog", { name: "Move Card" });
  await move.getByLabel("Board").click();
  await page.getByRole("option", { name: "Target" }).click();
  await expect(move.getByLabel("List", { exact: true })).toHaveText(/To do/);
  await move.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(cardsIn(page, "To do")).toHaveCount(0);

  // A whole list, from Move All Cards.
  await page
    .getByLabel("List Doing", { exact: true })
    .getByRole("button", { name: "List actions" })
    .click();
  await page.getByRole("menuitem", { name: "Move All Cards" }).click();
  await page.getByRole("menuitem", { name: "Another Board" }).click();
  const moveAll = page.getByRole("dialog", { name: "Move 2 Cards" });
  await moveAll.getByLabel("Board").click();
  await page.getByRole("option", { name: "Target" }).click();
  // Into a new list on that board instead of its own Doing list.
  await moveAll.getByLabel("List", { exact: true }).click();
  await page.getByRole("option", { name: "New List" }).click();
  await moveAll.getByLabel("New List Title").fill("Later");
  await moveAll.getByRole("button", { name: "Move" }).click();
  await expect(cardsIn(page, "Doing")).toHaveCount(0);

  await page.goto(target);
  await expect(cardsIn(page, "To do")).toHaveText(["Solo"]);
  await expect(cardsIn(page, "Later")).toHaveText(["Pair one", "Pair two"]);
});
